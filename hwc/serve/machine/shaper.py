"""A jerk-limited setpoint for N independent axes, worked out as it goes: toward a position, or at a velocity. It is the filter of a `Stream`
(modes.py) for a machine whose pose is its axis values (axes.py), so a drag, a move to an angle and a speed command are one motion law and a
change between them has no step in speed or acceleration.

Each step wants a velocity and slews the acceleration toward it. Toward a position that velocity is the one from which the room left still stops
(the acceleration first has to come back to zero: the state a moment ahead is judged), with the slope of that curve fed forward so it is followed
without lag. Units are the pose's own; positions are totals, nothing is wrapped and nothing has an end. The speed, acceleration and jerk limits
hold whatever is asked of it and however often."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from numpy.typing import ArrayLike

STEP_S = 0.005  # s the law is integrated at
NEAR = 12.0  # 1/s: close in, the velocity wanted is this many times the room left (no chatter at the end)
FOLLOW = 30.0  # 1/s: how hard the acceleration goes after the velocity wanted
SHARE_A, SHARE_J = 0.9, 0.6  # of the limits the stopping curve plans on; the rest is the following's room
DONE_X, DONE_V, DONE_A = 1e-4, 2e-3, 0.5  # at rest on the goal (pose units, /s, /s^2): a snap this small is under every limit


def stop_speed(d: float, a_max: float, j_max: float) -> float:
    """The speed that comes to rest within `d` from zero acceleration."""
    if d >= a_max**3 / j_max**2:
        k = a_max * a_max / j_max
        return 0.5 * (-k + math.sqrt(k * k + 8.0 * a_max * d))
    return (d * d * j_max) ** (1.0 / 3.0)


def _advance(x: float, v: float, a: float, goal: float | None, rate: float, v_max: float, a_max: float, j_max: float, j_hard: float, dt: float):
    """One axis one step on: toward `goal`, or (goal None) toward the velocity `rate`."""
    feed = 0.0
    if goal is None:
        want = max(-v_max, min(v_max, rate))
    else:
        ahead = abs(a) / j_max * 0.5  # s the acceleration takes to come off
        e = goal - (x + v * ahead + a * ahead * ahead / 3.0)
        d = abs(e)

        def curve(room: float) -> float:
            return min(stop_speed(room, a_max * SHARE_A, j_max * SHARE_J), NEAR * room)

        speed = curve(d)
        want = math.copysign(min(v_max, speed), e)
        if speed < v_max and e * v > 0.0:
            h = max(d * 1e-3, 1e-9)
            feed = -(curve(d + h) - speed) / h * v
    # the speed this ends at if the acceleration now comes off: at the hard jerk limit, whatever share of it is being planned with
    off = want - (v + a * abs(a) / (2.0 * j_hard))
    acc = feed + math.copysign(min(math.sqrt(2.0 * j_max * SHARE_J * abs(off)), FOLLOW * abs(off)), off)
    acc = max(-a_max, min(a_max, acc))
    slew = j_hard if acc * a < 0.0 or abs(acc) < abs(a) else j_max  # taking acceleration off is never slowed
    a_new = a + max(-slew * dt, min(slew * dt, acc - a))
    v_new = v + (a + a_new) / 2.0 * dt
    return x + (v + v_new) / 2.0 * dt, v_new, a_new


class Shaper:
    """`v_max`, `a_max`, `j_max`: each axis' limits. `set(pose)`: go there (`speed`: no faster than that on the axis that goes furthest, and
    `together`: the axes arrive at once, on a straight line); `drive(rates)`: move at those velocities until told otherwise."""

    omega = 0.0  # (`Stream.state` reports a filter's bandwidth: this law has none)

    def __init__(self, pose: ArrayLike, v_max: ArrayLike, a_max: ArrayLike, j_max: ArrayLike):
        self.v_max, self.a_max, self.j_max = (np.array(v, float) for v in (v_max, a_max, j_max))
        self.reset(pose)

    def reset(self, pose: Any) -> None:
        """At rest at `pose`."""
        self.x = np.array(pose, float)
        self.v, self.a = np.zeros_like(self.x), np.zeros_like(self.x)
        self.goal = self.x.copy()
        self._rates: np.ndarray | None = None
        self._limits = (self.v_max, self.a_max, self.j_max)
        self._t: float | None = None

    def set(self, pose: ArrayLike, speed: float | None = None, smooth: float = 1.0, together: bool = False) -> None:
        """`smooth`: the share of the jerk and acceleration limits used (0..1]."""
        self.goal = np.array(pose, float)
        self._rates = None
        v = self.v_max if speed is None else np.minimum(self.v_max, speed)
        a, j = self.a_max * smooth, self.j_max * smooth
        d = np.abs(self.goal - self.x)
        if together and float(d.max()) > DONE_X:
            share = np.maximum(d / d.max(), 0.05)
            lead = float(min(v / share))
            v, a, j = np.minimum(v, lead * share), np.minimum(a, min(a / share) * share), np.minimum(j, min(j / share) * share)
        self._limits = (v, a, j)

    def drive(self, rates: ArrayLike) -> None:
        self._rates = np.array(rates, float)
        self._limits = (self.v_max, self.a_max, self.j_max)

    def step(self, dt: float) -> np.ndarray:
        n = max(1, math.ceil(dt / STEP_S - 1e-9))
        h = dt / n
        v_max, a_max, j_max = self._limits
        for i in range(len(self.x)):
            x, v, a = float(self.x[i]), float(self.v[i]), float(self.a[i])
            goal = None if self._rates is not None else float(self.goal[i])
            rate = 0.0 if self._rates is None else float(self._rates[i])
            for _ in range(n):
                x, v, a = _advance(x, v, a, goal, rate, float(v_max[i]), float(a_max[i]), float(j_max[i]), float(self.j_max[i]), h)
                if goal is not None and abs(goal - x) < DONE_X and abs(v) < DONE_V and abs(a) < DONE_A:
                    x, v, a = goal, 0.0, 0.0
                    break
            self.x[i], self.v[i], self.a[i] = x, v, a
        if self._rates is not None:
            self.goal = self.x.copy()
        return self.x.copy()

    def at(self, t: float) -> np.ndarray:
        """The setpoint at host time `t` (s); a long gap is not run through at once."""
        dt = 0.0 if self._t is None else min(max(0.0, t - self._t), 0.05)
        self._t = t if self._t is None else max(self._t, t)
        return self.step(dt) if dt > 0.0 else self.x.copy()

    def stand(self, t: float, pose: ArrayLike) -> np.ndarray:
        """Host time `t` passes with the setpoint at rest at `pose`, to go on from there; what is wanted stays wanted."""
        self._t = t if self._t is None else max(self._t, t)
        self.x = np.array(pose, float)
        self.v, self.a = np.zeros_like(self.x), np.zeros_like(self.x)
        return self.x.copy()

    def moving(self) -> bool:
        if self._rates is not None and np.any(self._rates):
            return True
        return bool(np.any(np.abs(self.v) > DONE_V) or np.any(np.abs(self.a) > DONE_A) or np.any(np.abs(self.goal - self.x) > DONE_X))

    def take_refusal(self) -> str | None:
        return None

    def settle_time(self, limit: float = 600.0) -> tuple[list[np.ndarray], float]:
        """(the setpoints every STEP_S from here to rest, how long that takes), run on a copy."""
        twin = Shaper(self.x, self.v_max, self.a_max, self.j_max)
        twin.v, twin.a, twin.goal, twin._limits = self.v.copy(), self.a.copy(), self.goal.copy(), self._limits
        samples = [twin.x.copy()]
        while twin.moving() and len(samples) * STEP_S < limit:
            samples.append(twin.step(STEP_S))
        return samples, (len(samples) - 1) * STEP_S
