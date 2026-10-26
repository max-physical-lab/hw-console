"""`hwc check`: everything that can be wrong with a project before anything runs, as numbers and named fields."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from hwc import mjmodel
from hwc.home import check_home, read_home
from hwc.project import Project
from hwc.robot import validate_robot
from hwc.schemas import Problem
from hwc.source import source_hash


@dataclass
class Report:
    errors: list[Problem] = field(default_factory=list)
    warnings: list[Problem] = field(default_factory=list)
    placeholders: list[dict[str, Any]] = field(default_factory=list)  # reported, never an error
    summary: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.errors

    def dict(self) -> dict[str, Any]:
        return {"ok": self.ok, "errors": [p.dict() for p in self.errors], "warnings": [p.dict() for p in self.warnings],
                "placeholders": self.placeholders, "summary": self.summary}


def check_project(project: Project, assets: bool = True) -> Report:
    """`assets=False` skips the built-assets state: `hwc build` must not fail because of the file it is about to replace."""
    r = Report()
    structures: dict[str, mjmodel.Structure] = {}
    for name, path in project.scenes.items():
        m, problems = mjmodel.compile_scene(path, f"scenes.{name}")
        r.errors += problems
        if m is None:
            continue
        s, problems = mjmodel.read(m, project, f"scene {name!r}")
        r.errors += problems
        structures[name] = s
    default = structures.get("default")
    if default:
        _robot(r, project, default)
        _scenes_agree(r, structures)
        _home(r, project, default)
    _specs(r, project)
    r.summary["scenes"] = {n: {"props": s.props} for n, s in structures.items()}
    if assets:
        _assets(r, project)
    r.summary.update(id=project.id, base=project.base["kind"], rate=project.rate, actuators=project.actuators["kind"])
    return r


def _robot(r: Report, project: Project, s: mjmodel.Structure) -> None:
    kind = project.base["kind"]
    if kind == "free" and len(s.free) != 1:
        r.errors.append(Problem("base", f"kind 'free' needs exactly one <freejoint> on body {project.base['body']!r}, found {len(s.free)}", f'<body name="{project.base["body"]}"><freejoint name="root"/>'))
    if kind == "fixed" and s.free:
        r.errors.append(Problem("base", f"kind 'fixed' but the robot has a free joint ({', '.join(s.free)})", '"kind": "free"  or delete the <freejoint>'))
    if not s.joints:
        r.errors.append(Problem("joints", "the robot has no hinge or slide joints under the base body", "add <joint> elements below the base body"))
    if s.unlisted:
        r.errors.append(Problem("joints", f"MJCF joints missing from the explicit list: {', '.join(s.unlisted)}: the wire only carries listed joints", '"joints": null  (all of them, in MJCF order)'))
    if project.actuators["kind"] == "mj_position":
        for j in s.joints:
            if j.actuator is None:
                r.errors.append(Problem(f"actuators: joint {j.name}", "has no actuator in the MJCF, and actuators.kind is 'mj_position'", f'<position name="{j.name}" joint="{j.name}" kp="20"/>  or  "actuators": {{"kind": "external", "spec": "specs/actuators.json"}}'))
            elif j.actuator != j.name:
                r.errors.append(Problem(f"actuators: joint {j.name}", f"is driven by actuator {j.actuator!r}: an mj_position actuator is named exactly like its joint", f'<position name="{j.name}" joint="{j.name}" .../>'))
    r.summary.update(n_joints=len(s.joints), joints=[j.name for j in s.joints])


def _scenes_agree(r: Report, structures: dict[str, mjmodel.Structure]) -> None:
    ref = structures["default"]
    for name, s in structures.items():
        if name == "default":
            continue
        for what, a, b in (("bodies", ref.bodies, s.bodies), ("joints", [(j.name, j.type, j.range) for j in ref.joints], [(j.name, j.type, j.range) for j in s.joints])):
            if a != b:
                gone = [x for x in a if x not in b]
                new = [x for x in b if x not in a]
                r.errors.append(Problem(f"scenes.{name}", f"robot {what} differ from scene 'default': missing {gone}, extra {new}" if gone or new else f"robot {what} differ from scene 'default' in order", "the robot body tree must be identical across scenes: only props (bodies outside the base body) may differ"))


def _home(r: Report, project: Project, s: mjmodel.Structure) -> None:
    if not project.home:
        return
    doc, problems = read_home(project.home)
    r.errors += problems
    if doc is None:
        return
    r.errors += check_home(doc, project, s.joints, project.home.name)
    if not problems and isinstance(doc.get("joints"), dict):
        margins = [min(v - j.range[0], j.range[1] - v) for j in s.joints if j.range and isinstance(v := doc["joints"].get(j.name), (int, float))]
        if margins:
            r.summary["home_margin_min"] = round(min(margins), 6)  # rad to the nearest limit: a numeric gate


def _specs(r: Report, project: Project) -> None:
    r.summary["specs"] = {}
    for key, path in project.specs.items():
        rel = path.relative_to(project.root).as_posix() if path.is_relative_to(project.root) else str(path)
        r.summary["specs"][key] = rel
        if not path.is_file():
            r.errors.append(Problem(f"specs.{key}" if key != "actuators" else "actuators.spec", f"{rel!r} does not exist", f"create {rel} (its content is opaque to hwc; a top-level \"placeholders\": [...] list is reported)"))
        elif path.suffix == ".json":
            try:
                doc = json.loads(path.read_text())
            except json.JSONDecodeError as e:
                r.errors.append(Problem(rel, f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}"))
                continue
            items = doc.get("placeholders") if isinstance(doc, dict) else None
            if items is not None and not (isinstance(items, list) and all(isinstance(i, str) for i in items)):
                r.errors.append(Problem(f"{rel}.placeholders", f"must be a list of strings (the values still unknown), got {items!r}", '"placeholders": ["torque_limit"]'))
            elif items:
                r.placeholders.append({"spec": key, "file": rel, "items": items})


def assets_state(project: Project) -> tuple[str, list[Problem], dict[str, Any] | None]:
    """missing | invalid | stale | fresh, with the schema problems of an invalid robot.json and the parsed file."""
    path = project.robot_json
    if not path.is_file():
        return "missing", [], None
    try:
        robot: Any = json.loads(path.read_text())
    except json.JSONDecodeError as e:
        return "invalid", [Problem("robot.json", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}", "run `hwc build`; never hand-edit it")], None
    problems = [Problem(f"robot.json:{p.where}", p.message, p.fix) for p in validate_robot(robot)]
    if problems:
        return "invalid", problems, robot
    return ("fresh" if robot["source_hash"] == source_hash(project) else "stale"), [], robot


def _assets(r: Report, project: Project) -> None:
    state, problems, _ = assets_state(project)
    r.summary["assets"] = state
    r.errors += problems
    if state == "missing":
        r.warnings.append(Problem("assets", f"{project.robot_json.relative_to(project.root)} does not exist yet", "run `hwc build`"))
    elif state == "stale":
        r.warnings.append(Problem("assets", "robot.json was built from different sources than the project now has", "run `hwc build`"))


def spec_placeholders(project: Project) -> list[dict[str, Any]]:
    """The specs that still hold placeholder values (never an error), as `hwc check` lists them."""
    r = Report()
    _specs(r, project)
    return r.placeholders
