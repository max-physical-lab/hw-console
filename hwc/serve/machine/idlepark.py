"""The end of work on a served machine: it holds where it is, and when nothing has used it for a while it parks (the machine's own way to its rest
pose, then the drives released). A run's end, a page's leaving and a bench hold let go all end in the hold; none of them releases. This is the one
owner of that end; a measurement or a current change that needs the drives off releases for itself.

The wait is PARK_AFTER s, or what `park --after S` said, for as long as the machine stays with who had it then (hwc.serve.control turn: nobody new
takes it, no Stop comes) and until it is parked or its drives are off. It is counted while the drives are on, the host holds with nothing under way
and nobody has the machine (no hold on the bench, none whose end is still to be judged, no live lease: hwc.serve.control holder, watch_hold); any
motion or holder starts it anew, and the idle park's own move stops where it is when someone takes the machine (`park --after` takes no lease: the
verb table's `unled`).

A hold a client's keeper lets go (on every way out it can run, an end, an error, a TERM) is wound down at once: it says `park --after 0` and this one
owner applies its checks, so an answer that is no is `park.why_not` (the keeper prints it). A hold that merely ran out (kill -9, a crash, the TTL) is
not an end of work but a fault: see the pin below.

The hold is pinned (not parked by itself; frame `park.why_not`) after a Stop that left the drives on, after a bench hold ran out with its holder gone
(a fault; until the next bench hold is taken), once a park was refused for what does not pass by itself (what does: `passes`; then the wait is
counted anew), and after a move that did not end done (the machine pins it): until a motion, `power enable` or the drives off. The pin is a file, so
a hub restart keeps it; `park --after` does not lift it. Nothing parks with the pose unknown or a guard tripped. A fault holds power: the machine is
not `on` then, nothing is counted, and `park.why_not` says the fault (a Stop with the drives on likewise: `power enable` takes it again)."""

from __future__ import annotations

import json
import threading
import time
from functools import partial
from pathlib import Path
from typing import Any

from hwc.ops import durable
from hwc.serve.control import bench as benchctl
from hwc.serve.control import lease as leases
from hwc.serve.control.work import Work
from hwc.serve.machine.modes import Hold

# s. How long a hold waits is a choice about use, not a thermal limit: a plain hold draws little. `park --after` says another wait.
PARK_AFTER = 600.0
STOPPED = "held after a Stop: `park` parks it, `power enable` takes it again"
ENDING = "a hold on the bench has just ended"


