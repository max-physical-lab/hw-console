# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""A throwaway robot.json for the toy fixtures, so the schemas and the wire have something real to check.

This is NOT `hwc build` (the importer, phase 2): it writes only the kinematic part, one part id per body,
rounded to 1e-4 mm so the committed goldens do not move between platforms."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import mujoco
import numpy as np

from hwc import mjmodel
from hwc.project import Project, load_project
from hwc.source import source_hash

FIXTURES = Path(__file__).parent / "fixtures"


def copy_fixture(name: str, dest: Path) -> Path:
    shutil.copytree(FIXTURES / name, dest, ignore=shutil.ignore_patterns("assets"))
    return dest


def _pose(xpos, xmat) -> dict:
    return {"R": [round(float(x), 6) for x in np.asarray(xmat).reshape(9)], "t": [round(float(x) * 1000, 4) for x in xpos]}


def _quat_R(q) -> list[float]:
    w, x, y, z = q
    return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
            2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
            2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]


def build(project: Project) -> dict:
    m = mujoco.MjModel.from_xml_path(str(project.scenes["default"]))
    d = mujoco.MjData(m)
    mujoco.mj_forward(m, d)
    s, _ = mjmodel.read(m, project, "default")
    home = json.loads(project.home.read_text()) if project.home else {"joints": {}}
    base_id = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, project.base["body"])
    index = {j.name: i for i, j in enumerate(s.joints)}
    bodies, at = [], {}
    for b in range(1, m.nbody):
        name = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b)
        if name not in {n for n, _ in s.bodies}:
            continue
        joint = None
        for jid in range(m.njnt):
            jn = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, jid)
            if m.jnt_bodyid[jid] == b and jn in index:
                joint = {"index": index[jn], "point": [round(float(x) * 1000, 4) for x in d.xanchor[jid]], "dir": [round(float(x), 6) for x in d.xaxis[jid]]}
        body = {"name": name, "parent": at.get(int(m.body_parentid[b]), -1), "joint": joint, "ids": [f"{name}-0"]}
        if b == base_id:
            body["attach"] = "base"
        at[b] = len(bodies)
        bodies.append(body)
    kind = project.base["kind"]
    base: dict = {"kind": kind, "body": project.base["body"]}
    if kind != "fixed":
        hb = home.get("base", {"p": list(d.xpos[base_id]), "quat": [1, 0, 0, 0]})
        base["qpos0"] = _pose(d.xpos[base_id], d.xmat[base_id])
        base["home"] = {"R": [round(x, 6) for x in _quat_R(hb["quat"])], "t": [round(float(x) * 1000, 4) for x in hb["p"]]}
    joints = [{"name": j.name, "index": i, "type": j.type, "range": [round(j.range[0], 6), round(j.range[1], 6)] if j.range else None,
               "qpos0": round(j.qpos0, 6), "home": home["joints"].get(j.name, round(j.qpos0, 6)), "actuator": j.actuator if project.actuators["kind"] == "mj_position" else None}
              for i, j in enumerate(s.joints)]
    statics = {n: {"static": sorted(["floor-0", *(f"{p}-0" for p in sc.props)])} for n, sc in
               ((n, mjmodel.read(mujoco.MjModel.from_xml_path(str(path)), project, n)[0]) for n, path in project.scenes.items())}
    return {"schema": "hwc.robot/1", "id": project.id, "source_hash": source_hash(project), "joints": joints,
            "kin": {"base": base, "bodies": bodies}, "scenes": statics}


def toy(name: str, tmp: Path) -> tuple[Project, dict]:
    """A fixture copied under tmp, with its robot.json written to <assets>/ ; returns (project, robot)."""
    root = copy_fixture(name, tmp / name)
    project = load_project(root)
    robot = build(project)
    project.assets.mkdir(exist_ok=True)
    project.robot_json.write_text(json.dumps(robot, indent=1) + "\n")
    return project, robot
