"""What the host tells the realtime daemon to do, and the served host's mode with it (runner.py `Runner.orders`): the mode's one writer.

A mode is put in place and the daemon told of it in one stretch of the runner's lock. So the daemon hears the orders as the host gave them, whichever thread gave
them (one socket, and one ring to its tick), and none waits for a loop to come by. Nothing waits under that lock: the socket takes what is sent, or the
connection is over (hwc/motor/conn.py `_send_raw`).

A motion is started in three steps:
- `ready`, without the lock: the board ends the hold of a host that fell silent, and the daemon takes the whole path, or the cone of a stream.
- `install`, under the lock, right after the caller's last checks: the start is sent, by the path's id, and the mode is the host's.
- `started`, without the lock: the daemon's answer to that start.
The machine holds from before the first to the second (the session's start), so neither a cone nor a path meets a motion that runs. A path is the daemon's to play. A stream is sent its target of the moment at each pass of the runner's loop (`step`).

A hold is one step (`hold`). Where the machine stops is the daemon's alone: it brakes from its own command's velocity, and holds the end of a path that
has run its length. The Hold's `target` is only the host's estimate of that place, and is never sent: as a pose it would pull the machine off where it
stopped."""

from __future__ import annotations

import contextlib
import itertools
import math
import time
from collections import deque
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable

import numpy as np

from hwc.motor.conn import RpcTicket, RtClient, RtError, RtRpcRefused
from hwc.motor.linkvocab import LinkError, board_refusal
from hwc.motor.protocol import CMD_FREEZE_TRIM
from hwc.serve.control.stops import PENDING_WHY
from hwc.serve.machine import heard
from hwc.serve.machine.brake import stop_mode
from hwc.serve.machine.modes import Ends, Hold
from hwc.serve.refused import CAL_LATE, Reason, refused_for


if TYPE_CHECKING:
    from hwc.serve.machine.runner import Runner

ANSWER_S = 1.0  # s the daemon has to answer an order
POSE_TTL_S = 0.05  # s a target is good for: with no newer one by then the daemon brakes
POSES = 15000  # steps of a path at most: a longer one is sampled wider than the tick


def _late(why: str) -> Reason:
    return Reason(
        f"the realtime daemon has not confirmed the calibrated zeros ({why}): the host tells it by itself, try again in a moment",
        CAL_LATE,
    )


@runtime_checkable
class Paced(Protocol):
    """A mode whose targets have to keep coming: `too_slow`, why no more are sent; `delivery`, told of each one."""

    too_slow: str | None

    def delivery(self, sent: bool, now: float) -> None: ...


@dataclass(frozen=True)
class Ready:
    """A motion the daemon can start at once (`Orders.ready`)."""

    mode: Any
    path: int | None  # the id the daemon has its path under; None: a stream
    board_hold: (
        int | None
    )  # the silence hold of the board it was asked to end; None: none


LATE_WINDOW_S = 60.0  # s a count of late answers is kept over
LATE_MAX = 5  # late answers within LATE_WINDOW_S that end the host, as two in a row do


class Owed:
    """An order the daemon has to take, whoever gives it, with its answer looked for at each pass of the runner's loop (`taken`). One it did not take (no
    answer in ANSWER_S, or its queue full) is said in the log (`row`) and is to be sent again (`late`): one late answer is not a dead daemon. The second in a
    row raises, and so does the fifth within LATE_WINDOW_S (late every other time is never two in a row, and blocked the host for most of a
    motion): the loop's death, which tells the drives to stop (Runner._died). Under the runner's lock."""

    def __init__(self, cmd: str, row: str) -> None:
        self.cmd, self.row = cmd, row
        self.late: str | None = None  # why the last one was not taken
        self.sent: RpcTicket | None = None  # the one whose answer is awaited
        self._late_at: deque[float] = (
            deque()
        )  # monotonic s of the late answers in the window (an answer in time clears none)

    def send(self, client: RtClient, params: dict[str, Any] | None = None) -> None:
        self.sent = client.begin_rpc(self.cmd, params, ANSWER_S)

    def taken(self, log: Any) -> bool:
        """Whether the answer that it was taken has come since the last look."""
        if self.sent is None:
            return False
        try:
            if not self.sent.answered():
                return False
        except RtError as e:
            now = time.monotonic()
            while self._late_at and now - self._late_at[0] > LATE_WINDOW_S:
                self._late_at.popleft()
            self._late_at.append(now)
            if self.late is not None:  # (`sent` stays, so whoever looks first, the loop hears it too)
                raise
            if len(self._late_at) >= LATE_MAX:  # (the count in its words, as the death that follows is told)
                raise RtError(
                    f"{e} ({len(self._late_at)} late answers to '{self.cmd}' within {LATE_WINDOW_S:g} s)"
                ) from e
            self.sent, self.late = None, str(e)
            if log is not None:
                log.add(self.row, why=self.late)
            return False
        self.forget()
        return True

    def forget(self) -> None:
        self.sent = self.late = None


