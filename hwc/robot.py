"""robot.json helpers: the canonical hash, joint/q_home readers, and the checks a JSON Schema cannot express."""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

from hwc.schemas import Problem, validate


def canonical(doc: Any) -> str:
    return json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def robot_hash(robot: dict[str, Any]) -> str:
    """The wire's `robot_hash`: sha256 of robot.json's canonical JSON (sorted keys, no whitespace)."""
    return hashlib.sha256(canonical(robot).encode()).hexdigest()


def joint_names(robot: dict[str, Any]) -> list[str]:
    return [j["name"] for j in robot["joints"]]


def q_home(robot: dict[str, Any]) -> list[float]:
    return [j["home"] for j in robot["joints"]]


def _rotation_error(R: list[float]) -> float:
    """Max |R R^T - I| entry and |det R - 1|, whichever is larger: the gate for 'is a rotation matrix'."""
    m = [R[0:3], R[3:6], R[6:9]]
    err = max(abs(sum(m[i][k] * m[j][k] for k in range(3)) - (i == j)) for i in range(3) for j in range(3))
    det = (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
           + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))
    return max(err, abs(det - 1))


def validate_robot(robot: Any) -> list[Problem]:  # noqa: C901
    """Schema violations first; only a schema-valid document gets the cross-reference checks."""
    found = validate("robot", robot)
    if found:
        return found
    out: list[Problem] = []
    joints, bodies = robot["joints"], robot["kin"]["bodies"]
    names = [j["name"] for j in joints]
    for i, j in enumerate(joints):
        if j["index"] != i:
            out.append(Problem(f"joints[{i}].index", f"is {j['index']} but sits at position {i}: wire q order is the array order", f'"index": {i}'))
        if names.count(j["name"]) > 1:
            out.append(Problem(f"joints[{i}].name", f"{j['name']!r} is not unique"))
        r = j["range"]
        if r is not None and not r[0] <= j["home"] <= r[1]:
            out.append(Problem(f"joints[{i}].home", f"{j['home']} is outside the range {r}", "move the joint into its range in the home file"))
    used: dict[int, str] = {}
    seen_ids: dict[str, str] = {}
    for k, b in enumerate(bodies):
        if b["parent"] >= k:
            out.append(Problem(f"kin.bodies[{k}].parent", f"is {b['parent']}: bodies are in topological order, parent < own index {k}", "move the parent body earlier in the array"))
        if b["joint"] is not None:
            ji = b["joint"]["index"]
            d = b["joint"]["dir"]
            if ji >= len(joints):
                out.append(Problem(f"kin.bodies[{k}].joint.index", f"is {ji} but there are {len(joints)} joints"))
            elif ji in used:
                out.append(Problem(f"kin.bodies[{k}].joint.index", f"joint {ji} ({names[ji]}) already moves body {used[ji]!r}"))
            else:
                used[ji] = b["name"]
            if math.sqrt(sum(x * x for x in d)) < 1e-9:
                out.append(Problem(f"kin.bodies[{k}].joint.dir", "is the zero vector"))
        for pid in b["ids"]:
            if pid in seen_ids:
                out.append(Problem(f"kin.bodies[{k}].ids", f"part {pid!r} is also in body {seen_ids[pid]!r}: a part has one body"))
            seen_ids[pid] = b["name"]
    out += [Problem(f"joints[{i}]", f"{n!r} is moved by no body in kin.bodies") for i, n in enumerate(names) if i not in used]
    for s, sc in robot["scenes"].items():
        out += [Problem(f"scenes.{s}.static", f"part {p!r} is also in body {seen_ids[p]!r}: static parts never move") for p in sc["static"] if p in seen_ids]
    for m, mim in enumerate(robot["kin"].get("mimics", [])):
        if mim["of"] >= len(joints):
            out.append(Problem(f"kin.mimics[{m}].of", f"is {mim['of']} but there are {len(joints)} joints"))
    base = robot["kin"]["base"]
    for key in ("qpos0", "home"):
        if key in base and (e := _rotation_error(base[key]["R"])) > 1e-6:
            out.append(Problem(f"kin.base.{key}.R", f"is not a rotation matrix (error {e:.2e} > 1e-6)", "re-run `hwc build`; R is row-major and orthonormal"))
    return out
