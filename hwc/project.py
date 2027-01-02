"""hwc.json: load it and validate it by hand, so every error names the field and shows a fix.

The file is plain JSON, written by a person, with no geometry in it (geometry is generated into <assets>/)."""

from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from hwc.schemas import Problem

CONFIG = "hwc.config/1"
FILE = "hwc.json"
BASE_KINDS = ("fixed", "free", "euler6")
ACTUATOR_KINDS = ("mj_position", "external")
SPEC_KEYS = ("bus", "mcu", "imu")
TOP = ("schema", "id", "assets", "scenes", "base", "joints", "home", "rate", "actuators", "specs", "modes", "scenarios", "tol", "parity", "sim")
REQUIRED = ("schema", "id", "scenes", "base", "rate", "actuators")
JOINT_NAME = re.compile(r"[a-z0-9_]{1,40}")
ID = re.compile(r"[a-z][a-z0-9_-]{0,39}")
CALLABLE = re.compile(r"[A-Za-z_][\w.]*:[A-Za-z_]\w*")
MINIMAL = '{"schema": "hwc.config/1", "id": "mybot", "scenes": {"default": "robot.xml"}, "base": {"kind": "fixed", "body": "base"}, "rate": {"frame_hz": 60, "ctrl_hz": 50}, "actuators": {"kind": "mj_position"}}'


class ConfigError(Exception):
    def __init__(self, file: str, problems: list[Problem]):
        self.file, self.problems = file, problems
        super().__init__("\n".join(p.text(file) for p in problems))


@dataclass(frozen=True)
class Project:
    root: Path
    config: dict[str, Any]

    @property
    def id(self) -> str:
        return self.config["id"]

    @property
    def assets(self) -> Path:
        return self.root / self.config.get("assets", "assets")

    @property
    def scenes(self) -> dict[str, Path]:
        return {k: self.root / v for k, v in self.config["scenes"].items()}

    @property
    def base(self) -> dict[str, str]:
        return self.config["base"]

    @property
    def joints(self) -> list[str] | None:
        return self.config.get("joints")

    @property
    def home(self) -> Path | None:
        return self.root / self.config["home"] if self.config.get("home") else None

    @property
    def rate(self) -> dict[str, float]:
        return self.config["rate"]

    @property
    def actuators(self) -> dict[str, str]:
        return self.config["actuators"]

    @property
    def specs(self) -> dict[str, Path]:
        """Every opaque spec file: bus / mcu / imu, plus the external actuator spec (key `actuators`)."""
        found = {k: self.root / v for k, v in self.config.get("specs", {}).items()}
        if self.actuators["kind"] == "external":
            found["actuators"] = self.root / self.actuators["spec"]
        return found

    @property
    def modes(self) -> list[str]:
        return list(self.config.get("modes", []))

    @property
    def robot_json(self) -> Path:
        return self.assets / "robot.json"


def config_path(where: str | Path | None) -> Path:
    p = Path(where) if where else Path.cwd()
    p = p / FILE if p.is_dir() else p
    if not p.is_file():
        raise ConfigError(str(p), [Problem("", f"no {FILE} here. A project directory holds a hand-written {FILE}.", f"create {p} containing {MINIMAL}")])
    return p


