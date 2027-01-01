"""Which of the pages' commands a session admits, and what an admitted one may still do once it is run.

`admit_common` is the check order a served machine makes before its own. A command that went to the queue carries its `Work` (`stamp`) and is
looked at again as it comes off it (`check_run`). A refusal is `VerbTable.refusal`."""

from __future__ import annotations

from collections.abc import Callable

from hwc.serve.control.bench import admit_claim, admit_hold, held_refusal, person_drives
from hwc.serve.control.lease import (
    STRICT_TAKEOVER,
    _end,
    _lapsed,
    _only_ends,
    _takes,
    _unled,
    begin,
    gives_lease,
    gui_refusal,
    names_hold,
    not_leading,
)
from hwc.serve.control.work import Work
from hwc.serve.policy import Policy
from hwc.serve.refused import Refused
from hwc.serve.verbtable import VerbTable

WORK = "_work"  # on a command in the queue: its Work (`stamp`; whoever runs it takes it off)
ACTED = "acted"  # admit's verdict for a Pause or Resume: done here, nothing queued

Device = Callable[[object, dict, object], "str | None"]  # (live, msg, its row) -> why it is refused here, or None


def leads(live, msg: dict, page, policy, strict: bool | None = None) -> bool:
    """Whether `page` may send this now: a free verb, or the lease nobody's (this page takes it) or this page's; a lapsed one too when not strict, or
    for a command that takes none (VerbTable.unled).
    Whether a command it sent earlier may still run is `check_run`'s to say."""
    lease = live.lease
    if held_refusal(live, msg, names_hold(live, page), policy):
        return False
    if policy.key(msg) in policy.free or lease is None or lease.holder in (None, page):
        return True
    strict = STRICT_TAKEOVER if strict is None else strict
    return (not strict or _unled(live.lease, msg)) and _lapsed(lease)


def _supersedes(msg: dict) -> str:
    """ "mode idle" or "release" for a command that ends what the starts before it would begin (the host holds; the drives are let go); "" for any other."""
    if (msg["type"], msg.get("mode")) == ("mode", "idle"):
        return "mode idle"
    return "release" if (msg["type"], msg.get("action")) == ("power", "release") else ""


def stamp(live, msg: dict, page, epoch: int | None = None) -> None:
    """`page`'s command, admitted at the Stop count `epoch`, goes to the queue: the lease is the page's from now (`gives_lease`), the starts a `mode idle`
    or a Release supersedes are over, and the command gets its Work: whose it is and under which bench hold (its page may be gone when it is asked).
    Nothing but a Stop ends the Work of a free verb, or of a command that starts nothing and only ends something (VerbTable.only_ends). The server gives the
    page the lease only once the session has answered, and the command thread may be at the command before that."""
    drives = msg["type"] in live.policy.drives and msg["type"] != "power"  # (an Enable or a Release is not a start)
    msg[WORK] = work = Work(live.stops, epoch, page, names_hold(live, page), start=drives)
    if live.lease is None:
        return
    free = live.policy.key(msg) in live.policy.free
    if not free and gives_lease(live, msg, page):
        _takes(live, page)
        live.lease.take(page, msg)
    if why := _supersedes(msg):
        _end(live, lambda w: w.start, f"superseded by {why}")
    if not (free or _only_ends(live.lease, msg)):
        begin(live, work)


def check_run(live, msg: dict, page, policy) -> None:
    """Refused: why a command taken off the queue is not run. Its Work is over, its page left since it was sent (`stamp`), or somebody else holds the
    bench. One that starts nothing and only ends something (VerbTable.only_ends) is refused only while another page leads or somebody else holds the bench;
    a Stop always runs."""
    if policy.key(msg) in policy.stop_now:
        return
    live.work.check()
    if (lease := live.lease) is None or policy.key(msg) in policy.free:
        return
    holder = None if _unled(live.lease, msg) and _lapsed(lease) else lease.holder
    if (holder not in (None, page)) if _only_ends(live.lease, msg) else holder != page:
        how = "it left before this ran" if holder is None else "another page took the lease after this was sent"
        raise Refused(f"{msg['type']}: not run: page #{page} no longer leads: {how}")
    if why := held_refusal(live, msg, live.work.hold, policy):
        raise Refused(why)


def admit_common(table: VerbTable, live, msg, page, kind: str, policy: Policy, device: Device | None = None):
    """The checks a machine makes before its own, in one order: a JSON object with a string type (and action); a type the table has;
    the verb on this kind, and not a person's alone (`gui_only`); its bounds (VerbTable.check); `device` (the machine's own, e.g. an absent
    controller refuses the rows that need one); a claim takes the lease (admit_claim); the page must lead (leads).

    -> None: go on (the machine's own checks next). Else the verdict: False (refused: said to its page) or "claimed"."""
    k = msg.get("type") if isinstance(msg, dict) else None
    act = msg.get("action") if isinstance(msg, dict) else None
    if not isinstance(k, str) or not isinstance(act, (str, type(None))):
        what = type(msg).__name__ if not isinstance(msg, dict) else "an object without a string type and action"
        return _no(table, live, msg, page, kind, f"a command is a JSON object with a string type (and action), not {what}")
    if k not in table.message_types():
        return _no(table, live, msg, page, kind, f"unknown command {k!r}")
    v = table.find(msg)
    if why := (
        table.allowed(v, kind)
        or gui_refusal(live, msg, page)
        or (k == "claim" and v is None and f"claim: no action {act!r} (none, or take)")
    ):
        return _no(table, live, msg, page, kind, why)
    try:
        table.check(v, msg)
    except ValueError as e:
        return _no(table, live, msg, page, kind, str(e))
    if device is not None and (why := device(live, msg, v)):
        return _no(table, live, msg, page, kind, why)
    return _admit_driver(table, live, msg, page, kind, policy)


def _admit_driver(table: VerbTable, live, msg, page, kind: str, policy: Policy):
    """The end of admit_common, about who may drive: the bench's hold (`hold` takes it; a live one refuses others), then the lease."""
    k = msg["type"]
    if k == "hold":  # moves nothing either: whose the bench is (hwc.serve.control.bench)
        return _no(table, live, msg, page, kind, why) if (why := admit_hold(live, msg, page)) else "claimed"
    if why := held_refusal(live, msg, names_hold(live, page), policy):
        return _no(table, live, msg, page, kind, why)
    if (
        k == "claim"
    ):  # before the pause: a claim moves nothing; the hub gives the page the lease (hwc.serve.control.bench)
        return admit_claim(live, msg, page)
    if not leads(live, msg, page, policy):
        return _no(table, live, msg, page, kind, not_leading(live, msg))
    if policy.key(msg) not in policy.free:
        person_drives(live, page)
    return None


def _no(table: VerbTable, live, msg, page, kind: str, why: str) -> bool:
    """A refusal, said to its page (VerbTable.refusal: the one shape); False."""
    live._out(table.refusal(msg, why, page, kind))
    return False
