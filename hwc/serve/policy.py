"""Which commands a serve layer treats specially: a plain table, one per consumer.

The queue (hwc.serve.inbox) and the lease (hwc.serve.control.lease) never look inside a command; they ask this table about its
`(type, action)`. A consumer with its own command vocabulary passes its own `Policy`; hwc_policy() is the hwc/1 one
(`mode`, `power`, `pause`, `timescale`, `targets`, `reset`, `scene`), HWC its default: a machine that may fall when released.

- urgent: `(type, action)` pairs that go around the queue (Stop) and make what drove the machine before them moot;
- coalesced: types of which a page's earlier waiting one is replaced by its latest (a slider's targets);
- drives: types that act on the machine, dropped when an urgent one came after them;
- free: pairs every page may send, whoever holds the lease (stops, and what only answers its own page);
- pausing: pairs that are free only with `on: true` (a Pause stops the machine, a Resume moves it);
- with_action: types whose `action` belongs to their identity (`power`/`stop`, not just `power`);
- refusal_action: types whose refusal repeats the command's `action` (the page routes the answer by it);
- stop_now: pairs a queued run never refuses (hwc.serve.control.admission);
- observe: pairs that are reads, answered without queuing (hwc.serve.control.reads)."""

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
    stop_now: frozenset[tuple[str, str | None]] = frozenset()
    observe: frozenset[tuple[str, str | None]] = frozenset()

    def key(self, msg: dict) -> tuple[str | None, str | None]:
        """`(type, action)` of a command, the action only for the types that have one (None otherwise)."""
        kind, act = msg.get("type"), msg.get("action")
        return kind, act if kind in self.with_action else None


def hwc_policy(release_holds_pose: bool = False) -> Policy:
    """The hwc/1 table. `release_holds_pose`: the machine stays where it is once its motors are released (its ops table's fact,
    hwc.ops.config.release_holds_pose(ops)): a Release is then a stop as Stop is, every page's and around the queue. Else it drives the
    machine, which may fall: it needs the lease and waits its turn, behind the move to a supported pose sent before it."""
    stops = frozenset({("power", "stop"), *([("power", "release")] if release_holds_pose else [])})
    return Policy(
        urgent=stops,
        coalesced=frozenset({"targets"}),
        drives=frozenset({"mode", "targets", "power", "reset", "scene"}),
        free=stops,
        pausing=frozenset({("pause", None)}),
        with_action=frozenset({"power"}),
    )


HWC = hwc_policy()
