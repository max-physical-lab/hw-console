"""A whole tape read back: its header, ticks, events, end and stat lines."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field


@dataclass
class TapeFile:
    path: str
    header: dict = field(default_factory=dict)
    ticks: list[dict] = field(default_factory=list)
    end: dict | None = None
    stat: dict | None = None  # the stat line, if the run has one
    events: list[dict] = field(default_factory=list)  # `event` lines
    schema: str = ""  # what the file says it is (the machine's legacy name when it says nothing)


def header_of(lines: Iterable[dict]) -> dict:
    """The tape's header line alone (the first line that is one; {} if there is none)."""
    for d in lines:
        if d.get("kind") == "header":
            return d
    return {}


def _finite_time(path: str, i: int, tick: dict) -> None:
    """A tick's time is a finite number, or the file is refused: a clock fault writes it as null (NaN once read), and a reader that takes it
    as an abscissa places the tick nowhere and misclassifies the run with no error. Refused here, in the one reader of tick lines."""
    if "t" not in tick:  # no `t` at all (a wall-clock tick): this check is for a time that is present
        return
    t = tick["t"]
    if isinstance(t, bool) or not isinstance(t, int | float) or not math.isfinite(t):
        raise ValueError(
            f"{path}: tick {i} has no finite time (t={t!r}): the tick clock gave no reading while it was recorded, so the file cannot be "
            "analysed; re-record the run with a readable clock"
        )


def read(
    path: str,
    lines: Iterable[dict],
    *,
    schema: str,
    legacy: str = "",
    frames: bool = True,
    on_tick: Callable[[dict], None] | None = None,
    on_sent: Callable[[dict], None] | None = None,
) -> TapeFile:
    """`lines` of the file at `path` as a TapeFile. `schema`: the format this reader takes; `legacy`: what a header that names none is.
    `on_tick`, when given, takes each tick line as it is read and the tick is not kept in `ticks` (a reader that builds its own arrays holds no
    dict per tick). `frames=False` keeps no frame event. `on_sent` takes each `sent` event the same way. A tick whose time is not a finite
    number raises ValueError, and so does a schema this version does not know."""
    rec = TapeFile(path, schema=legacy or schema)
    n_ticks = 0
    for d in lines:
        kind = d.get("kind")
        if kind == "tick":
            _finite_time(path, n_ticks, d)
            n_ticks += 1
            if on_tick is None:
                rec.ticks.append(d)
            else:
                on_tick(d)
        elif kind == "header":
            rec.header = d
            rec.schema = d.get("schema", legacy or schema)
            if rec.schema not in (schema, legacy):
                raise ValueError(f"{path}: schema {rec.schema!r}: this version reads {schema!r}")
        elif kind == "end":
            rec.end = d
        elif kind == "stat":
            rec.stat = {k: v for k, v in d.items() if k != "kind"}
        elif kind == "event":
            what = d.get("type")
            if what == "sent" and on_sent is not None:
                on_sent(d)
            elif frames or what != "frame":
                rec.events.append(d)
    return rec
