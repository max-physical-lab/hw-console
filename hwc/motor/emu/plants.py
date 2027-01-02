# pyright: reportAttributeAccessIssue=false
"""What a machine's drives sit on, as the co-simulation world (world.py) needs it: `Plant` below.

CrudePlant   a unit inertia on each drive's shaft, held by stops (a jammed axis): fast (for tests that do not compare mechanics)
MjcfPlant    a machine described by an MJCF the caller names: one hinge per drive
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Protocol

import numpy as np

from .drive import Drive
from .drivelink import DriveLink
from .record import Record
from .servo import load, with_vdc

# The friction constraint's softness (dof solref, solimp): MuJoCo's default (0.02, 0.9-0.95) creeps under a held load at
# 0.44 deg/s; these 2e-4 deg/s.
HOLD_SOLREF, HOLD_SOLIMP = (0.001, 1.0), (0.999, 0.9999, 0.001, 0.5, 2.0)
# A model no drive holds or turns, whose joints have been below REST_RAD_S for REST_S, stays as it is until a drive is enabled: its
# physics is not computed and its clock moves up to QUIET_S at once (the drives still take and answer their frames).
REST_RAD_S, REST_S, QUIET_S = 1e-3, 0.5, 1e-3


class Plant(Protocol):
    """The drives' shafts and what they move. A step takes each drive's torque command and gives back the shafts: every drive's
    `theta`, `omega` (motor rad, rad/s) are its state at the last step."""

    drives: list[DriveLink]
    dt: float

    @property
    def s(self) -> int: ...  # steps made

    @property
    def t(self) -> float: ...

    @property
    def theta(self) -> np.ndarray: ...

    def step(self) -> None: ...

    def run_to(self, s: int) -> None:
        """Steps toward step `s`, never past it; it may return sooner, after a step whose drive posted a frame."""

    def outputs(self) -> np.ndarray:
        """The output angles, rad from pose 0."""
        ...


def servo_params(vdc: float) -> tuple[dict, dict]:
    """(the drive model's parameters at a supply of `vdc` V, the bench's fixed values)."""
    p, fixed = load()
    return with_vdc(p, fixed, vdc), fixed


def _links(servo_p: dict, abs0, clocks, log: Record) -> list[DriveLink]:
    return [DriveLink(i, log, Drive(servo_p, None, float(abs0[i]), clocks[i])) for i in range(len(abs0))]


class CrudePlant:
    """Each shaft: a unit inertia driven by the drive's acceleration command, held by stops."""

    def __init__(self, abs0, clocks, theta0, log: Record, ratio: float | np.ndarray, vdc: float):
        self.servo_p = servo_params(vdc)[0]
        self.dt = self.servo_p["dt"]
        self.n, self.ratio, self.s = len(abs0), ratio, 0
        self.q0 = np.zeros(self.n)
        self.m = SimpleNamespace(opt=SimpleNamespace(timestep=self.dt))
        self.drives = _links(self.servo_p, abs0, clocks, log)
        self.theta, self.omega = np.array(theta0, float), np.zeros(self.n)
        self.lo, self.hi = (
            np.full(self.n, -np.inf),
            np.full(self.n, np.inf),
        )  # stops: a jammed shaft has both on itself

    @property
    def t(self) -> float:
        return self.s * self.dt

    def step(self) -> None:
        t = self.t
        for i, dv in enumerate(self.drives):
            a = dv.step(t, self.theta[i], self.omega[i])
            self.omega[i] += a * self.dt
            self.theta[i] += self.omega[i] * self.dt
            if not self.lo[i] <= self.theta[i] <= self.hi[i]:  # a stop: the shaft stays on it
                self.theta[i], self.omega[i] = (
                    min(max(self.theta[i], self.lo[i]), self.hi[i]),
                    0.0,
                )
        self.s += 1

    def run_to(self, s: int) -> None:
        while self.s < s:
            self.step()

    def outputs(self) -> np.ndarray:
        return self.theta / self.ratio


