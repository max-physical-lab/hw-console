"""hwc.serve.machine.Live: the order a command goes in, through the toy machine of tests/toy_hub.py with two and with six axes. Each test is red
when the step it names is moved."""

from __future__ import annotations

import time
from collections.abc import Callable

import pytest

from hwc.serve.control import lease as leases
from tests.toy_hub import KIND, ToyHub, holds_at
from tests.toy_verbs import names, table

PAGE = 1
STOP = {"type": "power", "action": "stop", "ask": 1}  # (`ask`: the Stop is answered once it has run)


class Recorded(ToyHub):
    def __init__(self, lease: leases.Lease):
        self.said: list[dict] = []
        super().__init__(self.said.append, lease)


@pytest.fixture(params=[2, 6])
def hub(request, tmp_path, monkeypatch) -> Recorded:
    monkeypatch.delenv("TOY_HOLD", raising=False)
    rows = table(request.param)
    live = Recorded(leases.Lease(rows.policy_for(KIND), table=rows, holds=holds_at(tmp_path)))
    live.stops.queue.start_fn = lambda fn: (
        fn()
    )  # a Stop's run on the caller's thread: the order is what is asked
    return live


def send(live: ToyHub, msg: dict, page: int = PAGE) -> bool:
    taken = live.command(dict(msg), page)
    if taken:
        live.lease.take(page, msg)  # (what the app does with the answer)
    return taken


def enabled(live: ToyHub) -> None:
    send(live, {"type": "power", "action": "enable"})
    live.run_queued()


def move(live: ToyHub, degrees: float = 30.0) -> dict:
    return {"type": "move", **dict.fromkeys(names(len(live.q)), degrees)}


def test_every_axis_of_the_machine_moves(hub):
    enabled(hub)
    send(hub, move(hub))
    hub.run_queued()
    for _ in range(40):
        hub.frame()
    assert hub.q == [30.0] * len(hub.q)


def test_a_command_the_machine_refuses_never_reaches_the_stop_admission(hub):
    enabled(hub)
    assert not send(hub, move(hub, 999.0))
    assert hub.stops.admitted == {}


def test_a_command_is_stamped_before_the_command_thread_can_see_it(hub, monkeypatch):
    enabled(hub)
    hub.lease.leave(PAGE)
    put = hub.inbox.put

    def taken_at_once(page, msg):
        dropped = put(page, msg)
        hub.run_queued()
        return dropped

    monkeypatch.setattr(hub.inbox, "put", taken_at_once)
    send(hub, move(hub))
    assert hub.target == [30.0] * len(hub.q), hub.refusals


def test_a_stop_drops_what_waits_before_its_own_call_runs(hub: Recorded):
    enabled(hub)
    send(hub, move(hub))
    hub.said.clear()
    send(hub, STOP)
    kinds = [(m["type"], m.get("ok")) for m in hub.said]
    assert kinds.index(("refused", None)) < kinds.index(("power", True)), kinds


def test_a_stop_still_goes_when_telling_a_dropped_command_raises(hub, monkeypatch):
    enabled(hub)
    send(hub, move(hub))

    def gone(msg, why, page, code=None):
        raise OSError("socket gone")

    monkeypatch.setattr(hub, "refused", gone)
    send(hub, STOP)
    assert hub.power == "stopped" and not hub.stops.pending()


@pytest.mark.parametrize("action, restops, said", [("release", False, 2), ("enable", False, 2), ("enable", True, 1)])
def test_a_stop_that_came_during_a_power_action_is_said_again_after_it(
    hub, monkeypatch, action, restops, said
):
    enabled(hub)
    monkeypatch.setattr(hub, "restops_after_enable", restops)
    run = hub.run

    def during(page, msg):
        if msg.get("action") == action:
            send(hub, STOP, page=2)
        run(page, msg)

    monkeypatch.setattr(hub, "run", during)
    hub.powered.clear()
    send(hub, {"type": "power", "action": action})
    hub.run_queued()
    assert hub.powered.count("stop") == said, hub.powered
    if not restops:
        until(lambda: hub.power == "stopped")


def test_a_machine_that_does_not_say_who_restops_after_enable_does_not_start(tmp_path):
    class Silent(ToyHub):
        restops_after_enable = None  # type: ignore[assignment]

    with pytest.raises(TypeError, match="restops_after_enable"):
        rows = table(2)
        Silent(lambda m: None, leases.Lease(rows.policy_for(KIND), table=rows, holds=holds_at(tmp_path)))


def until(pred: Callable[[], object], timeout: float = 3.0) -> None:
    end = time.monotonic() + timeout
    while not pred():
        assert time.monotonic() < end, "not in time"
        time.sleep(0.01)


def test_the_watchdog_holds_a_motion_whose_page_left(hub):
    hub.start()
    try:
        send(hub, {"type": "power", "action": "enable"})
        until(lambda: hub.power == "on")
        send(hub, {**move(hub), "speed": 0.01})
        until(lambda: hub.target != hub.q)
        hub.lease.leave(PAGE)
        until(lambda: hub.target == hub.q)
    finally:
        hub.stop()
