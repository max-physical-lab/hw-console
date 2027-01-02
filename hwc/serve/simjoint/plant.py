# pyright: reportAttributeAccessIssue=false
"""What a joint machine moves. `Plant` is the whole contract; `MujocoPlant` steps a project's MJCF scene, whose driven
joints carry position actuators."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Protocol

import mujoco
import numpy as np

from hwc import wire
from hwc.mj import Scene


class Plant(Protocol):
    def step(self, dt: float, target: np.ndarray) -> None:
        """Advance `dt` s with the driven joints asked for `target` (wire units, the order of the machine's joints)."""

    def power(self, on: bool) -> None:
        """The drives on, or off (the machine sags under its weight)."""

    def read(self) -> dict[str, Any]:
        """The frame's fields of the state now: `q` (every joint of robot.json, wire order, wire units), `at` (the driven
        joints), and what else the machine says (`base`, `tau`, ...)."""
        ...

    def reset(self) -> None:
        """Back to the home state."""


class MujocoPlant:
    """`names`: the driven joints, in the machine's order. Each needs one position actuator on it."""

    def __init__(self, scene: Scene, names: Sequence[str]):
        self.scene, self.model, self.data = scene, scene.model, scene.data
        self.names = list(names)
        by_joint = {int(self.model.actuator_trnid[a, 0]): a for a in range(self.model.nu)
                    if self.model.actuator_trntype[a] == mujoco.mjtTrn.mjTRN_JOINT}
        self.act, self.adr, self.unit = [], [], []
        for name in self.names:
            j = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_JOINT, name)
            if j not in by_joint:
                raise ValueError(f"joint {name!r} has no actuator in the scene: <position joint=\"{name}\" kp=\"..\"/>")
            self.act.append(by_joint[j])
            self.adr.append(scene.address(name))
            self.unit.append(1000.0 if scene.joint_types[scene.names.index(name)] == "slide" else 1.0)
        self.scale = np.array(self.unit)
        self._rest = 0.0

    def step(self, dt: float, target: np.ndarray) -> None:
        self.data.ctrl[self.act] = target / self.scale
        self._rest += dt / self.model.opt.timestep
        n = int(self._rest)
        self._rest -= n
        if n:
            mujoco.mj_step(self.model, self.data, nstep=n)

    def power(self, on: bool) -> None:
        bit = int(mujoco.mjtDisableBit.mjDSBL_ACTUATION)
        flags = int(self.model.opt.disableflags)
        self.model.opt.disableflags = flags & ~bit if on else flags | bit

    def reset(self) -> None:
        self.scene.reset()

    def read(self) -> dict[str, Any]:
        q = wire.joint_values(self.scene.q().tolist(), self.scene.joint_types, to_wire=True)
        out: dict[str, Any] = {
            "q": [round(float(v), 5) for v in q],
            "at": np.array([self.data.qpos[a] for a, _ in self.adr]) * self.scale,
            "tau": [round(float(self.data.actuator_force[a]), 4) for a in self.act],
            # what each motor carries, as a share of the most it gives (0 where the scene states no limit)
            "load": [round(abs(float(self.data.actuator_force[a])) / top if (top := float(self.model.actuator_forcerange[a, 1])) else 0.0, 3)
                     for a in self.act],
        }
        if (base := self.scene.base()) is not None:
            out["base"] = base
        return out
