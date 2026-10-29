"""Prop builders for scene files: each returns prop tuples (name, type, pos, size, euler deg, material, collides[, opts]) in metres.
Sizes are for a robot about 25 cm tall (the Microduck): a pylon is 12 cm, a bump 1 cm, a ramp 6 degrees."""

from __future__ import annotations

import math

Prop = tuple


def pylons(prefix: str, points: list[tuple[float, float]], material: str, height: float = 0.12, radius: float = 0.02) -> list[Prop]:
    """Upright cylinders at (x, y): slalom poles, markers. They collide."""
    return [(f"{prefix}{i}", "cylinder", (x, y, height / 2), (radius, height / 2), (0, 0, 0), material, True) for i, (x, y) in enumerate(points)]


def ramp(name: str, x: float, y: float, length: float, width: float, degrees: float, material: str) -> list[Prop]:
    """An incline rising along +x from the floor at its start: a box tilted about y whose low edge meets the floor."""
    half, a = length / 2, math.radians(degrees)
    thick = 0.004
    cx = x + half * math.cos(a)
    cz = half * math.sin(a) - thick * math.cos(a) / 2 + thick / 2
    return [(name, "box", (cx, y, cz), (half, width / 2, thick), (0, -degrees, 0), material, True)]


def bumps(prefix: str, x0: float, y: float, count: int, spacing: float, width: float, height: float, material: str) -> list[Prop]:
    """A row of speed bumps across +y (cylinders lying on the floor, half sunk: `height` above it)."""
    r = height * 1.5
    return [(f"{prefix}{i}", "cylinder", (x0 + i * spacing, y, height - r), (r, width / 2), (90, 0, 0), material, True) for i in range(count)]


def wall(name: str, x: float, y: float, length: float, height: float, yaw: float, material: str) -> list[Prop]:
    """A low wall (a bench, a fence), `yaw` degrees about z."""
    return [(name, "box", (x, y, height / 2), (length / 2, 0.01, height / 2), (0, 0, yaw), material, True)]