class MjcfPlant:
    """The MJCF at `path`, drive i being the hinge of its actuator i. The actuators are off (the drive models are the servo); a
    drive's torque is ratio x rotor inertia x its acceleration command, on the joint. Gravity, link inertia and the rotors
    (armature) are the model's own. The axes turn endlessly: joint ranges are switched off. `joints`: what the model lacks
    (friction_nm, damping_nms by drive; they replace the model's) and integral_s, the drives' integral time (servo.py), if they have one."""

    def __init__(
        self,
        path: str | Path,
        abs0,
        clocks,
        log: Record,
        ratio: tuple[float, ...],
        joints: dict,
        vdc: float,
    ):
        import mujoco  # lazy: only a machine with a model of its own loads it

        servo_p, fixed = servo_params(vdc)
        if "integral_s" in joints:  # the machine's drives run with an integral term
            servo_p = {**servo_p, "ti": float(joints["integral_s"])}
        self.m = mujoco.MjModel.from_xml_path(str(path))
        if self.m.nu != len(ratio):
            raise ValueError(f"{path}: {self.m.nu} actuators for {len(ratio)} drives")
        self.m.opt.timestep = self.dt = servo_p["dt"]
        self.m.opt.disableflags |= int(mujoco.mjtDisableBit.mjDSBL_ACTUATION)
        self.d, self.n, self.s = mujoco.MjData(self.m), self.m.nu, 0
        self.ratio, self.j0 = np.array(ratio), fixed["j0"]
        jnt = self.m.actuator_trnid[:, 0]
        self.adr, self.dof = self.m.jnt_qposadr[jnt], self.m.jnt_dofadr[jnt]
        self._axes = [(int(q), int(v), float(n), float(n) * self.j0) for q, v, n in zip(self.adr, self.dof, ratio, strict=True)]
        self.m.jnt_limited[jnt] = 0
        self.m.dof_frictionloss[self.dof] = joints["friction_nm"]
        self.m.dof_damping[self.dof] = joints["damping_nms"]
        self.m.dof_solref[self.dof], self.m.dof_solimp[self.dof] = (
            HOLD_SOLREF,
            HOLD_SOLIMP,
        )  # (stiff: friction holds, no creep)
        self.drives = _links(servo_p, abs0, clocks, log)
        self._mj_step = mujoco.mj_step
        self._calm = 0  # steps in a row at rest with no drive enabled
        self._rest, self._quiet = round(REST_S / self.dt), round(QUIET_S / self.dt)

    @property
    def t(self) -> float:
        return self.s * self.dt

    def step(self) -> None:
        t, d = self.t, self.d
        qpos, qvel, qfrc = d.qpos, d.qvel, d.qfrc_applied
        for dv, (q, v, n, nj) in zip(self.drives, self._axes, strict=True):
            # plain floats: numpy's scalars made this loop cost as much as MuJoCo's step
            qfrc[v] = nj * dv.step(t, n * qpos.item(q), n * qvel.item(v))
        self._mj_step(self.m, d)
        self.s += 1
        still = not any(dv.enabled for dv in self.drives) and all(abs(qvel.item(v)) < REST_RAD_S for _, v, _, _ in self._axes)
        self._calm = self._calm + 1 if still else 0

    def run_to(self, s: int) -> None:
        if self.s >= s:
            return
        if self._calm < self._rest:
            self.step()
            return
        self.s = min(s, self.s + self._quiet)
        t, qpos = self.t, self.d.qpos
        for dv, (q, _, n, _) in zip(self.drives, self._axes, strict=True):
            dv.step(t, n * qpos.item(q), 0.0)
        if any(dv.enabled for dv in self.drives):
            self._calm = 0

    def outputs(self) -> np.ndarray:
        return self.d.qpos[self.adr].copy()

    @property
    def theta(self) -> np.ndarray:
        return self.outputs() * self.ratio
