"""The bench hold over the lease (hwc.serve.control.hold): who has the bench for a whole window, across the many connections of one operator.

While one is live, only connections that name it (`?hold=<id>`) send what the lease governs; free verbs (the reads, Stop, recordings) stay
everybody's. A person's `claim.take` ends it for good, and so does a person who claims or commands the machine once it ran out: connections that
name it are refused what the lease governs (`taken_over`) from then on, by a restarted server too, and no other hold is taken while a person's page
leads or left less than LEASE s ago (`person_has_control`), until one has been. `hold` takes it, `hold.renew` carries it on, `hold.release` or
running out ends it, and the drives then hold where they stand (`watch_hold`). A hold has a scope: a `motion` one admits its connections the verbs
of that scope only (the verb table's `scope`) and refuses the rest in the verb's own refusal shape. No hold: nothing changes.

What the machine's live session gives: hwc.serve.control.machine.Machine."""

from __future__ import annotations

import threading

from hwc.serve.control.hold import Holds, UNKNOWN
from hwc.serve.control.holdrecord import FULL, TTL_S, Held
from hwc.serve.control.lease import (
    CLAIM_HOLD_S,
    LEASE,
    WHO_MAX,
    _end_under,
    _lapsed,
    _takes,
    names_hold,
    role,
    who,
)

WHY_MAX = 120

# A person's takeover is one step for the watchdog: the end of the hold's record and of what was seen of it are under this lock, and
# watch_hold reads the one and writes the other under it too, so no pass takes the takeover for a hold that ended, nor puts the ended one back.
# The watchdog never waits on it: a pass that finds it taken skips, and the next pass sees the takeover whole. Only these reads and writes are under it
# (no `live.hold`).
_RELEASE = threading.Lock()


def claim_info(holds: Holds, live) -> dict | None:
    """/api/deploy `claim`: who last drove the machine and how long ago {who, idle_s, ttl_s} (hwc's gate refuses a restart while idle_s < ttl_s,
    drives on or off); None before any command was taken. The lease is let go when its page leaves, but its `last` stays, so a bench flow that
    opens one connection per step still shows between its steps. A live hold on the bench is the claim whatever was last driven: the holder's window
    has gaps far longer than CLAIM_HOLD_S, and it survives a hub restart (an unreadable record counts as no hold, as the gate counts the unknown)."""
    now = holds.clock()
    try:
        hold = holds.read(holds.record_path(), now)
    except (OSError, ValueError, TypeError):
        hold = None
    if hold:
        return {"who": hold.who, "idle_s": 0.0, "ttl_s": round(min(hold.expires, hold.used + hold.idle_s) - now, 1)}
    lease = None if live is None else live.lease  # (the hub has no session until its machine opens)
    if lease is None or not lease.last:
        return None
    return {"who": lease.last_who, "idle_s": round(lease.clock() - lease.last, 1), "ttl_s": CLAIM_HOLD_S}


def admit_claim(live, msg: dict, page) -> str:
    """A claim (taken: "claimed", the hub then gives the page the lease) or `claim.take` (a GUI's: the lease is handed over now)."""
    w = msg.get("who")
    lease = live.lease
    if isinstance(w, str):
        lease.pages.setdefault(page, {"role": "agent"})["who"] = w[:WHO_MAX]
        lease.last_who = w[:WHO_MAX]
    _takes(live, page)
    if msg.get("action") == "take":
        _take_over(live, page)
        lease.hand(page)
    elif lease.holder != page:  # (a renewal is the page's timer's, not a person's)
        person_drives(live, page)
    if role(live, page) == "gui":
        lease.person_at = lease.clock()
    return "claimed"


def _take_over(live, page) -> None:
    """A person has the machine: the hold on record is over with the work asked for under it, and the drives are the person's as they stand. What the disk
    did not take is told to their page and does not keep them from it."""
    with _RELEASE:
        try:
            before = live.lease.seen.id
        except (OSError, ValueError):
            before = None  # (unknown: the person has the machine whatever it was)
        try:
            live.lease.holds.take_over(live.lease.holds.record_path(), who(live, page) or "from the playground")
        except (OSError, ValueError) as e:
            live._out({"type": "error", "to": page, "message": f"Take control: not all of it is on record: {e}"})
        try:
            live.lease.seen.see(None)
        except OSError as e:
            live._out({"type": "error", "to": page, "message": f"Take control: not all of it is on record: {e}"})
        bench = live.lease
        bench.unread, bench.taken_over = False, True
    if before is not None:
        _end_under(live, before, "a person took the machine over")


