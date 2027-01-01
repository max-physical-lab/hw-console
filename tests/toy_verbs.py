"""The verb table of a two-axis toy machine (axis 0 turns, axis 1 tilts): the rows of the tests of hwc.serve and hwc.client."""

from __future__ import annotations

from hwc.serve.verbs import CONTROL_ROWS, Axes, Verb, args
from hwc.serve.verbtable import VerbTable

AXES = Axes("axis", 2)
TABLE = VerbTable(
    (
        *CONTROL_ROWS,
        Verb("power", "enable", drives=True, scope="motion", cli="power enable", summary="turn the motors on"),
        Verb("power", "release", drives=True, scope="bench", only_ends=("*",), power="on", cli="power release", summary="let the motors go"),
        Verb("power", "stop", lease="free", scope="motion", urgent=True, stop=True, stop_now=True, paused_ok=True, drives=True,
             widget="power.stop", cli="power stop", summary="brake"),
        Verb("power", "reboot", drives=True, args=args("axis:axis@"), echo=("axis",), cli="power reboot AXIS", scope="bench",
             summary="boot one axis's motor driver again"),
        Verb("move", drives=True, scope="motion", power="on", args=args("pan:num[-170,170]@ tilt:num[-45,45]@ speed?:num[0,1]"), cli="move PAN TILT",
             widget="move.go", summary="turn to PAN TILT (degrees)"),
        Verb("pose", lease="free", observe=True, cli="pose", summary="where the axes are"),
    ),
    axes=AXES,
)
