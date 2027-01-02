"""Poses in order: from home, a smoothstep move to each pose and a dwell on it (shape.waypoints). The path ends held on the last pose (a routine need
not return home)."""

from __future__ import annotations

from itertools import accumulate, pairwise

from ..schema import Param
from ..script import Script
from ..shape import MIN_MOVE, waypoints
from . import Axis, generator

NAME, VERSION = "waypoints", 1
DOC = "Poses in order from home: a smooth move to each, then a dwell"


def segments(p: dict) -> list[tuple[float, float]]:
    """(start, end) s of each pose's move and dwell, in the script's own time."""
    ends = list(accumulate(r["move"] + r["dwell"] for r in p["points"]))
    return list(pairwise([0.0, *ends]))


def f_max(p: dict) -> None:
    return None


def make(axes: tuple[Axis, ...]):
    pose = tuple(
        Param(a.name, "num", 0.0, a.unit, -a.reach, a.reach, f"{a.name} of the pose")
        for a in axes
    )
    columns = (
        *pose,
        Param(
            "move",
            "num",
            1.0,
            "s",
            MIN_MOVE,
            600.0,
            "time to reach this pose from the one before (home for the first)",
        ),
        Param("dwell", "num", 0.5, "s", 0.0, 600.0, "time held on this pose"),
    )
    shown = axes[
        min(2, len(axes) - 1)
    ]  # (the default two poses: out along one axis and back)
    points = [
        {shown.name: shown.amp, "move": 1.0, "dwell": 0.5},
        {shown.name: 0.0, "move": 1.0, "dwell": 0.5},
    ]
    params = (
        Param("points", "table", points, doc="the poses, in order", columns=columns),
    )

    def build(p: dict) -> Script:
        pts = p["points"]
        return waypoints(
            [[r[a.name] for a in axes] for r in pts],
            [r["move"] for r in pts],
            [r["dwell"] for r in pts],
        )

    return generator(NAME, VERSION, DOC, params, build, f_max, segments=segments)
