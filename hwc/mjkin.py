# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""robot.json from a compiled MJCF at qpos0: joints (wire order), kinematic bodies, base poses. SI -> mm happens here.
Joint lines come from `xanchor` / `xaxis` after `mj_forward`, so axes, `pos`, `ref` and frame rotations are MuJoCo's own."""

from __future__ import annotations

import json
from typing import Any

import mujoco
import numpy as np

from hwc import kin, mjmodel
from hwc.project import Project
from hwc.schemas import Problem

MM = 1000.0


def _f(x: Any, nd: int) -> float:
    return round(float(x), nd) + 0.0  # + 0.0 turns -0.0 into 0.0


def _pose(R: Any, t_m: Any) -> dict[str, list[float]]:
    return {"R": [_f(x, 12) for x in np.asarray(R).reshape(9)], "t": [_f(x * MM, 9) for x in t_m]}


def _scale(j: mjmodel.Joint) -> float:
    return MM if j.type == "slide" else 1.0


def joints_doc(project: Project, s: mjmodel.Structure, home: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for i, j in enumerate(s.joints):
        k = _scale(j)
        out.append({"name": j.name, "index": i, "type": j.type, "range": [_f(j.range[0] * k, 12), _f(j.range[1] * k, 12)] if j.range else None,
                    "qpos0": _f(j.qpos0 * k, 12), "home": _f(home.get("joints", {}).get(j.name, j.qpos0) * k, 12),
                    "actuator": j.actuator if project.actuators["kind"] == "mj_position" else None})
    return out


def bodies_doc(m: mujoco.MjModel, d: mujoco.MjData, s: mjmodel.Structure, base_id: int, ids: dict[str, list[str]]) -> tuple[list[dict[str, Any]], list[Problem]]:
    """Robot bodies in MuJoCo (= topological) order. A body may carry at most one wire joint."""
    index = {j.name: i for i, j in enumerate(s.joints)}
    names = {n for n, _ in s.bodies}
    bodies: list[dict[str, Any]] = []
    at: dict[int, int] = {}
    errors: list[Problem] = []
    for b in range(1, m.nbody):
        name = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b) or ""
        if name not in names:
            continue
        mine = [j for j in range(m.njnt) if int(m.jnt_bodyid[j]) == b and mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j) in index]
        if len(mine) > 1:
            errors.append(Problem(f"body {name!r}", f"carries {len(mine)} wire joints ({', '.join(mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j) or '' for j in mine)}): hwc/1 moves a body by one joint",
                                  "chain them: give each extra joint its own <body pos=\"0 0 0\"> below this one"))
            continue
        joint = None
        if mine:
            j = mine[0]
            joint = {"index": index[mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j) or ""], "point": [_f(x * MM, 9) for x in d.xanchor[j]], "dir": [_f(x, 12) for x in d.xaxis[j]]}
        body: dict[str, Any] = {"name": name, "parent": at.get(int(m.body_parentid[b]), -1), "joint": joint, "ids": ids.get(name, [])}
        if b == base_id:
            body["attach"] = "base"
        at[b] = len(bodies)
        bodies.append(body)
    return bodies, errors


def robot_doc(m: mujoco.MjModel, d: mujoco.MjData, project: Project, s: mjmodel.Structure, ids: dict[str, list[str]],
              statics: dict[str, list[str]], source_hash: str) -> tuple[dict[str, Any], list[Problem]]:
    home: dict[str, Any] = json.loads(project.home.read_text()) if project.home else {}
    base_id = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, project.base["body"])
    bodies, errors = bodies_doc(m, d, s, base_id, ids)
    kind = project.base["kind"]
    base: dict[str, Any] = {"kind": kind, "body": project.base["body"]}
    if kind == "euler6":
        errors.append(Problem("base.kind", "'euler6' is a wire convention for externally posed bases; an MJCF cannot declare it", '"kind": "free"  or  "fixed"'))
    elif kind == "free":
        base["qpos0"] = _pose(d.xmat[base_id], d.xpos[base_id])
        hb = home.get("base")
        base["home"] = _pose(kin.quat_matrix(hb["quat"]), hb["p"]) if hb else base["qpos0"]
    robot = {"schema": "hwc.robot/1", "id": project.id, "source_hash": source_hash, "joints": joints_doc(project, s, home),
             "kin": {"base": base, "bodies": bodies}, "scenes": {n: {"static": sorted(v)} for n, v in statics.items()}}
    return robot, errors
