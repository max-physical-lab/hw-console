"""hwc.serve.control on a two-axis machine (tests/control_box.py): each test guards one sequence."""

from __future__ import annotations

import threading

import pytest

from hwc.ops import durable
from hwc.serve.control import admission, bench, machine, reads
from hwc.serve.control.holdrecord import FILE
from hwc.serve.control.lease import LEASE, Lease, lease_frame
from hwc.serve.control.stops import StopAdmission
from hwc.serve.inbox import CAP, Inbox
from hwc.serve.refused import Refused
from tests.control_box import A, B, Toy

MOVE = {"type": "move", "pan": 10, "tilt": 0}


def test_one_page_drives_and_a_lapsed_lease_is_taken_by_a_claim_only(tmp_path):
    toy = Toy(tmp_path)
    assert toy.send(dict(MOVE)) is None
    assert toy.send(dict(MOVE), B) is False
    assert LEASE == 5.0  # the silence after which the machine may be taken: a number people rely on, not only a name
    toy.clock.t += LEASE + 0.1
    assert toy.send(dict(MOVE), B) is False and toy.send({"type": "claim"}, B) == "claimed"


def test_a_queued_command_does_not_run_once_another_page_has_the_lease(tmp_path):
    toy = Toy(tmp_path)
    queued = dict(MOVE)
    toy.send(queued)
    toy.clock.t += LEASE + 0.1
    toy.send({"type": "claim"}, B)
    toy.lease.take(B, {"type": "claim"})
    with pytest.raises(Refused, match="took the lease"):
        admission.check_run(toy, queued, A)


def test_a_drive_is_refused_while_a_stop_is_pending_and_one_admitted_before_it_is_void(tmp_path):
    toy = Toy(tmp_path)
    queued, stop = dict(MOVE), {"type": "power", "action": "stop"}
    toy.send(queued)
    work = queued[admission.WORK]
    assert toy.stops.admit(1, ("power", "stop"), True, stop, toy.policy.drives) is None
    assert toy.stops.tokens == 1 and toy.stops.admit(2, ("move", None), False, MOVE, toy.policy.drives) is not None
    assert work.over is not None


def test_a_hold_that_runs_out_holds_the_machine_and_a_hub_started_since_still_sees_it(tmp_path):
    toy = Toy(tmp_path)
    toy.take_hold("h1")
    bench.watch_hold(toy)
    (tmp_path / FILE).write_text((tmp_path / FILE).read_text().replace('"expires": ', '"expires": -'))
    again = Toy(tmp_path)  # (the hub was down while its holder vanished)
    bench.watch_hold(again)
    assert len(again.held) == 1 and again.pinned == again.holds.words.ran_out and again.lease.seen is not None and again.lease.seen.id is None


def test_a_watchdog_that_cannot_act_holds_the_machine_once(tmp_path, monkeypatch):
    toy = Toy(tmp_path)
    monkeypatch.setattr(toy.holds, "read", lambda *a: (_ for _ in ()).throw(RuntimeError("broken")))
    bench.watch_hold(toy)
    bench.watch_hold(toy)
    assert len(toy.held) == 1 and "broken" in toy.held[0]


def test_a_machine_that_lacks_a_member_does_not_start():
    class Half:
        lease = policy = stops = work = object()

        def hold(self, why):
            pass

    with pytest.raises(TypeError, match="end_motion"):
        machine.check(Half())


def test_a_machine_whose_lease_has_no_table_does_not_start(tmp_path):
    toy = Toy(tmp_path)
    toy.lease = Lease.without_table()
    with pytest.raises(TypeError, match="command table"):
        machine.check(toy)


def test_an_end_of_motion_that_fails_holds_at_once(tmp_path, monkeypatch):
    toy = Toy(tmp_path)
    toy.take_hold("h1")
    bench.watch_hold(toy)
    toy.holds.release(toy.holds.record_path(), "h1")
    monkeypatch.setattr(toy, "end_motion", lambda why, keep: (_ for _ in ()).throw(RuntimeError("runner gone")))
    bench.watch_hold(toy)
    assert len(toy.held) == 1 and "runner gone" in toy.held[0]


