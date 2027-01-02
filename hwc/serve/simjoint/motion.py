"""Set-points of a joint machine, in wire units (rad or mm): a synchronised minimum-jerk path between poses, a keyframe
script made of them, and the filter a streamed target goes through (speed and acceleration of every joint bounded)."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

PEAK_SPEED = 1.875  # of a minimum-jerk path: distance / duration times this
PEAK_ACCEL = 5.7735  # distance / duration**2 times this
MIN_S = 0.25  # s the shortest path


@dataclass(frozen=True)
class Joint:
    """A driven joint: limits and rest pose in wire units (rad, mm), speed and acceleration per second."""

    name: str
    lo: float
    hi: float
    vmax: float
    amax: float
    park: float = 0.0
    label: str = ""

    def clip(self, value: float) -> float:
        return min(self.hi, max(self.lo, value))


def duration(joints: Sequence[Joint], start: np.ndarray, end: np.ndarray, secs: float = 0.0) -> float:
    """The shortest time every joint stays inside its speed and acceleration, and at least `secs`."""
    need = [MIN_S, secs]
    for joint, d in zip(joints, np.abs(end - start), strict=True):
        need += [PEAK_SPEED * d / joint.vmax, math.sqrt(PEAK_ACCEL * d / joint.amax)]
    return float(max(need))


def _blend(u: float) -> float:
    u = min(1.0, max(0.0, u))
    return u * u * u * (10 - 15 * u + 6 * u * u)


def script_path(joints: Sequence[Joint], start: Sequence[float] | np.ndarray, keys: Sequence[tuple[float, Mapping[str, float]]]) \
        -> tuple[Callable[[float], np.ndarray], float, list[tuple[float, Mapping[str, float]]]]:
    """`keys`: (seconds for the segment, {joint: value}); a joint not named keeps its value, a name that is no joint's is a
    cue given back at its segment's start. -> (pose(t), total s, cues [(t, {name: value})]). A value out of limits is clipped,
    a segment too fast for a joint is lengthened."""
    names = [j.name for j in joints]
    poses, ends, cues = [np.array(start, float)], [0.0], []
    for secs, values in keys:
        goal = poses[-1].copy()
        cue = {k: v for k, v in values.items() if k not in names}
        for i, joint in enumerate(joints):
            if joint.name in values:
                goal[i] = joint.clip(float(values[joint.name]))
        if cue:
            cues.append((ends[-1], cue))
        ends.append(ends[-1] + duration(joints, poses[-1], goal, secs))
        poses.append(goal)

    def pose(t: float) -> np.ndarray:
        for i in range(1, len(poses)):
            if t < ends[i]:
                s = _blend((t - ends[i - 1]) / (ends[i] - ends[i - 1]))
                return poses[i - 1] + s * (poses[i] - poses[i - 1])
        return poses[-1]

    return pose, ends[-1], cues


def move_path(joints: Sequence[Joint], start: Sequence[float] | np.ndarray, goal: Sequence[float], secs: float = 0.0):
    """(pose(t), seconds) from `start` to `goal`."""
    pose, total, _ = script_path(joints, start, [(secs, {j.name: v for j, v in zip(joints, goal, strict=True)})])
    return pose, total


class Track:
    """The filter of a `Stream` (hwc.serve.machine.modes): each joint runs at the latest goal as fast as its speed and
    acceleration allow and stops there without overshoot."""

    omega = 12.0  # rad/s, near the goal

    def __init__(self, joints: Sequence[Joint], x: Sequence[float] | np.ndarray):
        self.joints = joints
        self.vmax = np.array([j.vmax for j in joints])
        self.amax = np.array([j.amax for j in joints])
        self.reset(x)

    def reset(self, pose) -> None:
        self.x = np.array(pose, float)
        self.goal = self.x.copy()
        self.v = np.zeros_like(self.x)
        self._t: float | None = None

    def set(self, pose) -> None:
        self.goal = np.array([j.clip(float(v)) for j, v in zip(self.joints, pose, strict=True)])

    def at(self, t: float) -> np.ndarray:
        dt = 0.0 if self._t is None else min(0.05, max(0.0, t - self._t))
        self._t = t
        if dt:
            d = self.goal - self.x
            # the speed that still brakes to rest at the goal, no faster than the joint, and linear close in
            brake = np.minimum(np.sqrt(2 * self.amax * np.abs(d)), self.omega * np.abs(d))
            want = np.sign(d) * np.minimum(brake, self.vmax)
            self.v += np.clip(want - self.v, -self.amax * dt, self.amax * dt)
            step = self.v * dt
            there = np.abs(step) >= np.abs(d)
            self.x = np.where(there & (np.sign(step) == np.sign(d)), self.goal, self.x + step)
            self.v = np.where(self.x == self.goal, 0.0, self.v)
        return self.x.copy()

    def moving(self) -> bool:
        return bool(np.any(np.abs(self.goal - self.x) > 1e-6) or np.any(np.abs(self.v) > 1e-6))

    def take_refusal(self) -> str | None:
        return None
