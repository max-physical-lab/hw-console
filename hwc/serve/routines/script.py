"""A script: a label, a trajectory about home (offsets, one per axis) and its duration. What a generator builds and a machine plays."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np
from numpy.typing import NDArray


@dataclass(frozen=True)
class Script:
    label: str
    trajectory: Callable[[float], np.ndarray]
    duration: float
    push: tuple[tuple, float, float] | None = None
    many: Callable[[NDArray[np.float64]], NDArray[np.float64]] | None = (
        None  # trajectory at an array of times (m,) -> (m, axes): the same values, one call
    )


def offsets(script: Script, times: NDArray[np.float64]) -> NDArray[np.float64]:
    """`script`'s offsets at `times` (m,) -> (m, axes): its `many` where it has one, else its trajectory sample by sample (the same values)."""
    if script.many is not None:
        return np.asarray(script.many(times), float).reshape(len(times), -1)
    return np.array([np.asarray(script.trajectory(float(t)), float) for t in times])


def stretched(script: Script, k: float, why: str = "the speed cap") -> Script:
    """`script` k times slower (k ≥ 1): the same path. A push keeps its wrench, its window (t0, t1 s into the script) scaled by k."""
    if k <= 1.0:
        return script
    push = (
        None
        if script.push is None
        else (script.push[0], script.push[1] * k, script.push[2] * k)
    )
    many = None if script.many is None else (lambda ts, m=script.many: m(ts / k))
    return Script(
        f"{script.label} (×{k:.2f} slower: {why})",
        lambda t: script.trajectory(t / k),
        script.duration * k,
        push,
        many,
    )
