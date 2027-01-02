"""The runner's tap of one recording: switched on and off in one call each, with the loop's own numbers over the span it covers."""

from __future__ import annotations

import contextlib
import os
from typing import Any

from hwc.serve.machine.runner import Counters, Runner


class RunnerTap:
    """`on` hands the runner the recording's sinks (Runner.set_recording: `sent` takes (t, angles) a tick, `ticks` takes record_tick); `release`
    takes them off; `loop` is the ticks, overruns and lateness between the two switches, and the computer's load as it ended."""

    def __init__(self) -> None:
        self.runner: Runner | None = None
        self._mark: Counters | None = None
        self._end: Counters | None = None  # the counters as the tap left this recording, when another took it over

    def on(self, runner: Runner, sent: Any, ticks: Any) -> None:
        # (the counters at the tap's switch, not a mark taken apart from it: the daemon's tape comes on a thread of its own)
        self.runner, self._mark = runner, runner.set_recording(sent, ticks, self._over)

    def _over(self, at: Counters) -> None:
        self._end = at

    def lock(self) -> contextlib.AbstractContextManager:
        """The runner's lock, which every switch of the tap holds (no runner: nothing to hold)."""
        return contextlib.nullcontext() if self.runner is None else self.runner.lock

    def release(self) -> None:
        """Off the runner, where no other recording has taken the tap since."""
        if self.runner is not None and self._end is None:
            self.runner.set_recording(None, None)

    def loop(self) -> dict | None:
        """The loop over this recording; None: it was never on."""
        if self.runner is None or self._mark is None:
            return None
        return {**self.runner.since(self._mark, self._end), "load1": round(os.getloadavg()[0], 2)}

    def drop(self) -> None:
        """Undo `on`: nothing is recorded."""
        if self.runner is not None:
            self.runner.set_recording(None, None)
            self.runner, self._mark = None, None
