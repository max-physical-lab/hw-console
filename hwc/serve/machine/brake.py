"""A stop the drives can follow: the host leaves what was driving it by braking from the command's own velocity to rest, then holds
there. Holding the setpoint at once would drop the command's speed to 0 in one tick: an acceleration over any drive's cap.

The brake: the pose goes on along the command's last velocity u0 (pose units per s), slowing at a constant rate to rest over T,
x(s) = x0 + u0·(s − s²/2T), then stays at x0 + u0·T/2. The cranks follow it at q̇0·(1 − s/T): their deceleration is q̇0 / T (the
kinematics' curvature over the short way adds second-order terms, held by the share below), T = max|q̇0| / (BRAKE_SHARE · a_lim).
The way it leaves the path it was on is q̇0·T/2 in crank angle. Slowing along the old path instead has no bound: that path may itself
accelerate while the brake slows it."""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import ArrayLike

from hwc.serve.machine.modes import Hold

BRAKE_SHARE = 0.8  # of a_lim the brake's own deceleration takes; the rest is the curvature's and the trim's room
STILL = 0.05  # deg/s: a crank slower than this is at rest (no brake: a Hold)


class Brake(Hold):
    """Hold's kind (every check that asks "is the host driving?" reads it as held, so a second Stop does not restart it): from (t0, x0)
    at velocity u0 to rest over T, then the pose it came to (`target`)."""

    def __init__(self, x0: ArrayLike, u0: ArrayLike, T: float, t0: float, label: str = "idle"):
        self.x0 = np.array(x0, float)
        self.u0 = np.array(u0, float)
        self.T = float(T)
        self.t0 = float(t0)
        super().__init__(self.x0 + self.u0 * self.T / 2, label)

    def pose(self, t: float, host: object) -> np.ndarray:
        s = min(max(t - self.t0, 0.0), self.T)
        return self.x0 + self.u0 * (s - s * s / (2 * self.T))


def stop_mode(host: Any, label: str | None, a_lim: float) -> Hold:
    """The mode a host is left in when what drives it stops: a Brake from its last two ticks (the command's velocity between them) that
    keeps the cranks under `a_lim` (deg/s²), a Hold when it is still, and the hold already in when it is one, a brake under way included
    (a second stop does not move its end). A host in Hold has no command velocity of its own: braking along what its last two ticks
    happened to be would leave the path it held. `label`: the session mode the hold says; None: that of the mode it replaces.

    `host`: `mode`, `ticks` ((s, pose) in the order of their times), `setpoint`, `q` (crank rad) and `ik.reach(pose, q) -> (q, ok)`."""
    says: str = host.mode.label if label is None else label
    if isinstance(host.mode, Brake):
        host.mode.label = says
        return host.mode
    if isinstance(host.mode, Hold):
        return Hold(host.mode.target, says)
    if len(host.ticks) < 2:
        return Hold(host.setpoint, says)
    (t0, x0), (t1, x1) = host.ticks[-2], host.ticks[-1]
    dt = t1 - t0
    if not dt > 0:
        return Hold(host.setpoint, says)
    (q0, ok0), (q1, ok1) = (host.ik.reach(np.asarray(x, float), host.q) for x in (x0, x1))
    if not (ok0.all() and ok1.all()):
        return Hold(host.setpoint, says)
    speed = float(np.abs(np.degrees(q1 - q0)).max() / dt)  # deg/s, the fastest crank between the two
    if not speed > STILL:  # (and a NaN: held)
        return Hold(host.setpoint, says)
    return Brake(x1, (np.asarray(x1, float) - np.asarray(x0, float)) / dt, speed / (BRAKE_SHARE * a_lim), t1, says)
