"""The per-tick record of a run: what the realtime runner's tap takes (`record_tick`, hwc/serve/machine/runner.py set_recording), the columns
it is kept in, the tape line each tick is written as and the columns read back from those lines. One owner of the tick line's keys."""

from __future__ import annotations

from array import array

import numpy as np

from hwc.tape.columns import Floats
from hwc.tape.jsonsafe import json_safe

WIDE = ("sent", "setpoint", "stamp", "read_q")  # the per-drive fields of a tick line
_NAN = float("nan")


class TickLog:
    """The ticks of a run on `n` drives, as columns: host time, the clock fit's theta, the angles sent, the setpoint, each drive's read time
    and angle, and the age of the command the machine was following (ms; NaN: no pose stream followed)."""

    def __init__(self, n: int) -> None:
        self.n = n
        self.t, self.theta, self.aim_age = Floats(), Floats(), Floats()
        self.wide = {k: Floats() for k in WIDE}

    def __len__(self) -> int:
        return len(self.t.a)

    def record_tick(self, t: float, theta: float, q, setpoint, stamp, read_q, aim_age_ms: float) -> None:
        self.t.add(t)
        self.theta.add(theta)
        self.aim_age.add(aim_age_ms)
        for k, v in zip(WIDE, (q, setpoint, stamp, read_q), strict=True):
            self.wide[k].add(v)

    def spaced(self) -> bool:
        """Two ticks at distinct host times: the least a run's sample period is taken from."""
        return bool(np.any(np.diff(self.t.arr()) > 0))

    def arrays(self) -> dict[str, np.ndarray | None]:
        """Copies: t, theta (n,), sent/setpoint/stamp/read_q (n, drives), aim_age_ms (n,)."""
        return {"t": self.t.arr(), "theta": self.theta.arr(), "aim_age_ms": self.aim_age.arr(),
                **{k: v.arr(self.n) for k, v in self.wide.items()}}


def row(a) -> list:
    """A row of numbers for JSON: a non-finite one is null (the tape keeps what the run had; the reader turns None back into NaN).
    Through `tolist` then json_safe: 0.36 times the time of a per-element float check (20000 rows of 6, with NaNs)."""
    return json_safe(np.asarray(a, float).ravel().tolist())


def tick_line(t, theta, sent, setpoint, stamp, read_q, aim_age_ms=None) -> dict:
    """One tick's tape line; `aim_age_ms` None: the run kept none."""
    age = {} if aim_age_ms is None else {"aim_age_ms": json_safe(aim_age_ms)}
    return {"kind": "tick", "t": json_safe(t), "sent": row(sent), "setpoint": row(setpoint), "stamp": row(stamp),
            "theta": json_safe(theta), "read_q": row(read_q), **age}


def _num(c) -> float:
    return _NAN if c is None else c


class TickColumns:
    """A tape's tick lines as flat float columns, filled as the lines come (`add` is a tape reader's `on_tick`): 8 bytes a number in an
    `array`, where a dict per tick held ~1.5 KB; a null (a NaN the tape kept as null) is NaN."""

    def __init__(self, n: int) -> None:
        self.n = n
        self.t, self.theta = array("d"), array("d")
        self.vec = {k: array("d") for k in WIDE}
        self.age, self.aged = array("d"), False  # (`aged`: a tick line had the field)

    def add(self, x: dict) -> None:
        self.t.append(_num(x["t"]))
        self.theta.append(_num(x["theta"]))
        self.aged = self.aged or "aim_age_ms" in x
        self.age.append(_num(x.get("aim_age_ms")))
        for k, a in self.vec.items():
            a.extend(_num(c) for c in x[k])

    def col(self, key: str) -> np.ndarray:
        return np.array(getattr(self, key), float)

    def wide(self, key: str) -> np.ndarray:
        return np.array(self.vec[key], float).reshape(-1, self.n)

    def aim_age_ms(self) -> np.ndarray | None:
        """None: a tape from before the field."""
        return np.array(self.age, float) if self.aged else None