def person_drives(live, page) -> None:
    """`page` claims or commands the machine: from a person's, that ends a hold that ran out as `claim.take` ends a live one. Its keeper would have the
    bench back within a beat, under the person's hands."""
    if role(live, page) != "gui":
        return
    live.lease.person_at = live.lease.clock()
    if live.lease.holds.ran_out(live.lease.holds.record_path()):
        _take_over(live, page)


def person_leads(live) -> bool:
    """A person who took the machine over still has it: a person's page leads (theirs under whatever number, after a reload or a hub restart), and its
    claims come. Nobody leading counts for LEASE s after a person's last claim or command: a page whose connection dropped is about to come back."""
    lease = live.lease
    if lease.holder is not None and role(live, lease.holder) != "gui":
        return False
    if lease.clock() - lease.person_at > LEASE:
        return False
    return lease.taken_over or live.lease.holds.person_has(live.lease.holds.record_path())


def held_refusal(live, msg: dict, named: str | None) -> str | None:
    """Why a connection that names the hold `named` (`names_hold`) may not send this because somebody else holds the bench, or because a person took
    over from its hold, or that hold is narrower than the verb (its scope), or None. The holder's own command is noted as its latest use."""
    free = live.policy.key(msg) in live.policy.free
    if free and not named:
        return None
    now = live.lease.holds.clock()
    try:
        if not free and (why := live.lease.holds.taken_over(live.lease.holds.record_path(), named)):
            return why
        hold = live.lease.holds.read(live.lease.holds.record_path(), now)
    except (OSError, ValueError, TypeError) as e:
        if free:
            return None
        return f"{msg.get('type')}: the hold record cannot be read ({type(e).__name__}: {e}): nobody is let in past an unknown holder"
    if hold is None:
        return None
    if named != hold.id:
        return None if free else f"{msg.get('type')}: {live.lease.holds.refusal(hold, now)}"
    if why := live.lease.holds.scope_refusal(
        hold, live.lease.table.find(msg)
    ):  # (a refusal is an answer: the holder's trial goes on, with what it was told; `outside_scope` is its code)
        return why
    if not free:  # (a read or a stop is not the holder using the bench: only its commands keep an idle hold alive)
        live.lease.used = (hold.id, now)
    return None


def admit_hold(live, msg: dict, page) -> str | None:
    """`hold`, `hold.renew`, `hold.release` of the connection's own hold: None when done (the holder is answered), else why not."""
    lease, action, hid = live.lease, msg.get("action"), names_hold(live, page)
    if not hid:
        return f"hold: this connection names no hold (it connects with ?hold=<id>: {live.lease.holds.words.connects})"
    if action is None and not (isinstance(msg.get("why"), str) and msg["why"]):
        return "hold: say what the bench is for (why)"
    if action not in (None, "renew", "release"):
        return f"hold: unknown action {action!r}"
    ttl = float(msg.get("ttl_s") or TTL_S)
    try:
        path, data = live.lease.holds.record_path(), None
        if why := live.lease.holds.taken_over(path, hid):
            return why
        if action == "release":
            live.lease.holds.release(path, hid)
        elif action == "renew":
            used = lease.used
            data = live.lease.holds.renew(path, hid, ttl_s=ttl, used=used[1] if used and used[0] == hid else None)
        elif person_leads(live):
            return (
                f"person_has_control: a person ({who(live, lease.holder) or 'from the playground'}) took the machine over and has it still: "
                f"the bench is free {LEASE:.0f} s after their page is closed or hidden"
            )
        else:
            name = str(msg.get("who") or who(live, page) or "agent")[:WHO_MAX]
            data = live.lease.holds.take(
                path, hid, name, str(msg["why"])[:WHY_MAX], ttl_s=ttl, scope=str(msg.get("scope") or FULL)
            )
            lease.taken_over = False
            lease.takes += int(hid != lease.seen.id)  # (else its own, renewed)
    except (Held, OSError, ValueError, TypeError) as e:
        return f"hold: {e}"
    shown = data.public(live.lease.holds.clock()) if data else None
    live._out({"type": "hold", "action": action, "to": page, "id": msg.get("id"), "ok": True, "data": shown})
    return None


