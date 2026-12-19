"""hwc/1 wire: build hello and frame messages (SI in, mm out) and check them against a robot.json.

Units on the wire: mm, rad, s, quaternion [w,x,y,z]. A host keeps its physics in SI and converts here, once."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from typing import Any

from hwc.robot import joint_names, q_home, robot_hash
from hwc.schemas import Problem, validate

PROTO = "hwc/1"
QUAT_TOL = 1e-3


def encode(msg: Mapping[str, Any]) -> str:
    """Compact JSON text for one websocket frame. NaN/inf are refused: a diverged plant must not reach the page."""
    try:
        return json.dumps(msg, separators=(",", ":"), allow_nan=False)
    except ValueError as e:
        raise ValueError(f"cannot encode a {msg.get('type')!r} message: it holds NaN or inf ({e}). The plant or policy diverged; stop sending frames.") from e


def _label(name: str) -> dict[str, str]:
    return {"name": name, "label": name.replace("_", " ").capitalize()}


def hello(robot: Mapping[str, Any], *, rate: Mapping[str, float], mode: str, modes: Sequence[str | Mapping[str, str]],
          scene: str = "default", power: str = "on", paused: bool = False, k: float = 1.0,
          you: str | int | None = None, build: str | None = None, **extra: Any) -> dict[str, Any]:
    """The first message on every connect. `robot` is the parsed robot.json; `extra` keys ride along at the top level."""
    msg: dict[str, Any] = {
        "type": "hello", "proto": PROTO, "robot": robot["id"], "robot_hash": robot_hash(dict(robot)), "build": build,
        "rate": {"frame_hz": rate["frame_hz"], "ctrl_hz": rate["ctrl_hz"]},
        "joints": joint_names(dict(robot)), "q_home": [round(float(x), 5) for x in q_home(dict(robot))], "scene": scene,
        "mode": mode, "modes": [_label(m) if isinstance(m, str) else dict(m) for m in modes], "power": power, "paused": paused, "k": k,
    }
    if you is not None:
        msg["you"] = you
    return msg | extra


def joint_values(values: Sequence[float], types: Sequence[str], *, to_wire: bool) -> list[float]:
    """Convert joint coordinates between SI (m/rad) and wire (mm/rad)."""
    if len(values) != len(types):
        raise ValueError("joint values and types must have the same length")
    factor = 1000.0 if to_wire else 0.001
    return [float(value) * (factor if kind == "slide" else 1.0)
            for value, kind in zip(values, types, strict=True)]


def frame(t: float, w: float, q: Sequence[float], *, mode: str, p_m: Sequence[float] | None = None,
          quat: Sequence[float] | None = None, pose: Sequence[float] | None = None, paused: bool = False,
          k: float = 1.0, rt: float | None = None, **extra: Any) -> dict[str, Any]:
    """One frame. q in rad for hinges and mm for slides; a free base as p_m (metres, converted to mm here) + quat [w,x,y,z];
    an euler6 base as `pose` already in wire units (mm, deg); a fixed base: none of them."""
    msg: dict[str, Any] = {"type": "frame", "t": round(float(t), 4), "w": round(float(w), 3), "q": [round(float(x), 5) for x in q],
                           "mode": mode, "paused": paused, "k": k}
    if p_m is not None or quat is not None:
        if p_m is None or quat is None:
            raise ValueError("a free base needs both p_m (metres) and quat ([w,x,y,z])")
        msg["base"] = {"p": [round(float(x) * 1000, 2) for x in p_m], "quat": [round(float(x), 6) for x in quat]}
    elif pose is not None:
        msg["base"] = {"pose": [round(float(x), 3) for x in pose]}
    if rt is not None:
        msg["rt"] = round(float(rt), 3)
    return msg | extra


def _finite(xs: Sequence[Any]) -> bool:
    return all(isinstance(x, (int, float)) and math.isfinite(x) for x in xs)


def check_hello(msg: Any, robot: Mapping[str, Any]) -> list[Problem]:
    problems = [Problem(f"hello.{p.where}" if p.where else "hello", p.message, p.fix) for p in validate("wire", msg, "hello")]
    if problems:
        return problems
    out: list[Problem] = []
    names = joint_names(dict(robot))
    if msg["robot"] != robot["id"]:
        out.append(Problem("hello.robot", f"is {msg['robot']!r}, robot.json is {robot['id']!r}"))
    if msg["robot_hash"] != robot_hash(dict(robot)):
        out.append(Problem("hello.robot_hash", "does not match robot.json: the host and the page have different builds", "rebuild with `hwc build` and restart the host; hash = hwc.robot.robot_hash(robot)"))
    if msg["joints"] != names:
        i = next((i for i, (a, b) in enumerate(zip(msg["joints"], names, strict=False)) if a != b), min(len(msg["joints"]), len(names)))
        out.append(Problem("hello.joints", f"differs from robot.json joints[].name at position {i} (hello has {len(msg['joints'])} joints, robot.json {len(names)}): hello {msg['joints'][i:i + 1]} vs robot.json {names[i:i + 1]}", "send joints = [j['name'] for j in robot['joints']], the same order as q"))
    elif len(msg["q_home"]) != len(names):
        out.append(Problem("hello.q_home", f"has {len(msg['q_home'])} entries, there are {len(names)} joints"))
    elif (d := max((abs(a - b) for a, b in zip(msg["q_home"], q_home(dict(robot)), strict=True)), default=0.0)) > 1e-4:
        out.append(Problem("hello.q_home", f"differs from robot.json joints[].home by up to {d:.4g} rad", "send q_home = hwc.robot.q_home(robot)"))
    if not _finite(msg["q_home"]):
        out.append(Problem("hello.q_home", "contains NaN or inf"))
    if msg["scene"] not in robot["scenes"]:
        out.append(Problem("hello.scene", f"{msg['scene']!r} is not a scene of robot.json: {', '.join(robot['scenes'])}"))
    modes = [m["name"] for m in msg["modes"]]
    if msg["mode"] not in modes:
        out.append(Problem("hello.mode", f"{msg['mode']!r} is not in hello.modes {modes}"))
    return out


def check_frame(msg: Any, robot: Mapping[str, Any], hello_msg: Mapping[str, Any] | None = None) -> list[Problem]:
    problems = [Problem(f"frame.{p.where}" if p.where else "frame", p.message, p.fix) for p in validate("wire", msg, "frame")]
    if problems:
        return problems
    out: list[Problem] = []
    n = len(robot["joints"])
    if len(msg["q"]) != n:
        out.append(Problem("frame.q", f"has {len(msg['q'])} entries, robot.json has {n} joints (hello.joints order)", f"send exactly {n} values in rad"))
    elif not _finite(msg["q"]):
        out.append(Problem("frame.q", "contains NaN or inf"))
    kind = robot["kin"]["base"]["kind"]
    base = msg.get("base")
    if kind == "free" and not (base and "p" in base):
        out.append(Problem("frame.base", "robot.json has a free base: send {\"p\": [x,y,z mm], \"quat\": [w,x,y,z]}", '"base": {"p": [0, 0, 260], "quat": [1, 0, 0, 0]}'))
    elif kind == "euler6" and not (base and "pose" in base):
        out.append(Problem("frame.base", "robot.json has an euler6 base: send {\"pose\": [x,y,z mm, roll,pitch,yaw deg]}"))
    elif kind == "fixed" and base is not None:
        out.append(Problem("frame.base", "robot.json has a fixed base: omit the key"))
    elif base and "quat" in base:
        norm = math.sqrt(sum(x * x for x in base["quat"]))
        if abs(norm - 1) > QUAT_TOL:
            out.append(Problem("frame.base.quat", f"has norm {norm:.6f}, not 1 (tolerance {QUAT_TOL}); the order is [w, x, y, z]"))
    if hello_msg and msg["mode"] not in [m["name"] for m in hello_msg.get("modes", [])]:
        out.append(Problem("frame.mode", f"{msg['mode']!r} is not in hello.modes"))
    return out


def check(hello_msg: Any, frame_msg: Any, robot: Mapping[str, Any]) -> list[Problem]:
    """All problems of a hello and a frame against the robot they claim to describe; [] means the page can draw it."""
    out = check_hello(hello_msg, robot)
    return out + check_frame(frame_msg, robot, None if out else hello_msg)


def check_targets(msg: Any, robot: Mapping[str, Any]) -> list[Problem]:
    """A `targets` message against the robot: array length N, or a name -> rad object naming real joints."""
    problems = [Problem(f"targets.{p.where}" if p.where else "targets", p.message, p.fix) for p in validate("wire", msg, "targets")]
    if problems:
        return problems
    names = joint_names(dict(robot))
    q = msg["q"]
    if isinstance(q, list):
        out = [] if len(q) == len(names) else [Problem("targets.q", f"has {len(q)} entries, robot.json has {len(names)} joints: send one rad per joint in hello.joints order, or an object {{joint: rad}}")]
    else:
        out = [Problem(f"targets.q.{n}", f"is not a joint of {robot['id']}. Joints: {', '.join(names)}") for n in q if n not in names]
    if not _finite(list(q.values()) if isinstance(q, dict) else q):
        out.append(Problem("targets.q", "contains NaN or inf"))
    return out