def test_a_full_queue_says_so_before_the_command_is_taken(tmp_path):
    box = Inbox(Toy(tmp_path).policy)
    for _ in range(CAP):
        assert box.put(A, dict(MOVE)) == []
    why = box.full(B, dict(MOVE))
    assert why is not None and box.full(B, {"type": "power", "action": "stop"}) is None
    assert box.put(B, dict(MOVE))[0][2] == why


def test_a_device_check_that_raises_does_not_keep_a_stop_from_the_machine(tmp_path):
    def broken(live, msg, row):
        raise RuntimeError("device gone")

    toy = Toy(tmp_path)
    assert admission.admit_common(toy, {"type": "power", "action": "stop"}, A, "real", broken) is None
    with pytest.raises(RuntimeError):
        admission.admit_common(toy, dict(MOVE), A, "real", broken)


def test_a_hold_without_why_is_a_refusal(tmp_path):
    toy = Toy(tmp_path)
    toy.page(A, hold="h1")
    assert toy.send({"type": "hold"}) is False and "why" in toy.said[-1]["message"]


def test_reads_past_the_bound_are_refused_not_queued(tmp_path, monkeypatch):
    gate, toy = threading.Event(), Toy(tmp_path)
    monkeypatch.setattr(toy, "run_command", lambda page, msg: gate.wait(10))
    try:
        for _ in range(reads.PENDING + 1):
            assert reads.offload(toy, {"type": "pose"}, A)
        assert [m["type"] for m in toy.said] == ["refused"]
    finally:
        gate.set()


def test_a_stop_sent_while_one_runs_runs_again_and_both_pages_are_answered(tmp_path):
    threads, ran, answered = [], [], []
    stop = {"type": "power", "action": "stop"}

    def run(msg):
        ran.append(msg)
        if len(ran) == 1:  # a second Stop, and a third that joins it, while the first runs
            for page in (B, 3):
                toy.stops.admit(page, "stop", True, stop, toy.policy.drives)
                toy.stops.submit_stop("stop", page, stop)
        return None

    toy = Toy(tmp_path)
    toy.stops = StopAdmission(run, lambda *a: None, threads.append, complete=lambda p, m: answered.append(p))
    toy.stops.admit(1, "stop", True, stop, toy.policy.drives)
    toy.stops.submit_stop("stop", A, stop)
    threads[0]()
    assert len(ran) == 2 and answered == [A, B, 3] and not toy.stops.pending()


def _refuses(*a):
    raise OSError(28, "No space left on device")


@pytest.mark.parametrize("next_hold", [None, "h2"], ids=["ran out", "changes hands"])
def test_a_disk_that_refuses_the_last_seen_hold_does_not_keep_its_end_from_being_judged(tmp_path, monkeypatch, next_hold):
    toy = Toy(tmp_path)
    toy.take_hold("h1")
    bench.watch_hold(toy)
    path = toy.holds.record_path()
    if next_hold is None:
        path.write_text(path.read_text().replace('"expires": ', '"expires": -'))
    else:
        toy.holds.release(path, "h1")
        toy.holds.take(path, next_hold, "me", "the next")
    monkeypatch.setattr(durable, "replace_file", _refuses)
    bench.watch_hold(toy)
    assert any("not on disk" in m["message"] for m in toy.said if m["type"] == "error")
    assert bool(toy.ended) == (next_hold is not None)  # (a hold that ran out is held and pinned, not ended by name)
    assert (toy.pinned, len(toy.held)) == ((toy.holds.words.ran_out, 1) if next_hold is None else (None, 0))


def test_a_broken_last_seen_record_pins_once_and_keeps_no_command_out(tmp_path):
    (tmp_path / "hold-seen.json").write_text("{broken")
    toy = Toy(tmp_path)
    toy.page(A)
    assert lease_frame(toy)["held"] and toy.send({"type": "claim"}) == "claimed"
    bench.watch_hold(toy)
    bench.watch_hold(toy)
    assert len(toy.held) == 1 and toy.pinned == toy.holds.words.ran_out and toy.lease.seen is not None and toy.lease.seen.id is None
    assert toy.send({"type": "power", "action": "release"}) is None


def test_a_hold_action_nobody_knows_takes_nothing(tmp_path):
    toy = Toy(tmp_path)
    toy.page(A, hold="h1")
    assert bench.admit_hold(toy, {"type": "hold", "action": "steal", "why": "x"}, A) == "hold: unknown action 'steal'"
    assert toy.holds.read(toy.holds.record_path()) is None
