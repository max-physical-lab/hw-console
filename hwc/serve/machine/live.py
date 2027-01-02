"""A machine's live session over hwc.serve.control, as `hwc.serve.app` runs it: the `Session` of the app and the `Machine` of the control layer.

A machine subclasses `Live` and says what its commands do, what it sends and how it holds. Here: the threads (frames, commands, watchdog, each
under the guard), the order a command is admitted and queued in, the Stops beside the queue, and the Work of whatever runs.

The order of `command` and `run_queued` is safety: admit, then the Stop admission, then the stamp, then the queue, then the Stop's own call;
and a power action that was on its way when a Stop came is followed by that Stop again."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from hwc.ops import jsonlog
from hwc.serve.control import admission, bench, machine, reads
from hwc.serve.control import lease as leases
from hwc.serve.control.stops import StopAdmission
from hwc.serve.control.work import Work
from hwc.serve.inbox import Inbox, Waiting
from hwc.serve.machine.end import SessionEnd
from hwc.serve.policy import Policy
from hwc.serve.refused import Refused
from hwc.serve.verbtable import VerbTable

FRAME_FAILS = 12  # frames that fail in a row before the session is given up (fatal)
WATCH_HZ = 20  # the watchdog looks this many times a second
JOIN_S = 3.0  # s a loop thread is waited for at stop


class _Given(threading.local):
    """The work a thread was given (`under`): None on a thread that has none (every thread starts there)."""

    work: Work | None = None


class Live:
    name = "machine"  # of the session's threads
    logger = logging.getLogger("hwc.serve.machine")
    plain_refusals: tuple[type[BaseException], ...] = (
        ValueError,
    )  # refused in their own words, without the type's name
    handlers: dict = {}  # the verb table's dispatch (VerbTable.handler_for), for the default `run`
    # Every machine declares it. True: its Enable says a Stop that landed during its write again itself, under its own lock.
    # False: the command thread says the Stop again after an Enable, as after any other power action.
    restops_after_enable: bool

    def __init__(
        self,
        emit: Callable[[dict], None],
        lease: leases.Lease,
        policy: Policy,
        *,
        kind: str,
        gate: Any,
        waiting: Waiting,
        frame_hz: float,
    ) -> None:
        self._out, self.lease, self.policy, self.kind = emit, lease, policy, kind
        self.gate, self.waiting, self.inbox = gate, waiting, Inbox(policy)
        self.frame_hz = frame_hz
        self.still: dict | None = None
        self.fatal = False
        self.late_frames = 0  # frames dropped because they were more than a period late
        self.started_by = (
            None  # the page whose lease a motion runs under (the watchdog's)
        )
        self.companions: list = []  # objects with start()/stop(), run with the session's own threads; stopped before the drives are told stop
        self.swap = threading.Lock()  # serialises a swap of the machine's link with the shutdown; a join is never made while it is held
        self._stop, self._wake = threading.Event(), threading.Event()
        self._stopped_here: set = set()  # Stops run on their own thread that still wait in the inbox (ids): the command thread skips them
        self._closing, self._closed = threading.Lock(), False
        self._given = _Given()
        self.end = self.session_end()
        self.make_stops(
            run=lambda msg: self.run_command(None, msg),
            answer=lambda p, m, why: self._out(self.refused(m, why, p)),
            start=lambda fn: threading.Thread(
                target=self.end.guarded(fn, "stop"),
                name=f"{self.name}-stop",
                daemon=True,
            ).start(),
            complete=self.stop_completed,
        )
        self.thread = threading.Thread(
            target=self.end.guarded(self._frames, "frame"),
            name=f"{self.name}-frames",
            daemon=True,
        )
        self._others = [
            threading.Thread(
                target=self.end.guarded(self._commands, "command"),
                name=f"{self.name}-commands",
                daemon=True,
            ),
            threading.Thread(
                target=self.end.guarded(self.watchdog, "watchdog"),
                name=f"{self.name}-watch",
                daemon=True,
            ),
        ]
        machine.check(self)  # a member of the control layer's left out stops the start
        if not isinstance(getattr(self, "restops_after_enable", None), bool):
            raise TypeError(f"{type(self).__name__} does not say restops_after_enable: a Stop that lands during its Enable would be lost")

    @property
    def table(self) -> VerbTable:
        """The lease's verb rows (the control layer has no lease without them)."""
        table = self.lease.table
        assert table is not None
        return table

    # ---- what a machine says ----
    def session_end(self) -> SessionEnd:
        return SessionEnd(self, lambda: None)

    def make_stops(self, **wiring: Any) -> None:
        """`self.stops`, over the session's wiring; a machine adds what a Stop also does on it."""
        self.stops = StopAdmission(**wiring)

    def greeting(self) -> dict:
        """The hello of a session that is alive."""
        raise NotImplementedError

    def frame(self) -> dict:
        raise NotImplementedError

    def before_frame(self) -> None:
        """What goes out ahead of the frame of the same slot; never a frame failure."""

    def died(self) -> str | None:
        """Why the machine's own loop is dead, or None: asked before every frame."""
        return None

    def started(self) -> None:
        """The threads and companions run."""

    def watch(self) -> None:
        """The watchdog's pass: what ends a motion without being asked, first of all a page that no longer leads (`leader_gone`: hold)."""
        raise NotImplementedError

    def hold(self, why: str | None = None) -> object:
        raise NotImplementedError

    def end_motion(self, why: str, keep: Callable[[int | None], bool]) -> None:
        raise NotImplementedError

    def pin_hold(self, why: str) -> None:
        raise NotImplementedError

    def unpin_hold(self, why: str) -> None:
        raise NotImplementedError

    def refused(self, msg: Any, why: str, page: Any, code: str | None = None) -> dict:
        return self.table.refusal(msg, why, page, self.kind, code)

    def admit(self, msg: Any, page: Any) -> bool | str:
        """True: queue it; False: refused here (said to its page); a string: acted on at once (a claim; a read)."""
        verdict = admission.admit_common(self, msg, page, self.kind)
        if verdict is not None:
            return verdict
        return "acted" if reads.offload(self, msg, page) else True

    def run(self, page: Any, msg: dict) -> None:
        """An admitted command, on a command thread (ValueError: refused, nothing changed). Whether it may still run is looked at again first."""
        try:
            admission.check_run(self, msg, page)
            handler = self.table.handler_for(self.handlers, msg)
            if handler is None:
                raise ValueError(f"{msg['type']}: not on this machine")
            handler(self, page, msg)
        finally:
            reads.ran(self, page, msg)

    def queued_refusal(self, msg: dict) -> str | None:
        """Why a command coming off the queue is held back by something the machine is doing, or None."""
        return None

    def leader_gone(self) -> bool:
        """A motion was started by a page that no longer holds the lease."""
        return self.started_by is not None and self.lease.holder != self.started_by

    # ---- hwc.serve.app.Session ----
    def hello(self) -> dict:
        if self.fatal:  # a page joining a session that is dying is told so, not left with a hello and silence
            raise RuntimeError("the host died: restart the server")
        return self.greeting()

    def start(self) -> None:
        self.thread.start()
        for t in self._others:
            t.start()
        for c in self.companions:
            c.start()
        self.started()

    def stop(self) -> None:
        """Past this nothing of the session runs: threads ended, then the session's end."""
        self._stop.set()
        self._wake.set()
        self.gate.close()
        for t in (self.thread, *self._others):
            if t.is_alive() and t is not threading.current_thread():
                t.join(JOIN_S)
        self.end.shutdown()

    def command(self, msg: Any, page: Any = None) -> bool:
        """A page's command: whether the lease is the page's for it (`leases.gives_lease`: the session took it, and it is one that takes the
        lease; a claim is taken and nothing more).
        A Stop voids only the starts admitted before it; a start admitted after a power Stop is still held by that Stop's trailing hold."""
        verdict = self.admit(msg, page)
        if verdict is not True:
            return bool(verdict)
        key, kind = id(msg), self.policy.key(msg)
        is_stop = kind in self.policy.stop_now
        try:
            why = self.stops.admit(key, kind, is_stop, msg, self.policy.drives)
        except (
            Exception
        ) as e:  # (whatever the admission raises, a Stop still goes to the machine)
            if not is_stop:
                raise
            return self._stop_fallback(kind, msg, page, e)
        if why is not None:
            self._out(self.refused(msg, why, page))
            return False
        epoch = self.stops.take_admitted(key)
        # (before the stamp: a command never queued ends nothing; one that ends the starts before it ends them all the same, and the queue refuses it)
        if (
            not is_stop
            and not admission.supersedes(msg)
            and (why := self.inbox.full(page, msg)) is not None
        ):
            self._out(self.refused(msg, why, page))
            return False
        if is_stop:
            self._stopped_here.add(
                key
            )  # (before it is queued: the command thread must find it marked)
        else:
            admission.stamp(self, msg, page, epoch)
        try:
            self.waiting.queued(msg)
            dropped = self.inbox.put(
                page, msg
            )  # a Stop drops the drives queued before it
        except Exception as e:
            if not is_stop:
                raise
            self._stopped_here.discard(key)
            return self._stop_fallback(kind, msg, page, e)
        for _, m, _ in dropped:
            self.waiting.forget(m)
        try:
            for p, m, why in dropped:
                if (
                    self.policy.key(m) in self.policy.stop_now
                ):  # a Stop is never answered 'dropped': its own call answers it
                    self._stopped_here.discard(id(m))
                else:
                    self.tell_refused(p, m, why)
        finally:  # (whatever the answering raised, an admitted Stop is still submitted: its token is never left pending)
            if is_stop:
                self.stops.submit_stop(kind, page, msg)
            self._wake.set()
        return leases.gives_lease(self, msg, page)

    def _stop_fallback(self, kind: Any, msg: dict, page: Any, e: Exception) -> bool:
        """A Stop whose admission or queueing raised: its page is told, and the Stop still goes to the machine. It is submitted first: a page
        answer that raises (its socket gone) cannot strand the admitted token."""
        try:
            self.stops.submit_stop(kind, page, msg)
        finally:
            self.tell_refused(page, msg, f"{type(e).__name__}: {e}")
            self._wake.set()
        return True

    def tell_refused(self, page: Any, msg: Any, why: str) -> None:
        """A command's refusal to its page; an emit that raises is logged, not raised."""
        try:
            self._out(self.refused(msg, why, page))
        except Exception as e:
            jsonlog.event(
                self.logger,
                logging.WARNING,
                "refusal_not_sent",
                f"dropped command's refusal not sent: {type(e).__name__}: {e}",
            )

    def stop_completed(self, page: Any, msg: dict) -> None:
        """An id-bearing public power Stop is answered only after its own outcome is known."""
        if msg.get("type") != "power" or msg.get("action") != "stop":
            return
        ident, ask = msg.get("id"), msg.get("ask")
        valid_ask = isinstance(ask, int) and not isinstance(ask, bool) and ask >= 1
        if not isinstance(ident, str) and not valid_ask:
            return
        self._out(
            {
                "type": "power",
                "action": "stop",
                "to": page,
                "ok": True,
                "data": {},
                **({"id": ident} if isinstance(ident, str) else {}),
                **({"ask": ask} if valid_ask else {}),
            }
        )

    # ---- the session's threads ----
    def shutdown(self) -> None:
        """The same shutdown a fatal end runs on its own thread."""
        self.end.shutdown()

    @property
    def threads(self) -> tuple[threading.Thread, ...]:
        """The session's own loop threads (frame, command, watchdog)."""
        return (self.thread, *self._others)

    @property
    def closed(self) -> bool:
        return self._closed

    def wake(self) -> None:
        self._wake.set()

    @property
    def frames_body(self):
        """The frame loop's body, unguarded (the thread's guard is the constructor's)."""
        return self._frames

    @property
    def commands_body(self):
        """The command loop's body, unguarded."""
        return self._commands

    def stop_loops(self) -> None:
        """Asks the frame, command and watchdog loops to end (the shutdown's first step)."""
        self._stop.set()
        self._wake.set()

    @property
    def watchdog_body(self):
        """The watchdog thread's body with its guard."""
        return self.end.guarded(self.watchdog, "watchdog")

    def _frames(self) -> None:
        period, nxt, fails = 1 / self.frame_hz, time.monotonic(), 0
        while not self._stop.is_set():
            nxt += period
            if self._stop.wait(max(0.0, nxt - time.monotonic())):
                return
            if (why := self.died()) is not None:
                self.end.die(f"the host died: {why}")
                return
            if not self.gate.watched:
                continue
            self.before_frame()
            try:
                self._out(self.frame())
                fails = 0
            except Exception as e:
                fails += 1
                if fails == 1:
                    self._out(
                        {"type": "error", "message": f"frame: {type(e).__name__}: {e}"}
                    )
                if fails >= FRAME_FAILS:
                    self.end.die(f"frames fail: {type(e).__name__}: {e}")
                    return
            now = time.monotonic()
            if (
                now - period > nxt
            ):  # more than a period late: that slot is dropped, not made up with a burst
                self.late_frames += 1
            nxt = max(nxt, now - period)

    @property
    def work(self) -> Work:
        """What this thread was given to do (`under`); a thread that was given nothing: a Work of the hub's own, admitted now."""
        return self._given.work or Work(self.stops)

    @contextmanager
    def under(self, work: Work | None) -> Iterator[None]:
        """This thread works on `work` within."""
        self._given.work = work
        try:
            yield
        finally:
            self._given.work = None

    def admitted_epoch(self) -> int:
        """The Stop count this thread's work was admitted at: a Stop since voids what it writes."""
        return self.work.epoch

    def run_command(self, page: Any, msg: dict) -> str | None:
        """One command under its Work (a Stop has none: nothing voids it), its refusal (anything it raises: a bug is a refusal, not a dead
        thread) said to its page (none: nobody to tell). Returns the refusal's words, or None when it went."""
        code: str | None = None
        job: str | None = None
        try:
            with self.under(msg.pop(admission.WORK, None)):
                self.run(page, msg)
            return None
        except Refused as e:
            why, code, job = str(e), e.code, e.job
        except self.plain_refusals as e:
            why = str(e)
        except Exception as e:
            why = f"{type(e).__name__}: {e}"
        if page is not None:
            self._out(
                {
                    **self.refused(msg, why, page, code),
                    **({"job": job} if job is not None else {}),
                }
            )
        return why

    def _commands(self) -> None:
        while not self._stop.is_set():
            self._wake.wait(0.5)
            self._wake.clear()
            self.run_queued()

    def run_queued(self) -> None:
        """Run what is queued, until it is empty: an urgent one first; one that waited with no command running, or that the machine holds back,
        is refused here, one whose work is over as it is run (admission.check_run)."""
        while not self.inbox.empty() and not self._stop.is_set():
            before = self.stops.epoch  # (before the get: a Stop that lands after it is newer than this command, and may be ahead of its write)
            page, msg = self.inbox.get()
            late = self.waiting.refusal(msg, self.policy) or self.queued_refusal(msg)
            if id(msg) in self._stopped_here:  # a Stop: run already, on its own thread
                self._stopped_here.discard(id(msg))
                continue
            if late:
                self._out(self.refused(msg, late, page))
                continue
            self.waiting.timed(self.run_command, page, msg)
            if (
                self.stops.epoch != before
                and msg.get("type") == "power"
                and msg.get("action") != "stop"
                and not (msg.get("action") == "enable" and self.restops_after_enable)
            ):
                # a Stop came while this power action was on its way out: it may have gone out after the Stop, so the Stop is said again
                stop = {"type": "power", "action": "stop"}
                self.stops.take_token()
                self.stops.submit_stop(self.policy.key(stop), None, stop)

    def watchdog(self) -> None:
        while not self._stop.wait(1 / WATCH_HZ):
            self.watch()
            bench.watch_hold(self)
