"""Which commands a serve layer treats specially: a plain table, one per consumer.

The queue (hwc.serve.inbox) and the lease (hwc.serve.lease) never look inside a command; they ask this table about its
`(type, action)`. A consumer with its own command vocabulary passes its own `Policy`; HWC is the hwc/1 one
(`mode`, `power`, `pause`, `timescale`, `targets`, `reset`, `scene`).

- urgent: `(type, action)` pairs that go around the queue (Stop, Release) and make what drove the machine before them moot;
- coalesced: types of which a page's earlier waiting one is replaced by its latest (a slider's targets);
- drives: types that act on the machine, dropped when an urgent one came after them;
- free: pairs every page may send, whoever holds the lease (stops, and what only answers its own page);
- pausing: pairs that are free only with `on: true` (a Pause stops the machine, a Resume moves it);
- with_action: types whose `action` belongs to their identity (`power`/`stop`, not just `power`);
- refusal_action: types whose refusal repeats the command's `action` (the page routes the answer by it)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Policy:
    urgent: frozenset[tuple[str, str | None]]
    coalesced: frozenset[str]
    drives: frozenset[str]
    free: frozenset[tuple[str, str | None]]
    pausing: frozenset[tuple[str, str | None]] = frozenset()
    with_action: frozenset[str] = frozenset()
    refusal_action: frozenset[str] = frozenset()

    def key(self, msg: dict) -> tuple[str | None, str | None]:
        """`(type, action)` of a command, the action only for the types that have one (None otherwise)."""
        kind, act = msg.get("type"), msg.get("action")
        return kind, act if kind in self.with_action else None


_STOPS = frozenset({("power", "stop"), ("power", "release")})
HWC = Policy(
    urgent=_STOPS,
    coalesced=frozenset({"targets"}),
    drives=frozenset({"mode", "targets", "power", "reset", "scene"}),
    free=_STOPS,
    pausing=frozenset({("pause", None)}),
    with_action=frozenset({"power"}),
)