class IdlePark:
    """A machine subclasses it and says what is use of it, how it parks and which refusals pass."""

    def __init__(self, live: Any, path: str | Path):
        self.live = live
        self.since: float | None = None  # when the wait under way began (monotonic); None: in use, or off
        self._said: tuple[float, tuple] | None = None  # `park --after`: the wait, and whose turn it was said in
        self.pinned: str | None = None  # why this hold is not to be parked by itself
        self.moved: dict | None = None  # how the last planned move ended: the frames' `moved`
        self.waits_for: str | None = None  # who has the machine, as of the last pass
        self.unfit: str | None = None  # why the drives are not to be wound down: a fault, or a Stop that left them on (as of the last pass)
        self._stops = 0  # the Stop count already answered for: a later one pins the hold
        self._busy = False
        self._path = Path(path)
        self.worker: threading.Thread | None = None
        self._load()
        self._written = self.pinned

    # ---- what a machine says ----
    def in_use(self, host: Any) -> bool:
        """Something besides a mode that is not a hold is under way on the machine."""
        return False

    def parking(self, host: Any) -> bool:
        """What runs is the idle park's own move."""
        raise NotImplementedError

    def start_park(self, page: Any, msg: dict) -> None:
        """Park now, as the `park` verb does; refused: an error that says why."""
        raise NotImplementedError

    def passes(self, e: Exception) -> bool:
        """Whether what refused a park passes by itself: asked again after a new wait."""
        return False

    # ---- the record ----
    def _load(self) -> None:
        try:
            doc = json.loads(self._path.read_text())
            self.pinned = doc["pinned"]
        except FileNotFoundError:
            return
        except (OSError, ValueError, TypeError, KeyError) as e:  # (unknown is not free: held until a motion or `power enable` says otherwise)
            self.pinned = f"the park record cannot be read ({type(e).__name__}): `park` parks it"

    def save(self) -> None:
        """The record written when it changed. Never under the runner's lock: the tick waits on that."""
        now = self.pinned
        if now == self._written:
            return
        self._written = now  # (a write that fails is told once, not on every pass; raised, it would have the watchdog hold each time)
        try:
            durable.replace_file(self._path, json.dumps({"pinned": now}).encode())
        except OSError as e:
            self.live.snapshot()[0].log.add("park_record_unwritten", why=str(e))

    # ---- the wait and the pin ----
    def say(self, after: float) -> None:
        """`park --after S`: S s from now, or from the end of what runs. It says the wait only: a pinned hold stays pinned."""
        self._said = after, leases.turn(self.live)
        if self.since is not None:
            self.since = time.monotonic()

    @property
    def after(self) -> float | None:
        """What `park --after` said, while the machine is still with who had it then."""
        return self._said[0] if self._said is not None and self._said[1] == leases.turn(self.live) else None

    def pin(self, why: str) -> None:
        self.pinned = why
        self.save()

    def lift(self, why: str) -> None:
        """The pin `why` is no longer what holds the machine (a new bench hold after one that ran out: its holder ends the work); any other stays."""
        if self.pinned == why:
            self.pinned = None
            self.save()

    def taken(self, epoch: int) -> None:
        """`power enable`, admitted at Stop count `epoch`: the machine is taken again by hand, and nothing before it pins the hold. Said by the verb:
        the watchdog's passes are 50 ms apart and a `power stop`, `power enable` pair can fall between two."""
        self._stops, self.pinned = epoch, None
        self.save()

    def _wait(self) -> float:
        return PARK_AFTER if (after := self.after) is None else after

    def _why_not(self, s: Any) -> str | None:
        if self.pinned:
            return self.pinned
        if s.host.lost:
            return f"the pose is unknown: {s.host.lost}"
        if s.runner.tripped:
            return f"a guard tripped: {s.runner.tripped}"
        return None

    @staticmethod
    def _unfit(power: str, fault: str | None) -> str | None:
        """Why drives that are not simply `on` are held, not wound down: a fault holds power at the measured pose until it is fixed, and a Stop
        leaves them on where it braked. Drives that are off (parked, released) or not yet read have nothing to say."""
        if fault or power == "fault":
            return f"the machine is faulted ({fault or 'no reason given'}): it holds power where it stands until the fault is fixed"
        if power == "stopped":
            return "stopped with the drives on: they hold where the Stop braked; `power enable` takes the machine again"
        return None

    def view(self, s: Any) -> dict | None:
        """The frame's `park`: {in_s, after_s} of a hold that is waiting, {waits_for, after_s} of one somebody has, {why_not} of one that is not to be
        parked (a fault or a Stop with the drives on too: they hold power), {after_s} said for the next; None: nothing."""
        if self.unfit:
            return {"why_not": self.unfit}
        if self.since is None and self.waits_for is None:
            return None if (after := self.after) is None else {"after_s": after}
        if why := self._why_not(s):
            return {"why_not": why}
        if self.since is None:
            return {"waits_for": self.waits_for, "after_s": self._wait()}
        return {"in_s": round(max(0.0, self._wait() - (time.monotonic() - self.since))), "after_s": self._wait()}

    def watch(self) -> None:
        """One pass of the watchdog: count the wait, and park when it is over."""
        try:
            self._pass()
        finally:
            self.save()

    def _pass(self) -> None:
        live = self.live
        s, sp = live.snapshot()
        with s.runner.lock:
            power, fault = s.host.power, s.machine.status().fault
            if power != "on" or fault:  # nothing is counted; only drives that are off have nothing left to pin ("unknown": before the first STATUS)
                self.since = self._said = self.waits_for = None
                self.unfit = self._unfit(power, fault)
                self._busy = False
                if power == "off" and not fault:
                    self._stops, self.pinned = live.stops.epoch, None
                return
            self.unfit = None
            working = not isinstance(s.host.mode, Hold) or self.in_use(s.host)
            act = self._working(s.host) if working else self._due(s)
            ends = act and working
            why = f"the idle park gives way: {self.waits_for}"
            # (ended under the lock it was judged under: a move let in after it would be accepted, then cut)
            end = live.hold_locked(why, False, session=s, spec=sp) if ends else None
            # (admitted where `_due` decided: a Stop since voids the park, even one before its thread runs)
            work = leases.begin(live, Work(live.stops, self._stops)) if act and not working else None
        if ends:
            live.hold_after(end, why, session=s)
        if work is None:
            return
        self.worker = threading.Thread(target=live.end.guarded(partial(self._park, work), "idle-park"), name="idle-park", daemon=True)
        self.worker.start()  # (its own thread: planning the move takes seconds at worst, and the watchdog's passes must go on)

    def _working(self, host: Any) -> bool:
        """Something runs: the count is over, the pin with it. -> whether it is the idle park's own move and somebody has taken the machine."""
        live = self.live
        self.since = None
        if not self._busy:  # (once, as the work begins: a Stop that ends it must not be taken for one before it)
            self._busy, self._stops = True, live.stops.epoch
        self.pinned = self.waits_for = None
        if not (live.started_by is None and self.parking(host)):
            return False
        self.waits_for = benchctl.holder(live)
        return self.waits_for is not None

    def _due(self, s: Any) -> bool:
        """The hold has waited its time with nobody having it and nothing against parking."""
        self._busy = False
        if self._stops != self.live.stops.epoch:  # (nothing moves on its own after a Stop)
            self._stops = self.live.stops.epoch
            self.pinned = STOPPED
        # (watch_hold, later in this pass or in the next, says whether that end is a fault, and cancels the start it finds under way)
        self.waits_for = benchctl.holder(self.live) or (ENDING if self.live.lease.seen.id is not None else None)
        if self.waits_for is not None:
            self.since = None
            return False
        now = time.monotonic()
        if self.since is None:
            self.since = now
        if self._why_not(s) or now - self.since < self._wait() or (self.worker is not None and self.worker.is_alive()):
            return False
        s.log.add("idle_park", after_s=self._wait())
        self.since = self._said = None
        return True

    def _park(self, work: Work) -> None:
        try:
            with self.live.under(work):
                self.start_park(None, {})
        except Exception as e:  # refused (the machine's checks, no way there, a Stop meanwhile): it stays held, and says why
            if self.live.stops.epoch != work.epoch:  # (`_working` may have taken this Stop for one before its work)
                self.pin(STOPPED)
            elif benchctl.holder(self.live) is not None:  # (somebody took it meanwhile: it waits for them, unpinned)
                return
            elif not self.passes(e):
                self.pin(f"park refused: {e}")
            self.live.snapshot()[0].log.add("park_refused", why=str(e))


def park(live: Any, page: Any, msg: dict) -> None:
    """The verb: {type: park} parks now; {after: S} only says how long this hold, or the next, waits (nothing moves), and is answered with the
    frame's `park` as it is then: that the wait was taken, or why this hold is not parked."""
    if (after := msg.get("after")) is None:
        live.idle.start_park(page, msg)
    elif "speed" in msg or "dry" in msg:
        raise ValueError("park: `after` only sets the wait; it takes no speed and no dry")
    else:
        live.idle.say(float(after))
        live._out({"type": "park", "to": page, "id": msg.get("id"), "ok": True, "data": live.idle.view(live.snapshot()[0])})
