"""The home-pose file: where the robot stands at hello, in the units the units block declares."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from hwc.project import Project
from hwc.schemas import Problem

EXAMPLE = '{"units": {"joints": "rad", "base.p": "m"}, "joints": {"left_hip": 0.0}, "base": {"p": [0, 0, 0.3], "quat": [1, 0, 0, 0]}}'
UNITS = {"joints": "rad", "base.p": "m"}
QUAT_TOL = 1e-3  # |norm - 1| a hand-typed quaternion may be off by (0.7071 has 1.4e-5)


def read_home(path: Path) -> tuple[dict[str, Any] | None, list[Problem]]:
    try:
        doc = json.loads(path.read_text())
    except FileNotFoundError:
        return None, [Problem("home", f"{path.name!r} does not exist at {path}", f"create it, e.g. {EXAMPLE}")]
    except json.JSONDecodeError as e:
        return None, [Problem(path.name, f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}")]
    return doc, []


def _nums(v: Any, n: int) -> bool:
    return isinstance(v, list) and len(v) == n and all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) for x in v)


def check_home(doc: Any, project: Project, joints: list, file: str) -> list[Problem]:
    """`joints` are mjmodel.Joint in wire order. Every joint is required, none may be unknown, all within range."""
    if not isinstance(doc, dict):
        return [Problem(file, f"must be an object, got {type(doc).__name__}", f"start from {EXAMPLE}")]
    out: list[Problem] = []
    for k in doc:
        if k not in ("units", "joints", "base", "source"):
            out.append(Problem(f"{file}.{k}", "unknown key. Allowed: units, joints, base, source (a free-text note on where the numbers come from)", f"delete {k!r}"))
    if "source" in doc and not isinstance(doc["source"], str):
        out.append(Problem(f"{file}.source", f"must be a string, got {type(doc['source']).__name__}", '"source": "measured on the bench 2026-10-01"'))
    if doc.get("units") != UNITS:
        out.append(Problem(f"{file}.units", f"is {doc.get('units')!r}; the home file must declare exactly {UNITS}", f'"units": {json.dumps(UNITS)}  (values are converted by the build, never guessed)'))
    hj = doc.get("joints")
    if not isinstance(hj, dict):
        out.append(Problem(f"{file}.joints", f"must be an object joint name -> radians, got {type(hj).__name__}", '"joints": {"left_hip": 0.0}'))
        hj = {}
    names = [j.name for j in joints]
    out += [Problem(f"{file}.joints.{n}", "required key is missing: every joint needs a home value", f'"{n}": 0.0') for n in names if n not in hj]
    out += [Problem(f"{file}.joints.{n}", f"is not a joint of the robot. Joints: {', '.join(names)}", f"delete {n!r}") for n in hj if n not in names]
    for j in joints:
        v = hj.get(j.name)
        if v is None:
            continue
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v):
            out.append(Problem(f"{file}.joints.{j.name}", f"must be a finite number, got {v!r}"))
        elif j.range and not j.range[0] <= v <= j.range[1]:
            out.append(Problem(f"{file}.joints.{j.name}", f"{v} is outside the joint range [{j.range[0]:.4f}, {j.range[1]:.4f}]", f"use a value inside the range, e.g. {min(max(v, j.range[0]), j.range[1]):.4f}"))
    kind = project.base["kind"]
    base = doc.get("base")
    if kind == "free":
        if not isinstance(base, dict) or not _nums(base.get("p"), 3) or not _nums(base.get("quat"), 4):
            out.append(Problem(f"{file}.base", f"a free base needs p (3 numbers, metres) and quat ([w,x,y,z], unit); got {base!r}", '"base": {"p": [0, 0, 0.3], "quat": [1, 0, 0, 0]}'))
        elif abs((norm := math.sqrt(sum(x * x for x in base["quat"]))) - 1) > QUAT_TOL:
            out.append(Problem(f"{file}.base.quat", f"has norm {norm:.6f}, not 1 (tolerance {QUAT_TOL}); the order is [w, x, y, z]", "normalise it"))
    elif base is not None:
        out.append(Problem(f"{file}.base", f"is only used with base.kind 'free', this robot's is {kind!r}", 'delete "base"'))
    return out