class Orders:
    """A machine subclasses it: how its daemon takes a new motion (`resume`) and which crank zeros are the same to its drives
    (`same_zeros`); where a path needs more than a start, `starter`, `guarded_path` and `tend`."""

    def __init__(self, runner: Runner) -> None:
        self._r = runner
        self._ids = itertools.count(1)
        self._path: int | None = None  # the path the daemon plays for the host's mode
        self._hold = Owed("hold", "hold_unanswered")
        self._held_at: float | None = None  # link s the daemon answered the host's Hold at
        self._zeros = Owed("set_cal_zero", "cal_sync_late")
        # the crank zeros the daemon drives by, and the host's calibration (`host.cal`) in them; (): it has changed, and the daemon has not said it took the new one
        self._driven_by: tuple[float, ...] | None = None
        self._told_cal: tuple[float, ...] | None = None
        self._telling: tuple[Any, Any] = (None, None)  # the same two of the zeros on their way
        self.trim_freeze_failed: str | None = None  # the last trim freeze the daemon did not confirm

    # ---- the machine's ----

    def resume(self, mode: Any) -> None:
        """The new motion `mode`'s explicit request, which ends the board's hold of a host that fell silent."""
        raise NotImplementedError

    def same_zeros(self, a: tuple[float, ...] | None, b: tuple[float, ...] | None) -> bool:
        raise NotImplementedError

    def guarded_path(self, mode: Any) -> bool:
        """Whether the daemon is to play `mode`'s path only while it is permitted to."""
        return False

    def starter(self, mode: Any, path: int) -> Callable[[RtClient], RpcTicket]:
        """Before anything of `mode` is installed, raising when it may not start: what then sends the start of its path."""
        return lambda client: client.begin_rpc("start_trajectory", {"traj_id": path}, ANSWER_S)

    def tend(self, mode: Any, path: int) -> None:
        """What a path under way needs at each pass of the runner's loop."""

    def _client(self) -> RtClient | None:
        client = self._r.machine.client
        return client if client is not None and client.connected else None

    def _say(self, kind: str, **fields: Any) -> None:
        if (log := self._r.log) is not None:
            log.add(kind, **fields)

    @contextlib.contextmanager
    def _asking(self, what: str) -> Iterator[None]:
        """What the daemon refuses, or does not answer in time, as whoever asked for the motion is told it; the log has it too."""
        try:
            yield
        except RtRpcRefused as e:
            self._say(f"{what}_refused", why=str(e))
            raise board_refusal(f"the realtime daemon refused it: {e}") from e
        except RtError as e:
            self._say(f"{what}_unanswered", why=str(e))
            raise LinkError(f"the realtime daemon did not answer: {e}") from e

    # ---- a motion ----

    def ready(self, mode: Any) -> Ready:
        """Without the lock: the daemon made ready to start `mode`. It raises when the daemon refuses (ValueError) or does not answer (LinkError). The board's
        hold of a host that fell silent ends here, for this motion's sake (SC3)."""
        r = self._r
        if (client := self._client()) is None:
            raise LinkError("sp2-daemon IPC not connected")
        board_hold = r.machine.motion_hold()
        with self._asking("motion"):
            with r.lock:
                self._tell_zeros(client)
                on_their_way = self._zeros.sent
            if on_their_way is not None:
                with contextlib.suppress(RtError):  # (the loop's to say and to send again; `install` refuses meanwhile)
                    on_their_way.wait()
            self.resume(mode)
        plan: Any = getattr(mode, "plan", None)
        if not hasattr(plan, "T"):
            return Ready(mode, None, board_hold)
        path, dur = next(self._ids), max(0.0, float(plan.T))
        n = max(2, math.ceil(dur / max(1.0 / r.rate, dur / POSES)) + 1) if dur > 0 else 1
        dt = dur / (n - 1) if n > 1 else 1.0 / r.rate
        poses = [list(map(float, plan(k * dt))) for k in range(n)]
        with self._asking("trajectory"):
            client.load_trajectory(path, dt, poses, recovery=self.guarded_path(mode))
        return Ready(mode, path, board_hold)

    def install(self, ready: Ready, go_in: Callable[[], None]) -> RpcTicket | None:
        """Under the lock, the caller's checks passed: the daemon is told to start `ready` and its mode is the host's. `go_in` puts in what goes with the mode,
        once nothing of the host's can refuse it any more. When it raises, the mode is not the host's. Returns the start sent, for `started`; None: a
        stream, whose first target goes out at the next pass."""
        r, mode, start = self._r, ready.mode, None
        if (client := self._client()) is None:
            raise LinkError("sp2-daemon IPC not connected")
        with self._asking("trajectory"):
            self._tell_zeros(client)
        if (late := self.cal_late) is not None or self._zeros.sent is not None:
            raise refused_for("not run", late or _late("they have just changed"))
        if r.stop_pending():
            raise ValueError(PENDING_WHY)
        begin = None if ready.path is None else self.starter(mode, ready.path)
        go_in()
        with self._asking("trajectory"):
            if begin is not None:
                start = begin(client)
        self._hold.forget()
        self._put(mode, ready.path)
        return start

    def started(self, mode: Any, start: RpcTicket | None) -> None:
        """Without the lock: the daemon's answer to the start of `mode`; the time of a path runs from it. Refused or not answered, it raises as `ready` does,
        and `mode` is the caller's to end."""
        if start is None:
            return
        with self._asking("trajectory"):
            start.wait()
        with self._r.lock:
            mode.t0 = self._r.clock.now()

    def _put(self, mode: Any, path: int | None) -> None:
        self._r.host.mode, self._path = mode, path
        self._held_at = None
        self._r.host.asked.clear()  # (the daemon follows what a stream asked for no more)

    def path_of(self, mode: Any) -> int | None:
        """The id of the path the daemon plays for `mode`, while it is the host's; None: it plays none. What an abandon names (the session's watch). Under the lock."""
        return self._path if mode is self._r.host.mode else None

    # ---- a hold ----

    def hold(self, label: str | None = "idle") -> None:
        """Under the lock: the host holds where it is (brake.py stop_mode, `label` its) and the daemon is told to. A move that something ended is
        logged with what did, ahead of what the daemon says of its stop: a recovery held ends in a power stop of the daemon's, whose row has no reason of
        the host's. With the connection over nothing is sent: the loop ends on that, and tells the drives to stop."""
        ended = self._r.host.mode
        if isinstance(ended, Ends) and (why := ended.dropped or ended.cut) is not None:
            self._say("hold", why=why)
        if not self._r.fresh(self._r.clock.now()):
            self._r.host.ticks.clear()
        self._put(stop_mode(self._r.host, label), None)
        if self._hold.sent is None and (client := self._client()) is not None:
            with contextlib.suppress(RtError):
                self._hold.send(client)

    def held_since(self, mode: Any) -> float | None:
        """Since when (link s) the daemon holds for the host's Hold `mode`: a frame stamped later shows that hold's setpoint, an earlier one what came
        before it. None: the daemon has not answered it yet. Under the lock."""
        return self._held_at if mode is self._r.host.mode else None

    # ---- the pass of the runner's loop ----

    def step(self) -> None:
        """What is due now: the zeros told when they changed, the answers looked for and what was not taken sent again, a stream's target, a recovery's
        permission. It raises when the daemon is dead."""
        r = self._r
        with r.lock:
            if (client := self._client()) is None:
                return
            self._tell_zeros(client)
            if self._hold.taken(r.log):
                self._held_at = r.clock.now()
            elif self._hold.late is not None and self._hold.sent is None:
                self._hold.send(client)
            mode = r.host.mode
            if self._path is not None:
                self.tend(mode, self._path)
            elif not isinstance(mode, Hold) and r.host.power == "on" and self.cal_late is None:
                self._target(client, mode)

    def _target(self, client: RtClient, mode: Any) -> None:
        r = self._r
        made = r.clock.now()
        if r.stop_pending() or not r.fresh(made) or (isinstance(mode, Paced) and mode.too_slow):
            return
        pose = [float(x) for x in mode.pose(made, r.host)]

        def remaining() -> float | None:
            nonlocal now
            now = r.clock.now()
            ttl = POSE_TTL_S - (now - made)
            # The daemon rounds a shorter TTL up to 5 ms.
            return ttl if ttl >= 0.005 and r.fresh(now) and not r.stop_pending() else None

        now = made
        sent = client.send_pose_target(pose, remaining)
        if isinstance(mode, Paced):
            mode.delivery(sent, now)
        if sent:
            heard.ask(r.host.asked, now, pose)

    # ---- the zeros and the trim ----

    def _tell_zeros(self, client: RtClient) -> None:
        """Tells the daemon the crank zeros it drives by when they have changed, one at a time. The backlash's part is worked out anew at each setpoint and
        stands still but for its last bits: that is no change (`same_zeros`). After a lost answer the daemon may hold either zeros: it is told
        again, though the host's be back at what it last took."""
        r = self._r
        if self._zeros.taken(r.log):
            self._driven_by, self._told_cal = self._telling
        if self._zeros.sent is not None:
            return
        base, z, cal = r.host.trim_target(), r.zero_offset(), self._calibration()
        cur = None
        if base is not None or np.any(z):
            cur = tuple(float(x) for x in ((np.zeros_like(z) if base is None else np.asarray(base, float)) + z))
        if self._zeros.late is None and self.same_zeros(cur, self._driven_by):
            # (what was not told is not what the daemon has: zeros that creep are told once they have crept a change)
            self._told_cal = cal
            return
        if cal != self._told_cal:
            self._told_cal = ()
        self._telling = cur, cal
        self._zeros.send(client, {"cal": None if cur is None else list(cur)})

    def _calibration(self) -> tuple[float, ...] | None:
        return None if self._r.host.cal is None else tuple(map(float, self._r.host.cal))

    @property
    def cal_late(self) -> Reason | None:
        """Why the zeros the daemon drives by are not known to be the host's: it did not take the last ones it was told; None: it did, or its answer may still
        come. Until it does no target is sent, and no motion or Enable is let start (the machine's drive gate, `enable_late`). A path the daemon
        plays already runs on, by the zeros it began with."""
        return None if (why := self._zeros.late) is None else _late(why)

    @property
    def enable_late(self) -> Reason | None:
        """`cal_late`, or a calibration the daemon has yet to take: zeros that arrive on a machine that is on turn its cranks to them, with nobody asking
        for a motion. The part of the trim that follows the drives' backlash (`Host.trim_target`) is not waited for: with the drives off it
        changes with every count of their encoders. Under the lock."""
        late = self.cal_late
        return late if late is not None or self._calibration() == self._told_cal else _late("they have just changed")

    def freeze_trim(self) -> None:
        """Tells the daemon to freeze its trim where it is (a Stop's freeze): the daemon is the freeze's one owner, and a Stop that held the machine in
        the host (a stopScript) is not one the daemon saw, so its run sends this before it returns, and waits for the answer. The Stop's Hold is in
        and no target goes out behind it: a target is sent in the stretch of the lock that finds the mode a stream and no Stop pending. Raises when the
        daemon does not confirm, the failure recorded first (`trim_freeze_failed`, and the log's row), so the Stop riding on it still stops with the
        failure on record (rule 13)."""
        try:
            if (client := self._client()) is None:
                raise RtError("sp2-daemon client is not connected: no trim freeze was sent")
            client.rpc(CMD_FREEZE_TRIM, timeout_s=ANSWER_S)
        except Exception as e:  # one settle path: refused, unanswered and non-RtError all record, log and raise
            self.trim_freeze_failed = f"{type(e).__name__}: {e}"
            self._say("trim_freeze_failed", why=self.trim_freeze_failed)
            raise
        self.trim_freeze_failed = None
        if self._r.host is not None:
            self._r.host.freeze.value = (
                True  # the daemon confirmed: mirrored now, ahead of the telemetry bit's next tick
            )
