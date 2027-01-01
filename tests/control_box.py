"""A two-axis fake machine over hwc.serve.control: the real lease, hold, admission and Stop admission on the toy table; the drives are lists."""

from __future__ import annotations

from hwc.serve.control import admission, machine
from hwc.serve.control.hold import Holds
from hwc.serve.control.holdrecord import HoldWords
from hwc.serve.control.lease import Lease
from hwc.serve.control.stops import StopAdmission
from hwc.serve.control.work import Work
from tests.toy_verbs import TABLE

A, B = 1, 2  # two pages
WORDS = HoldWords(queue="queue for it", wider="a full hold", again=lambda h: f"take a new one, not {h}", ran_out="a hold ran out", connects="the keeper does")


class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


class Toy:
    """A `Machine`: what it was told, held and ended is recorded."""

    def __init__(self, state_dir, hub: str = ""):
        self.holds = Holds(lambda: state_dir, "TOY_HOLD", WORDS)
        self.policy = TABLE.policy_for("real")
        self.clock = Clock()
        self.lease = Lease(self.policy, self.clock, table=TABLE, holds=self.holds, hub=hub)
        self.said: list[dict] = []
        self.held: list[str] = []
        self.ended: list[str] = []
        self.pinned: str | None = None
        self.stops = StopAdmission(run=lambda msg: None, answer=lambda p, m, why: None, start=lambda fn: None)
        machine.check(self)

    @property
    def work(self) -> Work:
        return Work(self.stops)

    def _out(self, msg):
        self.said.append(msg)

    def run_command(self, page, msg):
        pass

    def hold(self, why):
        self.held.append(why)

    def end_motion(self, why, keep):
        self.ended.append(why)

    def pin_hold(self, why):
        self.pinned = why

    def unpin_hold(self, why):
        if self.pinned == why:
            self.pinned = None

    def page(self, page: int, hold: str | None = None, role: str = "agent"):
        self.lease.pages[page] = {"role": role, "who": None, "hold": hold}

    def send(self, msg: dict, page: int = A):
        """The admission as a machine makes it; None: it is queued (the lease is the page's)."""
        verdict = admission.admit_common(self, msg, page, "real")
        if verdict is None:
            admission.stamp(self, msg, page)
        return verdict

    def take_hold(self, hold_id: str, page: int = A):
        self.page(page, hold=hold_id)
        assert self.send({"type": "hold", "why": "a test"}, page) == "claimed"
