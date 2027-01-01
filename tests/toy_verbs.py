"""The verb table of a toy machine, two axes (0 turns, 1 tilts) unless `table` is asked for more: the rows of the tests of hwc.serve and hwc.client."""

from __future__ import annotations

from hwc.serve.verbs import CONTROL_ROWS, Axes, Verb, args
from hwc.serve.verbtable import VerbTable

NAMES = ("pan", "tilt")
LIMITS = {"pan": 170, "tilt": 45}  # degrees each way; any other axis: 170


def names(count: int) -> tuple[str, ...]:
    return NAMES if count == len(NAMES) else tuple(f"a{i}" for i in range(count))


def table(count: int) -> VerbTable:
    axes = names(count)
    moves = " ".join(f"{n}:num[-{LIMITS.get(n, 170)},{LIMITS.get(n, 170)}]@" for n in axes)
    said = " ".join(n.upper() for n in axes)
    return VerbTable(
    (
        *CONTROL_ROWS,
        Verb("power", "enable", drives=True, scope="motion", cli="power enable", summary="turn the motors on"),
        Verb("power", "release", drives=True, scope="bench", only_ends=("*",), power="on", cli="power release", summary="let the motors go"),
        Verb("power", "stop", lease="free", scope="motion", urgent=True, stop=True, stop_now=True, paused_ok=True, drives=True,
             widget="power.stop", cli="power stop", summary="brake"),
        Verb("power", "reboot", drives=True, args=args("axis:axis@"), echo=("axis",), cli="power reboot AXIS", scope="bench",
             summary="boot one axis's motor driver again"),
        Verb("move", drives=True, scope="motion", power="on", args=args(moves + " speed?:num[0,1]"), cli=f"move {said}",
             widget="move.go", summary=f"turn to {said} (degrees)"),
        Verb("pose", lease="free", observe=True, cli="pose", summary="where the axes are"),
    ),
    axes=Axes("axis", count),
    )


AXES = Axes("axis", len(NAMES))
TABLE = table(AXES.count)
