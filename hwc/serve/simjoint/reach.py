# pyright: reportAttributeAccessIssue=false
"""Drag a point of a simulated arm: the joints that put its tip where the hand asks, on the branch it is on.

The arm is a vertical yaw joint (optional), pitch joints in its plane, and optionally a last pitch joint that keeps
the tip's pitch. The yaw is read off the target's bearing, not searched: a target past the axis is reached by leaning
back rather than turning half round, and near the axis, where the bearing says nothing, the yaw stays. The pitch joints
are then solved by damped least squares from where they are, a little at a time."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

import mujoco
import numpy as np

from hwc.serve.machine.modes import Stream
from hwc.serve.refused import Refused, is_number
from hwc.serve.simjoint.motion import Joint, Track

AXIS_MM = 60.0  # nearer the yaw axis than this, the bearing counts for less
MISS_MM = 10.0  # farther than this from the target, the tip has not reached it
TURN = 0.15  # rad, the most the yaw turns for one move of the hand
ELBOW = 0.8  # rad, the bend the other branch is tried from


def _wrap(a: float) -> float:
    return (a + math.pi) % (2 * math.pi) - math.pi


class Reach:
    def __init__(self, model: mujoco.MjModel, joints: Sequence[Joint], *, tip: str, drive: Sequence[str],
                 yaw: str | None = None, level: str | None = None):
        """`tip`: a site, else a body (the centre of mass of it and all it carries); `drive`: the pitch joints, all turning
        the same way; `level`: the pitch joint after them that keeps the tip's pitch. `joints`: the machine's driven ones."""
        self.model, self.data = model, mujoco.MjData(model)
        self.joints = tuple(joints)
        names = [j.name for j in self.joints]
        self.adr = [model.joint(n).qposadr[0] for n in names]
        self.drive = [names.index(n) for n in drive]
        self.yaw = None if yaw is None else names.index(yaw)
        self.level = None if level is None else names.index(level)
        self.site = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_SITE, tip)
        self.body = -1 if self.site >= 0 else model.body(tip).id
        self.lo = np.array([j.lo for j in self.joints])
        self.hi = np.array([j.hi for j in self.joints])
        self._mode: Any = None
        self._pitch = 0.0
        self.last: dict[str, Any] | None = None  # what the hand asked last and how far off the answer is
        if self.yaw is not None:
            zero = np.zeros(len(self.joints))
            here = self.at(zero).copy()
            joint = model.joint(names[self.yaw]).id
            if abs(self.data.xaxis[joint][2]) < 0.99:
                raise ValueError(f"reach: {yaw} is not a vertical yaw")
            self.sense = float(np.sign(self.data.xaxis[joint][2]))
            self.anchor = self.data.xanchor[joint][:2] * 1000
            lean = zero.copy()
            lean[self.drive[0]] = 0.05
            ahead = self.at(lean) - here
            self.ahead = math.atan2(ahead[1], ahead[0])  # the bearing the arm leans to at yaw 0

    def at(self, q: np.ndarray) -> np.ndarray:
        """The tip (mm) at the driven joints `q` (the others at zero)."""
        self.data.qpos[self.adr] = q
        mujoco.mj_kinematics(self.model, self.data)
        mujoco.mj_comPos(self.model, self.data)
        return (self.data.site_xpos[self.site] if self.site >= 0 else self.data.subtree_com[self.body]) * 1000

    def pitch(self, q: np.ndarray) -> float:
        return float(sum(q[i] for i in self.drive) + (0.0 if self.level is None else q[self.level]))

    def _bearing(self, q: np.ndarray, target: np.ndarray, lo: np.ndarray, hi: np.ndarray) -> float:
        i = self.yaw
        rel = target[:2] - self.anchor
        turn = _wrap(float(math.atan2(rel[1], rel[0]) - self.ahead - self.sense * q[i]))
        if abs(turn) > math.pi / 2:
            turn -= math.copysign(math.pi, turn)  # past the axis: lean back instead
        turn *= min(1.0, float(np.linalg.norm(rel)) / AXIS_MM) ** 3
        # a yaw at its limit stops there (a miss is better than a half turn the hand did not ask for), and never leaps
        return float(np.clip(q[i] + self.sense * np.clip(turn, -TURN, TURN), lo[i], hi[i]))

    def miss(self, q: np.ndarray, target: np.ndarray) -> float:
        return float(np.linalg.norm(self.at(q) - target))

    def solve(self, start: np.ndarray, target: np.ndarray, pitch: float | None = None,
              lo: np.ndarray | None = None, hi: np.ndarray | None = None) -> np.ndarray:
        """From `start` to the nearest pose with the tip at `target` (mm) inside the limits; out of reach gives the closest.
        Where the branch it is on cannot get there and the other elbow can, it takes the other."""
        lo, hi = self.lo if lo is None else lo, self.hi if hi is None else hi
        start = np.array(start, float)
        pitch = self.pitch(start) if pitch is None else pitch
        q = self._descend(start, target, pitch, lo, hi)
        if len(self.drive) > 1 and self.miss(q, target) > MISS_MM:
            elbow = self.drive[-1]
            for bend in (-ELBOW, ELBOW):
                seed = start.copy()
                seed[elbow] = np.clip(bend, lo[elbow], hi[elbow])
                other = self._descend(seed, target, pitch, lo, hi)
                if self.miss(other, target) <= MISS_MM:
                    return other
        return q

    def _descend(self, start: np.ndarray, target: np.ndarray, pitch: float, lo: np.ndarray, hi: np.ndarray) -> np.ndarray:
        q = start.copy()

        def keep(p: np.ndarray) -> np.ndarray:
            if self.level is not None:
                p[self.level] = np.clip(pitch - sum(p[i] for i in self.drive), lo[self.level], hi[self.level])
            return p

        if self.yaw is not None:
            q[self.yaw] = self._bearing(q, target, lo, hi)
        keep(q)
        for free in (self.drive, self.drive if self.yaw is None else [self.yaw, *self.drive]):
            for _ in range(25):
                here = self.at(q).copy()
                error = target - here
                if np.linalg.norm(error) < 0.2:
                    return q
                jac = np.empty((3, len(free)))
                for c, i in enumerate(free):
                    p = q.copy()
                    p[i] += 1e-4
                    jac[:, c] = (self.at(keep(p)) - here) / 1e-4
                step = jac.T @ np.linalg.solve(jac @ jac.T + 900 * np.eye(3), error)
                if self.yaw is not None and free[0] == self.yaw:
                    step[0] = np.clip(step[0], -0.02, 0.02)  # only what the arm's own sideways offset needs
                q[free] = np.clip(q[free] + np.clip(step, -0.08, 0.08), lo[free], hi[free])
                keep(q)
        return q

    def follow(self, live: Any, page: Any, p: Any, lo: np.ndarray | None = None, hi: np.ndarray | None = None) -> None:
        """A drag on a SimJoints: stream the machine after the point `p` (mm), keeping the pitch the drag began with."""
        if not isinstance(p, list) or len(p) != 3 or not all(is_number(v) and math.isfinite(v) for v in p):
            raise ValueError("reach: p is x y z in mm")
        with live.lock:
            if live.power != "on":
                raise Refused(f"motors_off: press Power on first (the machine is {live.power})")
            if not isinstance(live.mode, Stream) or live.mode is not self._mode:
                live.end_path()
                live.mode = self._mode = Stream(Track(self.joints, live.commanded), live.t)
                self._pitch = self.pitch(live.commanded)
                self._from = None if self.yaw is None else float(live.commanded[self.yaw])
            target = np.array(p, float)
            lo, hi = self.lo.copy() if lo is None else lo.copy(), self.hi.copy() if hi is None else hi.copy()
            if self.yaw is not None and self._from is not None:
                lo[self.yaw], hi[self.yaw] = max(lo[self.yaw], self._from - math.pi), min(hi[self.yaw], self._from + math.pi)
            goal = self.solve(live.mode.filter.goal, target, self._pitch, lo, hi)
            live.mode.set(goal)
            live.started_by = page
            self.last = {"p": [round(float(v), 1) for v in target],
                         "miss": round(self.miss(goal, target), 1)}
