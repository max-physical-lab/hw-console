# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""A project's MJCF scene as a simulator handle: wire-order joint addresses, the base readout, wire frames, state snapshots.

The wire order is hwc.json's `joints` (null: MJCF order), the same as robot.json. SI inside (m, rad, s); the readout and
the frame go through `hwc.wire`, which owns the mm conversion."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import mujoco
import numpy as np

from hwc import mjmodel, wire
from hwc.home import read_home
from hwc.project import ConfigError, Project
from hwc.schemas import Problem

_STATE = int(mujoco.mjtState.mjSTATE_INTEGRATION) | int(mujoco.mjtState.mjSTATE_WARMSTART)  # everything mj_step reads


@dataclass(frozen=True)
class Snapshot:
    """Everything a step depends on; `Scene.restore` brings the same future back, bit for bit."""

    state: np.ndarray


class Scene:
    """`model`, `data`; `names` in wire order; `qadr`, `vadr`: their qpos / qvel addresses; `kind`: the base kind."""

    def __init__(self, project: Project, scene: str = "default"):
        self.project, self.scene = project, scene
        if scene not in project.scenes:
            raise ConfigError("hwc.json", [Problem("scenes", f"{scene!r} is not a scene. Scenes: {', '.join(project.scenes)}", f'"scenes": {{"{scene}": "robot.xml"}}')])
        where = f"scene {scene!r}"
        m, problems = mjmodel.compile_scene(project.scenes[scene], f"scenes.{scene}")
        if m is not None:
            s, more = mjmodel.read(m, project, where)
            problems += more
        if m is None or problems:
            raise ConfigError("hwc.json", problems)
        self.model, self.data = m, mujoco.MjData(m)
        self.names = [j.name for j in s.joints]
        self.joint_types = [j.type for j in s.joints]
        ids = [mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_JOINT, n) for n in self.names]
        self.qadr = np.array([m.jnt_qposadr[i] for i in ids], dtype=int)
        self.vadr = np.array([m.jnt_dofadr[i] for i in ids], dtype=int)
        self.kind = project.base["kind"]
        self.body = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, project.base["body"])
        self._base = self._free_joint() if self.kind == "free" else None
        self.reset()

    def _free_joint(self) -> int:
        m = self.model
        for j in range(m.njnt):
            if m.jnt_type[j] == mujoco.mjtJoint.mjJNT_FREE and m.jnt_bodyid[j] == self.body:
                return int(m.jnt_qposadr[j])
        raise ConfigError("hwc.json", [Problem("base", f"kind 'free' needs the <freejoint> on body {self.project.base['body']!r} itself", f'<body name="{self.project.base["body"]}"><freejoint name="root"/>')])

    def address(self, name: str) -> tuple[int, int]:
        """(qpos address, qvel address) of a wire joint."""
        if name not in self.names:
            raise KeyError(f"{name!r} is not a wire joint. Joints: {', '.join(self.names)}")
        i = self.names.index(name)
        return int(self.qadr[i]), int(self.vadr[i])

    def reset(self, q: Any = None) -> None:
        """qpos0, then home; `q` in SI (hinge radians, slide metres) overrides joints in wire order."""
        mujoco.mj_resetData(self.model, self.data)
        home, _ = read_home(self.project.home) if self.project.home else (None, [])
        if home:
            for n, v in home.get("joints", {}).items():
                self.data.qpos[self.address(n)[0]] = v
            if self._base is not None and "base" in home:
                self.data.qpos[self._base:self._base + 7] = [*home["base"]["p"], *home["base"]["quat"]]
        if q is not None:
            self.set_q(q)
        mujoco.mj_forward(self.model, self.data)

    def q(self) -> np.ndarray:
        return self.data.qpos[self.qadr].copy()

    def qd(self) -> np.ndarray:
        return self.data.qvel[self.vadr].copy()

    def set_q(self, q: Any) -> None:
        q = np.asarray(q, dtype=float)
        if q.shape != (len(self.names),):
            raise ValueError(f"q has shape {q.shape}, the wire has {len(self.names)} joints in this order: {', '.join(self.names)}")
        self.data.qpos[self.qadr] = q

    def base_m(self) -> tuple[np.ndarray, np.ndarray] | None:
        """(p in m, unit quat [w,x,y,z]) of a free base from its joint's qpos; None for the other kinds."""
        if self._base is None:
            return None
        v = self.data.qpos[self._base:self._base + 7]
        return v[:3].copy(), v[3:] / math.sqrt(float(v[3:] @ v[3:]))

    def base(self) -> dict[str, list[float]] | None:
        """The wire's `base` of a free robot: p in mm, quat [w,x,y,z] (the numbers `frame` sends)."""
        b = self.base_m()
        return None if b is None else {"p": [float(x) * 1000 for x in b[0]], "quat": [float(x) for x in b[1]]}

    def frame(self, w: float | None = None, *, mode: str, t: float | None = None, **kw: Any) -> dict[str, Any]:
        """A wire frame of the current state (t defaults to the sim time, w to t); kw: paused, k, rt, pose, extras."""
        t = float(self.data.time if t is None else t)
        b = self.base_m()
        base = {} if b is None else {"p_m": b[0].tolist(), "quat": b[1].tolist()}
        return wire.frame(t, t if w is None else w, wire.joint_values(self.q().tolist(), self.joint_types, to_wire=True), mode=mode, **base, **kw)

    def step(self, n: int = 1) -> None:
        mujoco.mj_step(self.model, self.data, nstep=n)

    def snapshot(self) -> Snapshot:
        s = np.zeros(mujoco.mj_stateSize(self.model, _STATE))
        mujoco.mj_getState(self.model, self.data, s, _STATE)
        return Snapshot(s)

    def restore(self, snap: Snapshot) -> None:
        mujoco.mj_setState(self.model, self.data, snap.state, _STATE)
        mujoco.mj_forward(self.model, self.data)
