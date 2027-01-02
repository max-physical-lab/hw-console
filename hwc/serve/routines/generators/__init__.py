"""The generators: each turns a few parameters into a Script about home, which compile.py samples into a Routine.

A generator has
  NAME      the name a page and a recipe use
  VERSION   an integer; raise it when the same parameters would make a different path
  DOC       one line of what it is
  SCHEMA    the parameters (schema.py Param): kinds num, int, enum, vec and table, with units and limits
  build(p)  the Script of the validated parameters `p` (a ValueError for a combination the schema alone cannot judge); it starts at rest at
            home (the first row of a routine is zero)
  segments(p)  optional: (start, end) s of each part of the path its parameters name (a pose's move and dwell)
  f_max(p)  the fastest frequency in Hz the path contains (the spacing of its rows follows from it), or None for a path of moves

`standard(axes)` makes the ones every machine has; a machine adds its own beside them. Nothing else changes for a new one: the verbs, the page's form
(built from SCHEMA), the catalogue and the stored format do not know generators by name."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import groupby
from types import SimpleNamespace
from typing import Any, Mapping

from .. import schema


@dataclass(frozen=True)
class Axis:
    """One axis of a machine's target: its name and unit, `reach` (a pose of it is within ±reach), and the peak a generator starts with and allows."""

    name: str
    unit: str
    reach: float
    amp: float = 5.0
    amp_max: float = 100.0


def units(axes: tuple[Axis, ...]) -> str:
    return ", ".join(dict.fromkeys(a.unit for a in axes))


def said(axes: tuple[Axis, ...]) -> str:
    """`x y z mm, roll pitch yaw deg`: the axes in order, grouped by unit."""
    return ", ".join(
        f"{' '.join(a.name for a in run)} {unit}"
        for unit, run in groupby(axes, lambda a: a.unit)
    )


def standard(axes: tuple[Axis, ...], sweep_axis: str | None = None) -> dict[str, Any]:
    """The generators every machine has, about its `axes`: sweep (first on `sweep_axis`), waypoints, brown, wave."""
    from . import brown, sweep, waypoints, wave  # lazy: scipy

    made = (
        sweep.make(axes, sweep_axis),
        waypoints.make(axes),
        brown.make(axes),
        wave.make(axes),
    )
    return {g.NAME: g for g in made}


def generator(
    name: str, version: int, doc: str, params, build, f_max, **more
) -> SimpleNamespace:
    return SimpleNamespace(
        NAME=name,
        VERSION=version,
        DOC=doc,
        SCHEMA=params,
        build=build,
        f_max=f_max,
        **more,
    )


def catalogue(generators: Mapping[str, Any]) -> list[dict]:
    """The generators as plain JSON (name, version, doc, parameters with their kinds and limits): what the hello message carries."""
    return [
        {
            "name": g.NAME,
            "version": g.VERSION,
            "doc": g.DOC,
            "params": schema.describe(g.SCHEMA),
        }
        for g in generators.values()
    ]
