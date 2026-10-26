# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi: its names come from compiled star-imports the checker cannot see; this is the only module that imports it)
"""What hwc reads out of a compiled MJCF: the robot subtree (base body and descendants), its joints, props."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

import mujoco

from hwc.project import JOINT_NAME, Project
from hwc.schemas import Problem

_TYPE = {int(mujoco.mjtJoint.mjJNT_FREE): "free", int(mujoco.mjtJoint.mjJNT_BALL): "ball",
         int(mujoco.mjtJoint.mjJNT_SLIDE): "slide", int(mujoco.mjtJoint.mjJNT_HINGE): "hinge"}


@dataclass
class Joint:
    name: str
    type: str
    body: str
    range: tuple[float, float] | None
    qpos0: float
    actuator: str | None  # the MJCF actuator that drives this joint, whatever its name


@dataclass
class Structure:
    """`joints` are the wire joints in wire order; `bodies` are (name, parent name) of the robot subtree."""

    joints: list[Joint] = field(default_factory=list)
    bodies: list[tuple[str, str | None]] = field(default_factory=list)
    props: list[str] = field(default_factory=list)  # bodies outside the robot subtree (not the world)
    free: list[str] = field(default_factory=list)  # names of free joints in the subtree
    unlisted: list[str] = field(default_factory=list)  # subtree joints missing from an explicit `joints` list


def _name(m: mujoco.MjModel, kind: mujoco.mjtObj, i: int) -> str:
    return mujoco.mj_id2name(m, kind, i) or ""


def compile_scene(path: Path, where: str) -> tuple[mujoco.MjModel | None, list[Problem]]:
    if not path.is_file():
        return None, [Problem(where, f"MJCF file {path.name!r} does not exist at {path}", "fix the path, relative to hwc.json")]
    try:
        return mujoco.MjModel.from_xml_path(str(path)), []
    except (ValueError, RuntimeError) as e:
        return None, [Problem(where, f"MuJoCo cannot compile {path.name}: {" ".join(str(e).split())[:300]}", "open the MJCF with `uv run python -m mujoco.viewer --mjcf=<file>` or fix the line MuJoCo names")]


def read(m: mujoco.MjModel, project: Project, where: str) -> tuple[Structure, list[Problem]]:
    out: list[Problem] = []
    s = Structure()
    base = project.base["body"]
    bid = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, base)
    if bid < 0:
        names = [_name(m, mujoco.mjtObj.mjOBJ_BODY, i) for i in range(1, m.nbody)]
        return s, [Problem("base.body", f"{base!r} is not a body in {where}. Bodies: {', '.join(names)}", f'"body": "{names[0] if names else "base"}"')]
    if m.body_parentid[bid] != 0:
        out.append(Problem("base.body", f"{base!r} must be a direct child of <worldbody> in {where}, its parent is {_name(m, mujoco.mjtObj.mjOBJ_BODY, int(m.body_parentid[bid])) or 'unnamed'!r}"))

    def inside(b: int) -> bool:
        while b > 0:
            if b == bid:
                return True
            b = int(m.body_parentid[b])
        return False

    for b in range(1, m.nbody):
        n = _name(m, mujoco.mjtObj.mjOBJ_BODY, b)
        if inside(b):
            p = int(m.body_parentid[b])
            s.bodies.append((n, _name(m, mujoco.mjtObj.mjOBJ_BODY, p) if p != 0 else None))
        else:
            s.props.append(n or f"#{b}")
    act = {int(m.actuator_trnid[a, 0]): _name(m, mujoco.mjtObj.mjOBJ_ACTUATOR, a) for a in range(m.nu) if m.actuator_trntype[a] == mujoco.mjtTrn.mjTRN_JOINT}
    for j in range(m.njnt):
        t = _TYPE[int(m.jnt_type[j])]
        body = int(m.jnt_bodyid[j])
        n = _name(m, mujoco.mjtObj.mjOBJ_JOINT, j)
        if not inside(body):
            continue
        if t == "free":
            s.free.append(n or f"#{j}")
        elif t == "ball":
            out.append(Problem(where, f"joint {n or j} is a ball joint: hwc/1 supports hinge and slide only", "model it as three hinges"))
        else:
            rng = (float(m.jnt_range[j, 0]), float(m.jnt_range[j, 1])) if m.jnt_limited[j] else None
            s.joints.append(Joint(n, t, _name(m, mujoco.mjtObj.mjOBJ_BODY, body), rng, float(m.qpos0[m.jnt_qposadr[j]]), act.get(j)))
    for j in s.joints:
        if not JOINT_NAME.fullmatch(j.name):
            fix = re.sub("[^a-z0-9_]", "_", j.name.lower())[:40] or "joint_name"
            out.append(Problem(f"{where}: joint in body {j.body!r}", f"name {j.name!r} must match [a-z0-9_]+ (max 40 chars; unnamed joints are not allowed)", f'<joint name="{fix}" ...>'))
    dup = sorted({j.name for j in s.joints if [k.name for k in s.joints].count(j.name) > 1})
    out += [Problem(where, f"joint name {n!r} is not unique") for n in dup]
    want = project.joints
    if want is not None:
        by = {j.name: j for j in s.joints}
        out += [Problem(f"joints[{i}]", f"{n!r} is not a joint of the robot in {where}. Joints: {', '.join(by)}") for i, n in enumerate(want) if n not in by]
        s.unlisted = [j.name for j in s.joints if j.name not in want]
        s.joints = [by[n] for n in want if n in by]
    return s, out
