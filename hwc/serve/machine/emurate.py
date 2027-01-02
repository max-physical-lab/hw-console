"""A companion of an emulated machine's live session: the one that runs its link time below the rate asked for (`clock.k`), for two reasons.
`clock.k` stays what was asked. A real machine's time is the world's: never touched; a paused clock (sim.pause) is the user's.

Nobody uses it: no lease holder, nothing started, the machine at rest, and it still steps the whole machine in real time, a core for a SIM
hub nobody has touched. After IDLE_S s of that the scale drops to IDLE_K, and is `k` again as soon as anything is not idle.

The emulator cannot keep up: asked to run faster than it can, its world lags, link time is held at it and then moves only in the emulator's
steps: every sensor sample is stamped early and ticks wake late. So a scale the link is held at drops to HEADROOM of what the emulator says
it can run (`clock.capacity`), and comes back toward `k` as that rises. The world runs no slower for it: the emulator's speed set it
already."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from typing import Any, Protocol

from hwc.ops import jsonlog

IDLE_S = 60.0  # s of the idle state before the clock slows
IDLE_K = 0.05  # link s per wall s while idle (a twentieth of the work; nothing moves); also the floor under a slow emulator's rate
POLL = 0.1  # s between looks: a claim on a slowed clock is answered within it (wall)
WINDOW = 5  # looks a judgement of the hold is made over (0.5 s)
HELD_SHARE = 0.5  # of a window's looks found held: the emulator is behind for good (a hiccup is one or none of them; only an emulator that stays AHEAD behind is found held look after look)
HEADROOM = 0.9  # of the emulator's capacity the link runs at (at 0.25 asked of 0.26 it was never held, 12-13)
STEP = 0.1  # the share a raise must gain to be made (the capacity reads a little differently every half second)
_LOG = logging.getLogger("hwc.serve.machine.emurate")


class Clock(Protocol):
    """The emulated machine's link time: `k` asked for, `scale` running now (0: paused)."""

    k: float
    scale: float

    def govern(self, scale: float) -> None: ...
    def held(self) -> bool: ...
    def capacity(self) -> float | None: ...


class RateGovernor:
    def __init__(
        self,
        live: Any,
        *,
        clock: Callable[[], Clock | None],
        resting: Callable[[], bool],
        idle_s: float = IDLE_S,
        k: float = IDLE_K,
    ):
        """`clock`: the emulated machine's, None for a real one; `resting`: the machine goes nowhere by itself."""
        self.live, self.idle_s, self.k = live, idle_s, k
        self.clock, self.resting = clock, resting
        self.slowed = False  # the clock runs at IDLE_K by this thread's hand (and so it is the one to restore it)
        self._since: float | None = None  # monotonic s the idle state began
        self._held: list[bool] = []  # the window being looked over
        self._halt = threading.Event()
        self._thread = threading.Thread(target=self._run, name="emu-rate", daemon=True)

    @property
    def slowed(self) -> bool:
        return self._slowed

    @slowed.setter
    def slowed(self, on: bool) -> None:
        self._slowed = self.live.idle_slowed = on  # (the lab's overview tells this rest from falling behind)

    def idle(self) -> bool:
        return self.live.lease.holder is None and self.live.started_by is None and self.resting()

    def start(self) -> None:
        self._thread.start()

    def is_alive(self) -> bool:
        return self._thread.is_alive()

    def join(self, timeout: float | None = None) -> None:
        self._thread.join(timeout)

    def stop(self) -> None:
        self._halt.set()
        if self._thread.is_alive() and self._thread is not threading.current_thread():
            self._thread.join(2.0)
        self._restore("the hub stops")

    def _restore(self, why: str) -> None:
        if self.slowed:
            self.slowed = False
            clock = self.clock()
            if clock is not None and clock.scale > 0:  # (a pause the user set while it was slowed stays)
                clock.govern(clock.k)
            jsonlog.event(
                _LOG, logging.INFO, "emu_idle_end", f"emulated machine: link time back at the user's rate ({why})"
            )

    def look(self, now: float) -> None:
        """One look at the machine at monotonic time `now`."""
        clock = self.clock()
        if clock is None:
            return
        if clock.scale <= 0:  # (sim.pause is the user's; its resume brings `k` back)
            self.slowed, self._since = False, None
            self._held.clear()
        elif self.slowed:
            if clock.scale != self.k:  # (the user set a rate meanwhile: theirs)
                self.slowed, self._since = False, None
            elif not self.idle():
                self._since = None
                self._restore("it is used")
        else:
            if not self.idle():
                self._since = None
            elif self._since is None:
                self._since = now
            if self._since is not None and now - self._since >= self.idle_s:
                clock.govern(self.k)
                self.slowed = True
                self._held.clear()
                jsonlog.event(
                    _LOG,
                    logging.INFO,
                    "emu_idle_begin",
                    f"emulated machine: idle for {self.idle_s:g} s, link time slowed to {self.k:g} of the wall's",
                )
            else:
                self._follow(clock)

    def _follow(self, clock) -> None:
        """The scale after a window of looks: down to what the emulator can run if the link was held, back up toward `k` as that rises."""
        self._held.append(clock.held())
        if len(self._held) < WINDOW:
            return
        held = sum(self._held) >= HELD_SHARE * len(self._held)
        self._held.clear()
        capacity = clock.capacity()
        if capacity is None:
            return
        scale, fits = clock.scale, max(HEADROOM * capacity, self.k)
        if held:
            to = min(
                clock.k, fits, max(HEADROOM * scale, self.k)
            )  # (held at `scale`: it cannot run that, whatever it says)
            if to >= scale:
                return
        else:
            to = min(clock.k, fits)
            if to <= scale or (to < clock.k and to < scale * (1 + STEP)):
                return
        clock.govern(to)
        jsonlog.event(
            _LOG,
            logging.INFO,
            "emu_rate",
            f"emulated machine: link time at {to:.3g} of the wall's (asked {clock.k:g}, the emulator runs {capacity:.3g})",
        )

    def _run(self) -> None:
        while not self._halt.wait(POLL):
            try:
                self.look(time.monotonic())
            except Exception as e:
                jsonlog.event(
                    _LOG,
                    logging.WARNING,
                    "emu_rate_look_failed",
                    f"emulated machine rate look failed: {type(e).__name__}: {e}",
                )
