"""One piece of work on a machine from its admission on, and whether it may still go on."""

from __future__ import annotations

import threading
from typing import Any, Protocol

from hwc.serve.refused import Refused

STOP_CAME = "a Stop came after it was asked for"


class Stops(Protocol):
    """The Stop count (hwc.serve.control.stops)."""

    epoch: int


class Work:
    """A command, a recalibration, an idle park. `epoch`: the Stop count it was admitted at (None: the one now); `page` and `hold`: whose it is, and
    the bench hold it was asked for under (None: the hub's own; none); `start`: a `mode idle` or a Release that comes after it ends it. Only `end`
    ends one, and `over` is the one answer to whether it may go on (`check`)."""

    def __init__(
        self, stops: Stops, epoch: int | None = None, page: int | None = None, hold: str | None = None, start: bool = True
    ) -> None:
        self.stops, self.epoch = stops, stops.epoch if epoch is None else epoch
        self.page, self.hold, self.start = page, hold, start
        self.watch: Any = None  # what it waits for, with `drop()` to cancel it
        self._ended: tuple[str, str | None] | None = None
        self._lock = threading.Lock()

    @property
    def over(self) -> tuple[str, str | None] | None:
        """Why it may not go on, and the refusal's code: a Stop since its admission, else what ended it first; None: it may."""
        return (STOP_CAME, None) if self.stops.epoch != self.epoch else self._ended

    def end(self, why: str, code: str | None = None) -> None:
        """`why` ends it, unless something has already. What it waits for is cancelled, and nothing it was for is installed."""
        with self._lock:
            self._ended = self._ended or (why, code)
        if (watch := self.watch) is not None:
            watch.drop()

    def check(self, what: str = "") -> None:
        """Refused once it is over. `what`: the prefix of the words."""
        if (over := self.over) is not None:
            raise Refused(f"{what}not run: {over[0]}", code=over[1])
