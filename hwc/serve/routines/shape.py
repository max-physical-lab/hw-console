"""What paths share: the smoothstep ease, a path's fade (it starts and ends at rest on home), the per-axis peak, and poses in order."""

from __future__ import annotations

import numpy as np

from .script import Script

MIN_MOVE = 0.5  # s: a move this short is a step to the drives


def smoothstep(u):
    """The cubic ease 3u² − 2u³ (scalar or array, u clipped to [0, 1]): zero slope at both ends."""
    u = np.clip(u, 0.0, 1.0)
    return u * u * (3 - 2 * u)


def peaks(v, n: int) -> np.ndarray:
    """`v` (one number or `n`) as `n` numbers, each finite and ≥ 0 (ValueError otherwise)."""
    a = np.broadcast_to(np.asarray(v, float), n).copy()
    if not np.all(np.isfinite(a)) or (a < 0).any():
        raise ValueError(f"amp {v!r}: one number or {n}, ≥ 0")
    return a


def fade(t: float, secs: float, ramp: float) -> float:
    """1 between the two smoothstep ramps of `ramp` s at the ends of a path of `secs` s (0 at both ends)."""
    return smoothstep(t / ramp) * smoothstep((secs - t) / ramp) if ramp > 0 else 1.0


def check_ramp(secs: float, ramp: float) -> None:
    if not secs > 0 or not 0 < ramp <= secs / 2:
        raise ValueError(
            f"secs {secs!r}, ramp {ramp!r}: want secs > 0, 0 < ramp ≤ secs/2 (it starts and ends at rest on home)"
        )


def waypoints(poses, moves, dwells) -> Script:
    """The script through `poses` ((n, axes) about home): to pose k a smoothstep move (3u²−2u³) of `moves[k]` s, then `dwells[k]` s held there
    (the last pose is held after the end too). It starts at home. ValueError: bad input."""
    P, mv, dw = (
        np.asarray(poses, float),
        np.asarray(moves, float),
        np.asarray(dwells, float),
    )
    if P.ndim != 2 or not len(P):
        raise ValueError(f"waypoints: poses: (n, axes) about home, not shape {P.shape}")
    if mv.shape != (len(P),) or dw.shape != (len(P),):
        raise ValueError(
            f"waypoints: a move and a dwell for each of the {len(P)} poses, not shapes {mv.shape} and {dw.shape}"
        )
    if not (np.isfinite(P).all() and np.isfinite(mv).all() and np.isfinite(dw).all()):
        raise ValueError("waypoints: poses, moves and dwells: finite numbers")
    if (mv < MIN_MOVE).any():
        raise ValueError(
            f"waypoints moves {mv.tolist()!r}: each at least {MIN_MOVE:g} s"
        )
    if (dw < 0).any():
        raise ValueError(f"waypoints dwells {dw.tolist()!r}: each at least 0 s")
    seg = mv + dw
    starts = np.concatenate(([0.0], np.cumsum(seg)))[
        :-1
    ]  # where each pose's move starts
    home = np.zeros(P.shape[1])

    def trajectory(t: float) -> np.ndarray:
        k = min(
            max(int(np.searchsorted(starts, t, side="right")) - 1, 0), len(P) - 1
        )  # the pose this time is for (the last is held after the end)
        prev = P[k - 1] if k else home
        return prev + (P[k] - prev) * smoothstep((t - starts[k]) / mv[k])

    return Script(
        f"Waypoints, {len(P)} poses, {float(seg.sum()):g} s",
        trajectory,
        float(seg.sum()),
    )
