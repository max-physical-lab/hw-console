# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""`hwc build`: hwc.json + MJCF scenes -> <assets>/{robot.json, model.glb, model_display.glb, model_preview.glb, catalog.json, provenance.json}.

Pure function of the sources: building twice gives byte-identical robot.json and model.glb (no timestamps, sorted JSON,
fixed zlib level). Everything geometric is read from the compiled MuJoCo model at qpos0 (see mjscene, mjkin)."""

from __future__ import annotations

import hashlib
import json
import tempfile
from dataclasses import dataclass, field
from importlib.metadata import version
from pathlib import Path
from typing import Any

import mujoco

from hwc import display, fkgate, glb, mjkin, mjmodel, mjscene
from hwc.check import check_project
from hwc.materials import Library
from hwc.project import Project
from hwc.robot import robot_hash, validate_robot
from hwc.schemas import Problem
from hwc.source import source_hash

FILES = ("robot.json", "model.glb", "catalog.json", "provenance.json", "model_display.glb", "model_preview.glb")


@dataclass
class Result:
    errors: list[Problem] = field(default_factory=list)
    warnings: list[Problem] = field(default_factory=list)
    summary: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.errors

    def dict(self) -> dict[str, Any]:
        return {"ok": self.ok, "errors": [p.dict() for p in self.errors], "warnings": [p.dict() for p in self.warnings], "summary": self.summary}


def _text(doc: Any) -> bytes:
    return (json.dumps(doc, indent=1) + "\n").encode()


def _unsupported(m: mujoco.MjModel, scene: str) -> list[Problem]:
    found = {"equality constraints (joint couplings are not mirrored: the viewer moves every joint independently)": m.neq, "tendons": m.ntendon,
             "flex bodies": m.nflex, "skins": m.nskin}
    return [Problem(f"scenes.{scene}", f"{n} {what} ignored by the viewer") for what, n in found.items() if n]


def _compile(project: Project) -> tuple[dict[str, tuple[mujoco.MjModel, mujoco.MjData]], mjmodel.Structure]:
    models = {}
    for name, path in project.scenes.items():  # default first: its robot is the reference
        m = mujoco.MjModel.from_xml_path(str(path))
        d = mujoco.MjData(m)
        mujoco.mj_forward(m, d)
        models[name] = (m, d)
    s, _ = mjmodel.read(models["default"][0], project, "scene 'default'")
    return dict(sorted(models.items(), key=lambda kv: kv[0] != "default")), s


def _assemble(project: Project, r: Result) -> tuple[dict[str, Any], bytes, dict[str, Any]] | None:
    models, s = _compile(project)
    lib = Library()
    robot_names = {n for n, _ in s.bodies}
    robot_parts: dict[str, mjscene.Part] = {}
    static: dict[str, mjscene.Part] = {}  # id -> part, over all scenes
    statics: dict[str, list[str]] = {}
    default_ids: set[str] = set()
    for scene, (m, d) in models.items():
        parts, errors, notes = mjscene.extract(m, d, lib, f"scene {scene!r}")
        r.errors += errors
        r.warnings += [Problem(f"scenes.{scene}", n) for n in notes] + _unsupported(m, scene)
        statics[scene] = []
        mine = {p.id for p in parts if p.body in robot_names}
        default_ids = mine if scene == "default" else default_ids
        if mine != default_ids:
            r.errors.append(Problem(f"scenes.{scene}", f"robot parts differ from scene 'default': missing {sorted(default_ids - mine)}, extra {sorted(mine - default_ids)}", "the robot (base body and below) must be identical in every scene"))
        for p in parts:
            if p.body in robot_names:
                ref = robot_parts.setdefault(p.id, p)
                if ref.key != p.key:
                    r.errors.append(Problem(f"scenes.{scene}", f"robot part {p.id!r} ({p.name}) differs from scene 'default': geometry, pose or material", "the robot (base body and below) must be identical in every scene, including its qpos0 pose"))
                continue
            pid = p.id
            if pid in static and static[pid].key != p.key:
                pid = f"{scene}#{p.id}"
            if pid not in static:
                if pid != p.id:  # a scene's own part of a shared name: the name must stay unique too (the viewer keys parts by name)
                    p.name = f"{scene}/{p.name}"
                p.mesh.id, p.id = pid, pid
                static[pid] = p
            statics[scene].append(pid)
    if not robot_parts:
        r.errors.append(Problem("scenes.default", "the robot has no visible geoms (geom group 0-2)", "give the robot body geoms in group 0, 1 or 2; group 3 is the collision layer and is not drawn"))
    if r.errors:
        return None
    ids: dict[str, list[str]] = {}
    for p in robot_parts.values():
        ids.setdefault(p.body, []).append(p.id)
    m, d = models["default"]
    robot, errors = mjkin.robot_doc(m, d, project, s, ids, statics, source_hash(project))
    r.errors += errors + [Problem(f"robot.json:{p.where}", p.message, p.fix) for p in validate_robot(robot)]
    if r.errors:
        return None
    ordered = [*robot_parts.values(), *static.values()]
    catalog = {"schema": "hwc.catalog/1", "parts": {p.id: {"name": p.name, "kind": "robot" if p.id in robot_parts else "static"} for p in ordered}}
    blob = glb.write([p.mesh for p in ordered], lib.materials, lib.images)
    r.summary.update(parts=len(ordered), robot_parts=len(robot_parts), static_parts={k: len(v) for k, v in statics.items()}, materials=len(lib.materials), textures=len(lib.images))
    return robot, blob, catalog


def _display(model: bytes) -> dict[str, bytes]:
    with tempfile.TemporaryDirectory() as tmp:
        src, out, preview = (Path(tmp) / n for n in ("model.glb", "model_display.glb", "model_preview.glb"))
        src.write_bytes(model)
        display.bake(src, out, preview)
        return {p.name: p.read_bytes() for p in (out, preview)}


def build(project: Project, verify: bool = True) -> Result:
    r = Result()
    if "sim" in project.config:  # the scene and home are made from the design or model first
        from hwc.sim.model import make

        make(project)
    check = check_project(project, assets=False)
    if not check.ok:
        r.errors = check.errors
        return r
    made = _assemble(project, r)
    if made is None:
        return r
    robot, blob, catalog = made
    files = {"robot.json": _text(robot), "model.glb": blob, "catalog.json": _text(catalog), **_display(blob)}
    prov = {"schema": "hwc.provenance/1", "hwc": version("hwc"), "mujoco": mujoco.__version__, "source_hash": robot["source_hash"],
            "robot_hash": robot_hash(robot), "files": {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}}
    files["provenance.json"] = _text(prov)
    project.assets.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        tmp = Path(project.assets / f".{name}.tmp")
        tmp.write_bytes(data)
        tmp.replace(project.assets / name)
    r.summary.update(id=project.id, assets=str(project.assets), robot_hash=prov["robot_hash"], source_hash=prov["source_hash"], n_joints=len(robot["joints"]),
                     bytes={k: len(v) for k, v in files.items()})
    if verify:
        gate = fkgate.run(project)
        r.summary["fk_gate"] = gate
        if not gate["ok"]:
            r.errors.append(Problem("fk_gate", f"robot.json FK differs from MuJoCo by {gate['max_vertex_err_m']:.3e} m (vertices), {gate['max_pose_err_m']:.3e} m (poses); tolerance {gate['tol_m']:.0e} m",
                                    "this is an importer bug, not a project error: report it with the MJCF"))
    return r
