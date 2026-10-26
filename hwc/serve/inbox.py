"""The pages' commands on their way to the session's thread, bounded so that a flood cannot delay a Stop.

- Urgent commands (Stop, Release: `Policy.urgent`) go around the queue: the session thread takes them before anything
  queued, at its next pass. What drives the machine (`Policy.drives`) and waited before one must not act after it: it is
  dropped and its page told; the rest (the timescale, the answers to a page) is left in its turn.
- A page's coalesced command (`Policy.coalesced`: a slider's targets) replaces the one of that page still waiting: a
  slider at 60 Hz behind a busy thread is one command, its latest, not a backlog.
- At most CAP commands wait; past that a command is dropped and its page told why (the host is behind), instead of the
  queue growing without bound."""

from __future__ import annotations

import threading
from collections import deque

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


class Inbox:
    def __init__(self, policy: Policy = HWC):
        self.policy = policy
        self._lock = threading.Lock()
        self._q: deque = deque()  # (page, msg), in order
        self._urgent: deque = deque()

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
                return [(page, msg, f"the host is behind ({CAP} commands waiting): dropped")]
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
