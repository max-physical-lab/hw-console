"""The verb table of a two-axis toy machine (axis 0 turns, axis 1 tilts): the rows of the tests of hwc.serve and hwc.client."""

from __future__ import annotations

from hwc.serve.verbs import Axes, Verb, args
from hwc.serve.verbtable import VerbTable

AXES = Axes("axis", 2)
TABLE = VerbTable(
    (
        Verb("power", "enable", drives=True, cli="power enable", summary="turn the motors on"),
        Verb("power", "release", drives=True, only_ends=("*",), power="on", cli="power release", summary="let the motors go"),
        Verb("power", "stop", lease="free", urgent=True, stop=True, stop_now=True, paused_ok=True, drives=True,
             widget="power.stop", cli="power stop", summary="brake"),
        Verb("power", "reboot", drives=True, args=args("axis:axis@"), echo=("axis",), cli="power reboot AXIS", scope="bench",
             summary="boot one axis's motor driver again"),
        Verb("move", drives=True, power="on", args=args("pan:num[-170,170]@ tilt:num[-45,45]@ speed?:num[0,1]"), cli="move PAN TILT",
             widget="move.go", summary="turn to PAN TILT (degrees)"),
        Verb("pose", lease="free", observe=True, cli="pose", summary="where the axes are"),
        Verb("claim", lease="free", args=args("who?:str"), cli_why="the client claims by itself"),
        Verb("claim", "take", lease="free", gui_only=("*",), cli_why="a person's takeover from the page"),
        Verb("hold", "hold", lease="free", args=args("why:str who?:str ttl_s?:num scope?:str"), cli_why="the keeper"),
        Verb("hold", "renew", lease="free", cli_why="the keeper"),
        Verb("hold", "release", lease="free", cli_why="the keeper"),
    ),
    axes=AXES,
)
