"""hwc.serve.policy: the hwc/1 command table for a machine declared to hold its pose when its motors are released (today's), and for any other
(hw-console#25): there a Release drives the machine. The lease and the queue read it; over a socket: tests/test_serve_app.py."""

from hwc.serve.inbox import Inbox
from hwc.serve.control.lease import Lease
from hwc.serve.policy import HWC, Policy, hwc_policy


def test_a_machine_declared_to_hold_its_pose_has_the_table_it_always_had():
    stops = frozenset({("power", "stop"), ("power", "release")})
    assert hwc_policy(release_holds_pose=True) == Policy(
        urgent=stops, coalesced=frozenset({"targets"}), drives=frozenset({"mode", "targets", "power", "reset", "scene"}), free=stops,
        pausing=frozenset({("pause", None)}), with_action=frozenset({"power"}))
    assert HWC == hwc_policy() == hwc_policy(release_holds_pose=False)  # not declared: it may fall


def test_a_release_of_a_machine_that_may_fall_is_the_holders_and_waits_its_turn():
    """hw-console#25: it neither passes another page's lease nor overtakes the move to a supported pose that was sent before it."""
    lease, box = Lease.without_table(), Inbox()
    rest, release, stop = {"type": "targets", "q": [0]}, {"type": "power", "action": "release"}, {"type": "power", "action": "stop"}
    assert lease.refuses(2, release) is None  # nobody has control: it takes it, as any command that drives
    lease.take(1, rest)
    assert "#1" in (lease.refuses(2, release) or "") and lease.refuses(1, release) is None and lease.refuses(2, stop) is None
    assert box.put(1, rest) == [] and box.put(1, release) == []
    assert [box.get()[1] for _ in range(box.qsize())] == [rest, release]
    box.put(1, release)
    assert [m for _, m, _ in box.put(2, stop)] == [release] and box.get()[1] == stop and box.empty()  # a Stop holds it: the release is moot
