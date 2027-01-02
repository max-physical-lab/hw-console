"""A machine whose pose is its axis values (the axes turn; a pose is one angle a drive, in degrees): what `Runner` reads and gives orders
for, with no kinematics between the two. The shaper of `shaper.py` is the filter of its `Stream`."""

from __future__ import annotations

import contextlib
from collections import deque
from typing import Any

import numpy as np

from hwc.motor.conn import RtError
from hwc.motor.rate import HOST_HZ
from hwc.serve.machine.modes import Follow, Hold, Stream
from hwc.serve.machine.orders import ANSWER_S, Orders
from hwc.serve.machine.runner import Runner
from hwc.serve.machine.shaper import Shaper


class Identity:
    """Pose in degrees, drive angles in radians: the same numbers. Every finite pose is in reach."""

    def reach(self, pose: Any, q: Any) -> tuple[np.ndarray, np.ndarray]:
        out = np.radians(np.asarray(pose, float))
        return out, np.isfinite(out)


# How far a setpoint may lead the one the daemon says it commands before it waits: what following it takes (the telemetry's age, the
# daemon's filter), and no more. The speed counted is the daemon's own: one that stands gets `LEAD` only.
LEAD = 5.0  # pose units
LEAD_S = 0.15  # s of the daemon's speed on top


def leads(x: Any, v: Any, host: Any) -> bool:
    """Whether the host's setpoint `x`, moving at `v`, has run ahead of what the daemon commands: it rests, catches up at its limits or
    does not follow at all."""
    way, d = np.sign(v), x - host.setpoint
    return bool(np.any(np.where(way == 0, np.abs(d), d * way) > LEAD + LEAD_S * np.abs(host.velocity())))


class AxesStream(Stream[Shaper]):
    """A shaped stream that does not run ahead of the daemon: one that has waits, and goes on from where the daemon is."""

    def pose(self, t: float, host: Any) -> np.ndarray:
        f = self.filter
        return f.stand(t, host.setpoint) if leads(f.x, f.v, host) else f.at(t)


class AxesFollow(Follow):
    """A trajectory whose time stands while the daemon is behind it."""

    _last: tuple[np.ndarray, np.ndarray, float] | None = None  # the pose last given, its velocity, when

    def pose(self, t: float, host: Any) -> np.ndarray:
        if self._last is not None:
            x, v, then = self._last
            if leads(x, v, host):
                assert self.t0 is not None
                self.t0 += t - then
                self._last = x, v, t
                return x
        pose = super().pose(t, host)
        v = np.zeros_like(pose) if self._last is None or not t > self._last[2] else (pose - self._last[0]) / (t - self._last[2])
        self._last = pose, v, t
        return pose


class _Cell:
    value = False


class _Theta:
    theta = 0.0


class AxesHost:
    """The host state `Runner` mirrors the daemon into."""

    cal = None
    lost: str | None = None

    def __init__(self, n: int, rate: float = HOST_HZ):
        self.rate = float(rate)
        self.ik = Identity()
        self.mode: Any = Hold(np.zeros(n))
        self.ticks: deque = deque()
        self.asked: deque = deque()
        self.t = 0.0
        self.power = "unknown"
        self.unreachable = False
        self.resynced = 0
        self.freeze = _Cell()
        self.trim_dropped = 0
        self.trim = None
        self.setpoint = np.zeros(n)
        self.q = np.full(n, np.nan)
        self.enc = None
        self.sync = _Theta()

    def trim_target(self) -> None:
        return None

    def velocity(self) -> np.ndarray:
        """The command's velocity (pose units/s) between the last two ticks heard of; zero where there are none."""
        if len(self.ticks) < 2:
            return np.zeros_like(self.setpoint)
        (t0, x0), (t1, x1) = self.ticks[-2], self.ticks[-1]
        return np.zeros_like(self.setpoint) if not t1 > t0 else (x1 - x0) / (t1 - t0)


class AxesOrders(Orders):
    def resume(self, mode: Any) -> None:
        """The board's hold of a host that fell silent is ended by the motion that was asked for."""
        machine: Any = self._r.machine
        if machine.motion_hold() is not None and (client := self._client()) is not None:
            with contextlib.suppress(RtError):  # (`ready` says what the daemon refuses of the motion itself)
                client.rpc("resume_motion", timeout_s=ANSWER_S)

    def same_zeros(self, a: tuple[float, ...] | None, b: tuple[float, ...] | None) -> bool:
        return a == b


class AxesRunner(Runner):
    orders_class = AxesOrders

    def __init__(self, host: AxesHost, machine: Any, clock: Any, a_lim: float, rate: float = HOST_HZ, log: Any = None):
        self.a_lim = a_lim
        super().__init__(host, machine, clock, rate, log)

    def launch(self, mode: Any, check: Any, go_in: Any = lambda: None) -> None:
        """`mode` drives the machine from here: made ready without the lock, installed under it once `check()` has not refused (it raises
        when it does: the machine holds on as it was), `go_in()` run in the same stretch."""
        ready = self.orders.ready(mode)
        with self.lock:
            check()
            start = self.orders.install(ready, go_in)
        self.orders.started(mode, start)
