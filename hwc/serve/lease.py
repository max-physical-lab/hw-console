"""One controller at a time: the page whose commands drive the machine.

Every page may watch. The commands that move the machine or change the session for every page come from one page at a
time, the lease's holder: a page's such command takes the lease when nobody holds it, or when its holder has sent nothing
for LEASE s (a tab left open on another computer does not lock the machine out), and the lease is let go when its page
leaves. Only a command the session takes (Session.command returned True) takes or renews it: a page sending what the
session refuses cannot hold control, nor lock another page out with it. Some commands are every page's, whoever holds it
(`Policy.free`, and a Pause of `Policy.pausing`): an E-stop is never refused for want of the lease. Another page's command
while the lease is held is refused to it, saying whose it is and since when."""

from __future__ import annotations

import time

from hwc.serve.policy import HWC, Policy

LEASE = 5.0  # s of its holder's silence after which another page may take it


class Lease:
    def __init__(self, policy: Policy = HWC, clock=time.monotonic):
        self.policy, self.clock = policy, clock
        self.holder = None  # the page that has control, or nobody
        self.last = 0.0  # when its last command came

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