def load_project(where: str | Path | None = None) -> Project:
    path = config_path(where)
    try:
        doc = json.loads(path.read_text())
    except json.JSONDecodeError as e:
        raise ConfigError(str(path), [Problem("", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}. Plain JSON only: no comments, no trailing commas.")]) from e
    problems = validate_config(doc)
    if problems:
        raise ConfigError(str(path), problems)
    return Project(path.parent.resolve(), doc)


class _V:
    def __init__(self) -> None:
        self.out: list[Problem] = []

    def bad(self, where: str, message: str, fix: str | None = None) -> None:
        self.out.append(Problem(where, message, fix))

    def obj(self, where: str, val: Any, keys: tuple[str, ...], required: tuple[str, ...], fix: str) -> bool:
        if not isinstance(val, dict):
            self.bad(where, f"must be an object, got {_kind(val)}", fix)
            return False
        for k in val:
            if k not in keys:
                near = difflib.get_close_matches(k, keys, n=1)
                self.bad(f"{where}.{k}" if where else k, f"unknown key. Allowed: {', '.join(keys)}", f"rename to {near[0]!r}" if near else f"delete {k!r}")
        for k in required:
            if k not in val:
                self.bad(f"{where}.{k}" if where else k, "required key is missing", fix)
        return True

    def path(self, where: str, val: Any, suffix: str | None = None) -> None:
        if not isinstance(val, str) or not val:
            self.bad(where, f"must be a relative path string, got {_kind(val)}", f'{where.split(".")[-1]}: "dir/file{suffix or ""}"')
            return
        p = PurePosixPath(val)
        if p.is_absolute() or ".." in p.parts:
            self.bad(where, f"{val!r} must stay inside the project: relative, no '..'", "move the file under the project and use its relative path")
        elif suffix and p.suffix != suffix:
            self.bad(where, f"{val!r} must end in {suffix}")

    def rate(self, where: str, val: Any) -> None:
        if isinstance(val, bool) or not isinstance(val, (int, float)) or val <= 0:
            self.bad(where, f"must be a number > 0 (Hz), got {val!r}", f'{where.rsplit(".", 1)[-1]}: 60')


def _kind(v: Any) -> str:
    return "null" if v is None else type(v).__name__


def validate_config(doc: Any) -> list[Problem]:  # noqa: C901
    """All problems of a parsed hwc.json (not of the files it names: mjcheck.check_project does those)."""
    v = _V()
    if not v.obj("", doc, TOP, REQUIRED, f"start from {MINIMAL}"):
        return v.out
    if doc.get("schema") != CONFIG and "schema" in doc:
        v.bad("schema", f"is {doc['schema']!r}, this hwc reads {CONFIG!r}", f'"schema": "{CONFIG}"')
    if "id" in doc and not (isinstance(doc["id"], str) and ID.fullmatch(doc["id"])):
        v.bad("id", f"{doc['id']!r} must match [a-z][a-z0-9_-]* (max 40 chars)", '"id": "microduck"')
    if "assets" in doc:
        v.path("assets", doc["assets"])
    _scenes(v, doc.get("scenes"), "scenes" in doc)
    _base(v, doc.get("base"), "base" in doc)
    if doc.get("joints") is not None:
        _joints(v, doc["joints"])
    if "home" in doc:
        v.path("home", doc["home"], ".json")
    if "rate" in doc and v.obj("rate", doc["rate"], ("frame_hz", "ctrl_hz"), ("frame_hz", "ctrl_hz"), '"rate": {"frame_hz": 60, "ctrl_hz": 50}'):
        for k in ("frame_hz", "ctrl_hz"):
            if k in doc["rate"]:
                v.rate(f"rate.{k}", doc["rate"][k])
    _actuators(v, doc.get("actuators"), "actuators" in doc)
    if "specs" in doc and v.obj("specs", doc["specs"], SPEC_KEYS, (), '"specs": {"bus": "specs/bus.json", "mcu": "specs/mcu.json", "imu": "specs/imu.json"}'):
        for k, p in doc["specs"].items():
            v.path(f"specs.{k}", p)
    _modes(v, doc.get("modes"), "modes" in doc)
    if "scenarios" in doc and isinstance(doc["scenarios"], dict):
        for k, f in doc["scenarios"].items():
            if not (isinstance(f, str) and CALLABLE.fullmatch(f)):
                v.bad(f"scenarios.{k}", f"{f!r} must be 'module.path:function'", f'"{k}": "duck_sim.scenarios:{k}"')
    elif "scenarios" in doc:
        v.bad("scenarios", f"must be an object name -> 'module:function', got {_kind(doc['scenarios'])}", '"scenarios": {"stand": "duck_sim.scenarios:stand"}')
    if "tol" in doc:
        v.path("tol", doc["tol"], ".json")
    if "parity" in doc and v.obj("parity", doc["parity"], ("traj",), ("traj",), '"parity": {"traj": "duck_sim.identity:main"}'):
        if not (isinstance(doc["parity"].get("traj"), str) and CALLABLE.fullmatch(doc["parity"]["traj"])):
            v.bad("parity.traj", f"{doc['parity'].get('traj')!r} must be 'module.path:function'", '"traj": "duck_sim.identity:main"')
    if "sim" in doc:
        _sim(v, doc["sim"])
    return v.out


def _sim(v: _V, val: Any) -> None:
    fix = '"sim": {"design": "design.json"}  or  {"model": "robot.urdf", "joints": {"hip": {"servo": "sts3215"}}}'
    if v.obj("sim", val, ("design", "model", "omit", "arrange", "stand_mm", "joints", "title"), (), fix) and ("design" in val) == ("model" in val):
        v.bad("sim", "names its source once: 'design' (a design export) or 'model' (an MJCF or URDF)", fix)


def _scenes(v: _V, val: Any, present: bool) -> None:
    fix = '"scenes": {"default": "mjcf/robot.xml", "stairs": "mjcf/robot_stairs.xml"}'
    if not present:
        return
    if not isinstance(val, dict) or not val:
        v.bad("scenes", f"must be a non-empty object name -> MJCF path, got {_kind(val)}", fix)
        return
    if "default" not in val:
        v.bad("scenes.default", "required key is missing: one scene must be named 'default'", fix)
    for k, p in val.items():
        if not JOINT_NAME.fullmatch(k):
            v.bad(f"scenes.{k}", "scene names match [a-z0-9_]+ (max 40 chars)", f'rename {k!r} to {re.sub("[^a-z0-9_]", "_", k.lower())!r}')
        v.path(f"scenes.{k}", p, ".xml")


def _base(v: _V, val: Any, present: bool) -> None:
    if not present:
        return
    fix = '"base": {"kind": "free", "body": "pelvis"}'
    if not v.obj("base", val, ("kind", "body"), ("kind", "body"), fix):
        return
    if "kind" in val and val["kind"] not in BASE_KINDS:
        v.bad("base.kind", f"{val['kind']!r} is not one of {' | '.join(BASE_KINDS)}", '"kind": "free"  (floating base: one <freejoint> on the root body)')
    if "body" in val and not (isinstance(val["body"], str) and val["body"]):
        v.bad("base.body", "must be the MJCF name of the robot's root body", '"body": "pelvis"')


def _joints(v: _V, val: Any) -> None:
    fix = '"joints": ["left_hip", "left_knee"]  (or null for all non-free MJCF joints in MJCF order)'
    if not isinstance(val, list) or not val:
        v.bad("joints", f"must be null or a non-empty list of joint names, got {_kind(val)}", fix)
        return
    seen: set[str] = set()
    for i, n in enumerate(val):
        if not (isinstance(n, str) and JOINT_NAME.fullmatch(n)):
            v.bad(f"joints[{i}]", f"{n!r} must match [a-z0-9_]+ (max 40 chars; no '.', '[', ']', ':', '/', space, no capitals)", f'"{re.sub("[^a-z0-9_]", "_", str(n).lower())[:40]}"')
        elif n in seen:
            v.bad(f"joints[{i}]", f"{n!r} appears twice: joint names are unique")
        else:
            seen.add(n)


def _actuators(v: _V, val: Any, present: bool) -> None:
    if not present:
        return
    fix = '"actuators": {"kind": "mj_position"}  or  {"kind": "external", "spec": "specs/actuators.json"}'
    if not v.obj("actuators", val, ("kind", "spec"), ("kind",), fix):
        return
    k = val.get("kind")
    if "kind" in val and k not in ACTUATOR_KINDS:
        v.bad("actuators.kind", f"{k!r} is not one of {' | '.join(ACTUATOR_KINDS)}", fix)
    elif k == "external":
        if "spec" in val:
            v.path("actuators.spec", val["spec"])
        else:
            v.bad("actuators.spec", "required for kind 'external': the path of the actuator spec file (opaque to hwc)", '"spec": "specs/actuators.json"')
    elif k == "mj_position" and "spec" in val:
        v.bad("actuators.spec", "only kind 'external' takes a spec", 'delete "spec", or use "kind": "external"')


def _modes(v: _V, val: Any, present: bool) -> None:
    if not present:
        return
    if not isinstance(val, list) or not all(isinstance(m, str) and JOINT_NAME.fullmatch(m) for m in val) or len(set(map(str, val))) != len(val):
        v.bad("modes", f"must be a list of unique names matching [a-z0-9_]+, got {val!r}", '"modes": ["stand", "walk"]')
