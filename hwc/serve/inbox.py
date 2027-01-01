"""The pages' commands on their way to the session's thread, bounded so that a flood cannot delay a Stop.

- Urgent commands (Stop: `Policy.urgent`) go around the queue: the session thread takes them before anything
  queued, at its next pass. What drives the machine (`Policy.drives`) and waited before one must not act after it: it is
  dropped and its page told; the rest (the timescale, the answers to a page) is left in its turn.
- A page's coalesced command (`Policy.coalesced`: a slider's targets) replaces the one of that page still waiting: a
  slider at 60 Hz behind a busy thread is one command, its latest, not a backlog.
- At most CAP commands wait; past that a command is dropped and its page told why (the host is behind), instead of the
  queue growing without bound.
- A command that waited while NO command ran, past the machine's host-silence budget, is not run (`Waiting`): the thread that takes
  commands did not get to it, and its sender meant it long ago. One that waits behind a running command is not stale, and one that only
  ends something is wanted however late."""

from __future__ import annotations

import threading
import time
from collections import deque
from collections.abc import Callable

from hwc.serve.policy import HWC, Policy

CAP = 256


def _kind(msg) -> tuple:
    if not isinstance(msg, dict):
        return None, None
    return msg.get("type"), msg.get("action")


def refusal(msg, message: str, to=None, policy: Policy = HWC) -> dict:
    """A refused command's answer to its page: re its type (and its action, for the types that say so: the page routes by it)."""
    kind, act = _kind(msg)
    kind = kind if isinstance(kind, str) else None
    return {"type": "refused", **({} if to is None else {"to": to}), "re": kind,
            **({"action": act} if kind in policy.refusal_action else {}), "message": message}


def _behind() -> str:
    return f"the host is behind ({CAP} commands waiting): dropped"


class Inbox:
    def __init__(self, policy: Policy = HWC):
        self.policy = policy
        self._lock = threading.Lock()
        self._q: deque = deque()  # (page, msg), in order
        self._urgent: deque = deque()

    def full(self, page, msg) -> str | None:
        """Why `put` would drop this very command, asked before anything is done in its name (None: it will be queued). True until the one
        producer of commands puts: the session thread only takes from the queue."""
        kind, act = _kind(msg)
        with self._lock:
            if (kind, act) in self.policy.urgent:
                return None
            waiting = len(self._q)
            if kind in self.policy.coalesced:
                waiting -= sum(e[0] == page and _kind(e[1])[0] == kind for e in self._q)
            return _behind() if waiting >= CAP else None

    def put(self, page, msg) -> list:
        """Queue a page's command; what is dropped instead, (page, msg, why) each: this one in a
        flood, the ones an urgent one made moot."""
        kind, act = _kind(msg)
        pol = self.policy
        with self._lock:
            if (kind, act) in pol.urgent:
                moot = [e for e in self._q if _kind(e[1])[0] in pol.drives]
                self._q = deque(e for e in self._q if _kind(e[1])[0] not in pol.drives)
                self._urgent.append((page, msg))
                return [(p, m, f"dropped: a {act.title()} came after it") for p, m in moot]
            if kind in pol.coalesced:  # the page's earlier one still waiting is moot: only the latest goes
                self._q = deque(e for e in self._q if not (e[0] == page and _kind(e[1])[0] == kind))
            if len(self._q) >= CAP:
                return [(page, msg, _behind())]
            self._q.append((page, msg))
            return []

    def get(self) -> tuple:
        """The next command (page, msg): an urgent one first."""
        with self._lock:
            return (self._urgent or self._q).popleft()

    def empty(self) -> bool:
        with self._lock:
            return not (self._q or self._urgent)

    def qsize(self) -> int:
        with self._lock:
            return len(self._q) + len(self._urgent)


class Waiting:
    def __init__(
        self, bound: float, only_ends: Callable[[dict], bool], clock: Callable[[], float] = time.monotonic
    ) -> None:
        self.clock, self.bound, self.only_ends = clock, bound, only_ends
        self._lock = threading.Lock()
        self._busy = 0.0  # s the command thread has spent running commands, in all
        self._queued: dict[int, tuple[float, float]] = {}  # id(msg) → (clock, busy) when it was queued

    def queued(self, msg) -> None:
        with self._lock:
            self._queued[id(msg)] = (self.clock(), self._busy)

    def forget(self, msg) -> None:  # dropped before it was taken
        with self._lock:
            self._queued.pop(id(msg), None)

    def ran(self, seconds: float) -> None:
        """The command thread spent `seconds` running one command."""
        with self._lock:
            self._busy += seconds

    def idle(self, msg) -> float:
        """Taken now: the seconds it waited with nothing running (0.0 for one never queued here)."""
        with self._lock:
            at = self._queued.pop(id(msg), None)
            return 0.0 if at is None else max(0.0, self.clock() - at[0] - (self._busy - at[1]))

    def refusal(self, msg, policy) -> str:
        """Taken now: why a drive command (`policy.drives`: the types that move the machine) that waited idle past the bound is not run; "" for any
        other. One that only ends something is never refused: it must run whenever the thread gets to it."""
        wait = self.idle(msg)
        kind = msg.get("type") if isinstance(msg, dict) else None
        if kind not in policy.drives or self.only_ends(msg):
            return ""
        return (
            f"waited {wait:.1f} s in the queue with nothing running (more than {self.bound:g} s): not run"
            if wait > self.bound
            else ""
        )

    def timed(self, run: Callable[..., object], *args) -> None:
        """Run one command on the command thread and count its time as running."""
        began = self.clock()
        try:
            run(*args)
        finally:
            self.ran(self.clock() - began)