def holder(live) -> str | None:
    """Who has the machine now: the bench hold's holder, else the page whose lease is live (it lapses LEASE s after its last command); None: nobody."""
    try:
        hold = live.lease.holds.read(live.lease.holds.record_path())
    except (OSError, ValueError, TypeError) as e:
        return f"the hold record cannot be read ({type(e).__name__}): an unknown holder is not a free bench"
    if hold:
        return f"the bench is held by {hold.who} ({hold.why})"
    lease = live.lease
    if lease.holder is None or _lapsed(lease):
        return None
    name = who(live, lease.holder)
    return f"page #{lease.holder}{f' ({name})' if name else ''} has control"


def _hold_ended(live, before: str, now: str | None, ran_out: bool) -> None:
    """The watchdog's pass on a hold on the bench, `before`, that has ended (`now`: the next one, None: none; `ran_out`: with its holder gone or
    silent): what was asked for under it ends, and the drives hold."""
    how = "ran out" if ran_out else "was let go" if now is None else "went to the next holder"
    why = f"the hold on the bench {how}"
    # (before the hold: a start installed ahead of its end is a running motion)
    _end_under(live, before, why)
    if not ran_out:
        # (the next holder's own start is in: it goes on)
        live.end_motion(why, lambda started_by: now is not None and names_hold(live, started_by) == now)
        return
    live.pin_hold(live.lease.holds.words.ran_out)
    live.hold(
        "the hold on the bench ran out with its holder gone or silent: the drives stay enabled where they stand until someone releases them"
    )


def _hold_unknown(live) -> None:
    """The record of the last hold seen cannot be read and no hold is live: as one that ran out, said once."""
    live.pin_hold(live.lease.holds.words.ran_out)
    live.hold("which bench hold was live last is not known (its record cannot be read): the drives stay enabled where they stand until someone releases them")


def watch_hold(live) -> None:
    """One pass of the watchdog: a hold on the bench that ends ends the work asked for under it and stops the running motion, and the drives hold where they
    stand; none is released here. Let go on purpose (its record is gone), or with the next holder there, it is the end of work and the idle park takes it
    from there; run out with its holder gone or silent (its record is still there) it is a fault, and the machine does not park by itself.
    A pass that fails holds the machine: a guard that cannot act does not let a motion go on."""
    if not _RELEASE.acquire(blocking=False):
        return  # a takeover is under way: the next pass sees it whole
    bench = live.lease
    try:
        try:
            before = bench.seen.id
            try:
                hold = bench.holds.read(bench.holds.record_path())
                now = hold.id if hold else None
                ran_out = before is not None and now is None and bench.holds.ran_out(bench.holds.record_path())
            except (OSError, ValueError, TypeError) as e:
                if not bench.unread:
                    bench.unread = True
                    live._out(
                        {"type": "error", "message": f"who holds the bench is unknown, so everybody is refused: {e}"}
                    )
                return
            bench.unread = False
            try:
                bench.seen.see(now)  # (under the lock: written after a takeover it would put the ended hold back)
            except OSError as e:  # (this process knows it all the same: the end of the hold is judged below)
                live._out({"type": "error", "message": f"the last hold seen is not on disk, a hub started later will not know it: {e}"})
        finally:
            _RELEASE.release()
        if now not in (None, before):  # the last one's running out is no longer what holds the machine
            live.unpin_hold(bench.holds.words.ran_out)
        if before == UNKNOWN:
            if now is None:  # (a holder may have vanished while nobody watched)
                _hold_unknown(live)
        elif before is not None and before != now:
            _hold_ended(live, before, now, ran_out)
        bench.guard_down = False
    except Exception as e:  # (whatever kept the guard from acting, the machine is held)
        _guard_down(live, f"the end of a hold: {type(e).__name__}: {e}")


def _guard_down(live, why: str) -> None:
    """The watchdog could not do its pass: say it and hold, once until a pass goes through again."""
    if live.lease.guard_down:
        return
    live._out({"type": "error", "message": why})
    live.hold(f"the hold on the bench cannot be watched ({why}): the drives stay enabled where they stand")
    live.lease.guard_down = True
