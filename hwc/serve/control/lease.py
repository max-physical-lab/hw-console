"""The lease: one controller at a time. The page whose commands drive the machine, who each connection is, and what was asked for under it.

Every page may watch. The commands that move the machine or change the session for every page come from one page at a time, the lease's holder:
1. nobody holds it: any page's first lease command is taken, and the server gives that page the lease;
2. another page holds it and is live (its last taken command < LEASE s ago): refused, saying whose it is and since when;
3. a lapsed lease is taken over by `claim` only on a machine that admits through hwc.serve.control.admission;
4. Stops are every page's (`Policy.free`, and a Pause of `Policy.pausing`): never refused for want of the lease;
5. a page that closes lets it go;
6. a command that waited in the queue runs only if the page that sent it has held the lease ever since (admission.stamp, check_run).
Only a command the session takes (Session.command returned True) takes or renews it: a page sending what the session refuses cannot hold control,
nor lock another page out with it. `claim.take` is a person's two-step takeover from a page (`Lease.hand`), taken only from a GUI connection.
A connection is "gui" only when it says so (`?role=gui`) AND its Origin header is this server's own or a sibling hub's (hwc.serve.access
Allow.own); anything else is "agent". The threat model is misuse and unconsented automation, not a forged browser. `who` (<= 40 chars) is what a
claim calls itself: shown, never trusted. Above the lease is the bench hold (hwc.serve.control.bench)."""

from __future__ import annotations

import math
import threading
import time
import weakref
from collections.abc import Callable
from typing import Any

from hwc.serve.access import ALLOW
from hwc.serve.control.hold import Holds, LastSeen
from hwc.serve.control.work import Work
from hwc.serve.policy import HWC, Policy
from hwc.serve.refused import HOLD_ENDED
from hwc.serve.verbtable import VerbTable

LEASE = 5.0  # s of its holder's silence after which another page may take it
LEASE_RENEW_S = LEASE / 5  # s between a driving client's claims (hello.leaseRenewS)
WHO_MAX = 40
CLAIM_HOLD_S = 120.0  # s after the last taken command during which the deploy gate holds a restart (hw-console#14): a multi-step flow has gaps


class Lease:
    """`table`: the machine's verb rows (hwc.serve.verbtable.VerbTable), `holds`: its bench hold (hwc.serve.control.hold.Holds). A hub with
    no command table has the lease alone: `without_table`."""

    table: VerbTable | None = None
    holds: Holds | None = None
    seen: LastSeen | None = None

    def __init__(
        self, policy: Policy, clock=time.monotonic, *, table: VerbTable, holds: Holds, hub: str = "", fresh: bool = False
    ):
        """`hub`, `fresh`: which of the machine's hubs this is, and whether it starts as a new machine (Holds.last_seen)."""
        self._begin(policy, clock)
        self.table, self.holds = table, holds
        self.seen = holds.last_seen(hub, fresh)  # the bench hold last seen live (hwc.serve.control.bench watch_hold)
        self.guard_down = False  # the watchdog's pass failed and the machine was held for it

    @classmethod
    def without_table(cls, policy: Policy = HWC, clock=time.monotonic) -> Lease:
        """The lease alone: who leads, and what every page may send (`policy`). No hold, no scopes, no gui_only rows: the control layer
        (admission, bench) needs a table and does not work on it."""
        lease = cls.__new__(cls)
        lease._begin(policy, clock)
        return lease

    def _begin(self, policy: Policy, clock) -> None:
        self.policy, self.clock = policy, clock
        self.holder = None  # the page that has control, or nobody
        self.last = 0.0  # when its last command came
        self.pages: dict[int, dict] = {}  # page -> {"role", "who", "hold"}
        self.last_who: str | None = None  # the latest claim's: it outlives its page (a flow of one connection per step)
        self.used: tuple[str, float] | None = None  # (hold id, when its holder last sent a command)
        self.person_at = -math.inf  # when a person's page last claimed or commanded: `last` is an agent's too
        self.taken_over = False  # a person took over, until the next hold is taken: the record says so too, but not one a full disk refused
        self.unread = False  # the watchdog's last pass could not read the hold record: an unknown holder has the bench
        self.takes = 0  # how often somebody new took the machine (`turn`)
        self.works: weakref.WeakSet[Work] = weakref.WeakSet()  # whoever may still act on one keeps it alive
        self.works_lock = threading.Lock()  # of `works`

    def _free(self, msg) -> bool:
        if not isinstance(msg, dict):
            return True  # not a command at all: the session refuses it
        try:
            key = self.policy.key(msg)
            if key in self.policy.pausing:
                return msg.get("on") is True  # a Pause stops the machine; a Resume moves it
            return key in self.policy.free
        except TypeError:  # unhashable: refused by the session
            return True

    def refuses(self, page, msg) -> str | None:
        """Why `page`'s command is refused (another page has control), or None (it may go; `take` once taken)."""
        if self._free(msg):
            return None
        now = self.clock()
        if self.holder is None or self.holder == page or now - self.last > LEASE:
            return None
        return (f"another page (#{self.holder}) has control: its last command {now - self.last:.1f} s ago; "
                f"it is yours {LEASE - (now - self.last):.1f} s after its last, or when it closes (Stop and Pause "
                "are every page's)")

    def take(self, page, msg) -> None:
        """`page`'s command, let through by `refuses`, was taken by the session: the lease is its now."""
        if not self._free(msg):
            self.holder, self.last = page, self.clock()

    def hand(self, page) -> None:
        """The lease is `page`'s now, whoever held it and however recently (a consumer's explicit takeover, e.g. a person's
        two-step "take control" over a script's renewals; who may ask is the consumer's rule, not this module's)."""
        self.holder, self.last = page, self.clock()

    def leave(self, page) -> None:
        if self.holder == page:
            self.holder = None


