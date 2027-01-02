"""A smooth path through saved poses as a function of time: a cubic spline (continuous velocity and acceleration) over the chord lengths,
run with an eased or even clock, stretched where it would ask an axis for more than its speed or acceleration. Open paths start and end at
rest; a loop closes on itself, and an axis that turns without end closes the short way (so a loop may go round)."""

from __future__ import annotations

from collections.abc import Callable
import math

import numpy as np
from numpy.typing import ArrayLike

SAMPLES = 2000  # where a path's speed and acceleration are read


def _second(s: np.ndarray, p: np.ndarray, periodic: bool, flat: bool) -> np.ndarray:
    """The spline's second derivatives at its knots. Open: ends at zero speed (`flat`) ; periodic: as on the loop."""
    n = len(s)
    h = np.diff(s)
    m = n - 1 if periodic else n
    a = np.zeros((m, m))
    r = np.zeros((m, p.shape[1]))
    slope = np.diff(p, axis=0) / h[:, None]
    for i in range(m):
        if not periodic and i in (0, n - 1):
            j = 0 if i == 0 else n - 2
            a[i, i] = h[j] / 3.0
            a[i, 1 if i == 0 else n - 2] = h[j] / 6.0
            r[i] = slope[0] if i == 0 else -slope[-1]
            if not flat:
                a[i] = 0.0
                a[i, i], r[i] = 1.0, 0.0
            continue
        left = (i - 1) % m if periodic else i - 1
        right = (i + 1) % m if periodic else i + 1
        hl = h[i - 1] if i else h[-1]
        a[i, left] += hl / 6.0
        a[i, i] += (hl + h[i]) / 3.0
        a[i, right] += h[i] / 6.0
        r[i] = slope[i] - slope[i - 1]
    out = np.linalg.solve(a, r)
    return np.vstack([out, out[:1]]) if periodic else out


def _eval(s: np.ndarray, p: np.ndarray, m: np.ndarray, x: float) -> np.ndarray:
    i = int(min(max(np.searchsorted(s, x, side="right") - 1, 0), len(s) - 2))
    h = s[i + 1] - s[i]
    a, b = (s[i + 1] - x) / h, (x - s[i]) / h
    return a * p[i] + b * p[i + 1] + ((a**3 - a) * m[i] + (b**3 - b) * m[i + 1]) * h * h / 6.0


class Path:
    """`points`: at least two poses, in the order visited; `duration` s for the whole run (or one lap). `ease`: a run starts and ends
    gently (a loop never stops, so it is not eased). `turn`: 360 where an axis turns without end. `path(t)`: the pose, holding the last one
    after an open path's end; `duration` is what it really takes (stretched when asked for less than the limits allow), `loop` whether it
    ends."""

    def __init__(
        self,
        points: ArrayLike,
        duration: float,
        v_max: ArrayLike,
        a_max: ArrayLike,
        *,
        loop: bool = False,
        ease: bool = True,
        turn: float = 360.0,
    ):
        p = np.array(points, float)
        if p.ndim != 2 or len(p) < 2:
            raise ValueError("a path needs at least two points")
        if not duration > 0:
            raise ValueError(f"a path's duration is above zero, not {duration!r}")
        self.loop, self.ease = loop, ease and not loop
        drift = np.zeros(p.shape[1])
        if loop:
            closed = p[0] + np.round((p[-1] - p[0]) / turn) * turn
            p, drift = np.vstack([p, closed]), closed - p[0]
        step = np.maximum(np.linalg.norm(np.diff(p, axis=0), axis=1), 1e-6)
        self.s = np.concatenate([[0.0], np.cumsum(step)])
        self._drift = drift / self.s[-1]  # what a lap adds to an axis that went round, per chord
        self.p = p - np.outer(self.s, self._drift)
        self.m = _second(self.s, self.p, loop, flat=True)
        self.duration = float(duration)
        v, a = self._peaks()
        self.duration *= max(1.0, float(np.max(v / np.array(v_max, float))), math.sqrt(float(np.max(a / np.array(a_max, float)))))

    def _where(self, t: float) -> float:
        u = t / self.duration
        u = u % 1.0 if self.loop else min(max(u, 0.0), 1.0)
        if self.ease:
            u = u * u * u * (10.0 - 15.0 * u + 6.0 * u * u)
        return u * self.s[-1]

    def __call__(self, t: float) -> np.ndarray:
        laps = math.floor(t / self.duration) if self.loop else 0
        x = self._where(t)
        return _eval(self.s, self.p, self.m, x) + self._drift * (x + laps * self.s[-1])

    def _peaks(self) -> tuple[np.ndarray, np.ndarray]:
        h = self.duration / SAMPLES
        x = np.array([self(k * h) for k in range(SAMPLES + 1)])
        v = np.diff(x, axis=0) / h
        return np.abs(v).max(axis=0), np.abs(np.diff(v, axis=0) / h).max(axis=0)


Curve = Callable[[float], np.ndarray]
