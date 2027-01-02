"""The `power` verb's drive actions (hwc.motor.wire.ACTIONS): enable, release, stop, clear and reboot. Every action but Enable ends what drove
the machine, whether or not the board took it (the host holds where it is): the machine's hold after the action, never a mode still running toward
a target. A Release holds first as well: a mode that keeps a drive moving would outlast the asking.
"""

from __future__ import annotations

import threading
from concurrent.futures import Future, TimeoutError as FutureTimeout
from contextlib import nullcontext
from typing import Any, Protocol

from hwc.motor import stopnote, wire
from hwc.serve.control import lease as leases
from hwc.serve.control.work import Work
from hwc.serve.machine.modes import cut

# A Stop waits at most this long for the runner's lock (the board is told first; see `stop`).
STOP_WAIT_S = 0.2

# The actions that energize or re-energize a drive: each must check its admitted Stop count inside the runner's lock, the lock a Stop's
# hold takes, and send to the board in the same section. `release` and `stop` energize nothing: no Stop count refuses them.
ENERGIZING = ("enable", "reboot", "clear")


class Session(Protocol):
    runner: Any  # .lock: the tick's
    machine: Any  # .power(action)
    host: Any

    def drive_power(self, action: str, leg: int | None = None, by: dict | None = None) -> object: ...

    def power_rules(self, action: str, leg: int | None = None) -> object:
        """Every read the action needs, refusing what may not be done (ValueError); the caller holds the runner's lock."""
        ...

    def send_power(self, action: str, leg: int | None = None, by: dict | None = None) -> None:
        """The one write, after `power_rules`, with no I/O before it."""
        ...


class Live(Protocol):
    swap: threading.Lock
    stops: Any  # hwc.serve.control.stops.StopAdmission
    end: Any  # hwc.serve.machine.end.SessionEnd
    work: Work
    logger: Any

    @property
    def session(self) -> Any: ...

    def snapshot(self) -> tuple[Any, Any]: ...

    def hold(self) -> object: ...

    def hold_locked(self, why: str | None, stopped: bool, session: Any = None, spec: Any = None) -> Any:
        """The hold, under the runner's lock and `swap` -> what `hold_after` finishes outside them."""
        ...

    def hold_after(self, end: Any, why: str | None, session: Any = None) -> None: ...


class _StopSessionChanged(RuntimeError):
    """The session for which the board was told Stop is no longer active."""


def stop(live: Live, leg: int | None) -> None:
    """A power Stop: the board is told first, before any lock (drive_power takes none for a Stop). Its trailing hold (the mode's hand-over)
    runs under the runner's lock, waited for at most STOP_WAIT_S; a busy lock hands the hold to a thread, and the Stop's token is held until
    that hold is applied (given back there)."""
    s, sp = live.snapshot()
    # Send the urgent Stop first; hand over the host Hold before awaiting the board's answer.
    with stopnote.confirmed() if stopnote.from_client() else nullcontext() as confirmation:
        try:
            s.drive_power("stop", leg=leg)
        finally:
            handover = _handover(live, s, sp)
        if confirmation is not None:
            confirmation.wait()
            if handover is not None:
                try:
                    handover.result(timeout=confirmation.remaining())
                except FutureTimeout as e:
                    raise RuntimeError("the board accepted Stop; the host Hold is not yet confirmed") from e
            if not live.swap.acquire(timeout=confirmation.remaining()):
                raise RuntimeError("the board accepted Stop; the session is changing")
            try:
                if live.snapshot()[0] is not s:
                    raise RuntimeError("the board accepted Stop; the session changed before confirmation")
            finally:
                live.swap.release()


def _handover(live: Live, s: Any, sp: Any) -> Future | None:
    if _try_hold(live, s, sp) == "held":
        return None
    live.stops.take_token()
    completed = Future()
    try:
        threading.Thread(
            target=live.end.guarded(lambda: _late_hold(live, s, sp, completed), "platform-stop-hold"),
            daemon=True,
            name="platform-stop-hold",
        ).start()
    except BaseException:  # a thread that did not start applies nothing: return its token and propagate the error
        live.stops.give_token()
        raise
    return completed


def _try_hold(live: Live, s: Any, sp: Any) -> str:
    if live.snapshot()[0] is not s:
        raise _StopSessionChanged("Stop session changed before host Hold")
    if not s.runner.lock.acquire(timeout=STOP_WAIT_S):
        return "runner"
    try:
        # Never wait for swap while holding the runner: demote takes swap first.
        if not live.swap.acquire(blocking=False):
            return "swap"
        try:
            if live.snapshot()[0] is not s:
                raise _StopSessionChanged("Stop session changed before host Hold")
            end = live.hold_locked(None, True, session=s, spec=sp)
        finally:
            live.swap.release()
    finally:
        s.runner.lock.release()
    live.hold_after(end, None, session=s)
    return "held"


def _late_hold(live: Live, s: Any, sp: Any, completed: Future) -> None:
    try:
        while True:
            result = _try_hold(live, s, sp)
            if result == "held":
                break
            if result == "swap":
                with live.swap:  # wait only after releasing the runner's lock
                    pass
        completed.set_result(None)
    except _StopSessionChanged as e:
        completed.set_exception(e)
        live.logger.warning("%s", e)
    except Exception as e:
        completed.set_exception(e)
        raise  # retain the thread guard's fatal handling
    finally:
        live.stops.give_token()


def hold(live: Live, why: str) -> None:
    """The machine holds, and what drove it was ended by `why`."""
    cut(live.session.host, why)
    live.hold()


def drives(live: Live, msg: dict, page: Any = None) -> None:
    """One `power` command of `page` on the drives. Enable, Release, Clear and Reboot are journalled with who asked (`by`, as a move is)."""
    action = msg.get("action")
    leg = msg.get("leg")
    if action not in wire.ACTIONS:
        raise ValueError(f"power: {action!r}: one of {wire.ACTIONS}")
    if action == "stop":
        stop(live, leg)
        return
    by = leases.by(live, page)
    try:
        if action in ENERGIZING:
            energize_locked(live, action, leg, live.work, by=by)
        else:
            if action == "release":
                hold(live, "power release")
            live.session.drive_power(action, leg=leg, by=by)
    finally:
        if action != "enable":
            hold(live, f"power {action}")


def energize_locked(live: Live, action: str, leg: int | None, work: Work, by: dict | None = None) -> None:
    """The one energizing helper of every verb that turns drives on (enable, clear, reboot): under the runner's lock (R), all reads first (the
    View, the rules: `power_rules`), then the final check that its `work` is not over, then the one write, with nothing between the check and
    the write but the write. A Stop admitted during the write (its board stop is never queued behind R, so it may go out before this write) is
    answered inline here, under R: the drives are on for one serial write at most, never a queue or thread hop away from the stop."""
    s = live.session
    with s.runner.lock:
        s.power_rules(action, leg)  # I/O: every read comes before the final check
        work.check()  # the final check; from here to the write, no I/O
        s.send_power(action, leg, by=by)  # the write
        if live.stops.came_since(work.epoch):  # (a brief admission-lock read: no I/O)
            s.machine.power("stop")  # the bound on the ON window: one serial write