def _info(lease: Lease, page) -> dict:
    return lease.pages.get(page, {})


def names_hold(live, page) -> str | None:
    """The bench hold this connection names (`?hold=<id>`), or None."""
    return _info(live.lease, page).get("hold")


def on_page(lease: Lease):
    """hwc Config.on_page for this lease: a page joined (its request) or left (None)."""

    def seen(page: int, request: Any) -> None:
        pages = lease.pages
        if request is None:
            pages.pop(page, None)
            return
        own = request.app[ALLOW].own(request)
        role = "gui" if request.query.get("role") == "gui" and own else "agent"
        pages[page] = {"role": role, "who": None, "hold": request.query.get("hold")}

    return seen


def role(live, page) -> str:
    """ "gui" or "agent" (a page this module never saw: an agent)."""
    return _info(live.lease, page).get("role", "agent")


def who(live, page) -> str | None:
    return _info(live.lease, page).get("who")


def by(live, page) -> dict:
    """Who asked, as the journal rows it (the machine's job journal): the page, its role and the name it claimed under; the hub's own (no page): role `host`."""
    if page is None:
        return {"page": None, "role": "host"}
    name = who(live, page)
    return {"page": page, "role": role(live, page), **({"who": name} if name else {})}


def owner_meta(live, page) -> dict:
    """The recording's `who` ({} when the page claimed under no name): who a run is found by."""
    name = who(live, page)
    return {"who": name} if name else {}


def gui_refusal(live, msg: dict, page) -> str | None:
    """Why a non-GUI connection may not send this (gui_only), or None."""
    v = live.lease.table.find(msg)
    if v is not None and v.gui_only and role(live, page) != "gui":
        return f"{v.action or v.type}_gui_only: {v.name} is a person's, from the playground (not an agent's)"
    return None


def _lapsed(lease: Lease) -> bool:
    return lease.clock() - lease.last > LEASE


def gives_lease(live, msg: dict, page) -> bool:
    """Whether `page`'s admitted command makes the lease the page's, or renews it: all do but one that takes none (VerbTable.unled) from a page without it."""
    return not live.lease.table.unled(msg) or live.lease.holder == page


def not_leading(live, msg: dict) -> str:
    if live.lease.holder is None:  # (only a hold refuses with nobody leading)
        return f"{msg.get('type')}: the bench is held by another"
    h = live.lease.holder
    w = who(live, h)
    return f"{msg.get('type')}: page #{h}{f' ({w})' if w else ''} has control: claim to take it when it lapses"


def driver(live):
    """frame.driver: the page that holds the lease (None: nobody)."""
    return live.lease.holder


def lease_frame(live) -> dict:
    """frame.lease: {holder, who, ttl, held} (ttl: s until it lapses; None values with no holder; held: the watchdog's last pass saw a hold on the
    bench, or a record of one it could not read, so whoever leads, a connection that does not name it is refused (`held_refusal`) and only `claim.take` ends it)."""
    lease = live.lease
    held = lease.seen.id is not None or lease.unread
    if lease.holder is None:
        return {"holder": None, "who": None, "ttl": None, "held": held}
    return {
        "holder": lease.holder,
        "who": who(live, lease.holder),
        "ttl": round(max(0.0, LEASE - (lease.clock() - lease.last)), 2),
        "held": held,
    }


def begin(live, work: Work) -> Work:
    """`work` can be ended from now on (`_end`)."""
    bench = live.lease
    with bench.works_lock:
        bench.works.add(work)
    return work


def _end(live, which: Callable[[Work], bool], why: str, code: str | None = None) -> None:
    bench = live.lease
    with bench.works_lock:
        ended = [w for w in bench.works if which(w)]
    for w in ended:
        w.end(why, code)


def _end_under(live, hold: str, why: str) -> None:
    """The bench hold `hold` is over: so is what was asked for under it, and the hub's own under none, which goes on past nobody's window."""
    _end(live, lambda w: w.hold == hold or (w.page, w.hold) == (None, None), why, HOLD_ENDED)


def _takes(live, page) -> None:
    """The lease is about to be `page`'s. Unless it is and has not lapsed, what other pages asked for is over, for good: one that gets the lease back
    before its start is installed was told meanwhile that another leads. A bench hold's connections, one after the other, are one holder's."""
    if live.lease.holder != page or _lapsed(live.lease):
        if (held := live.lease.seen.id) is None or held != names_hold(live, page):
            live.lease.takes += 1
        _end(live, lambda w: w.page not in (None, page), "another page took the lease")


def turn(live) -> tuple[int, int]:
    """Whose turn it is at the machine: another one once somebody new takes the lease or the bench, or a Stop comes."""
    return live.lease.takes, live.stops.epoch
