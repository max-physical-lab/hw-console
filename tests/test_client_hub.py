"""The seam between a machine, hwc.serve.control and hwc.client: the two-axis machine of tests/toy_hub.py, served by the real app and driven over a
socket by its client, its command line and a hold keeper."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from collections.abc import Callable, Iterator

import pytest
from aiohttp import web

from hwc.client import keeper
from hwc.serve.app import HUB, Config, make_app
from hwc.serve.control import lease as leases
from hwc.serve.refused import Refused
from tests.toy_hub import KIND, ToyCli, ToyClient, ToyHub, holds_at
from tests.toy_verbs import TABLE


class Served:
    def __init__(self, url: str, app: web.Application):
        self.url, self.app = url, app

    @property
    def toy(self) -> ToyHub:
        live = self.app[HUB].live
        assert isinstance(live, ToyHub)
        return live


@pytest.fixture
def served(tmp_path, monkeypatch) -> Iterator[Served]:
    monkeypatch.delenv("TOY_HOLD", raising=False)
    holds = holds_at(tmp_path)
    monkeypatch.setattr(ToyClient, "holds", holds, raising=False)
    lease = leases.Lease(TABLE.policy_for(KIND), table=TABLE, holds=holds)
    app = make_app(Config(build=lambda emit: ToyHub(emit, lease), lease=lease), allow="")
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()

    async def up() -> tuple[web.AppRunner, int]:
        runner = web.AppRunner(app, shutdown_timeout=1.0)
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        return runner, runner.addresses[0][1]

    runner, port = asyncio.run_coroutine_threadsafe(up(), loop).result(10)
    try:
        yield Served(f"http://127.0.0.1:{port}", app)
    finally:
        asyncio.run_coroutine_threadsafe(runner.cleanup(), loop).result(10)
        loop.call_soon_threadsafe(loop.stop)
        thread.join(5)
        loop.close()


def until(pred: Callable[[], object], timeout: float = 5.0) -> None:
    end = time.monotonic() + timeout
    while not pred():
        assert time.monotonic() < end, "not in time"
        time.sleep(0.01)


def move(c: ToyClient, pan: float, tilt: float, speed: float = 1.0) -> None:
    c.command({"type": "move", "pan": pan, "tilt": tilt, "speed": speed})


def test_one_page_leads_a_stop_is_everybodys_and_a_lapsed_lease_is_taken_over(served, monkeypatch):
    monkeypatch.setattr(leases, "LEASE", 0.6)
    with ToyClient(served.url, who="a") as a, ToyClient(served.url, who="b") as b:
        a.claim()
        a.power("enable")
        move(a, 90, 45, speed=0.05)
        assert a.wait_for(lambda f: f["moving"])
        with pytest.raises(Refused, match=r"move.*has control|has control"):
            move(b, -10, 0)
        assert served.toy.target == [90.0, 45.0]
        b.power("stop")
        assert b.wait_for(lambda f: not f["moving"]) and served.toy.power == "stopped"
        with pytest.raises(Refused) as refused:
            b.take()
        assert refused.value.code == "take_gui_only"
        a.let_go()
        until(lambda: served.toy.lease.clock() - served.toy.lease.last > leases.LEASE)
        b.claim()
        assert b.frame(fresh=True)["driver"] == b.you
        with pytest.raises(Refused, match="has control"):
            move(a, 1, 1)


def test_a_command_still_queued_is_not_run_once_a_stop_came_or_its_page_left(served):
    with ToyClient(served.url, who="a") as a:
        a.claim()
        a.power("enable")
        served.toy.stuck.set()
        a.send({"type": "move", "pan": 30, "tilt": 10})
        until(lambda: served.toy.inbox.qsize() == 1)
        a.power("stop")
        assert any("came after it" in why for why in served.toy.refusals)
        served.toy.stuck.clear()
        until(served.toy.inbox.empty)
        served.toy.refusals.clear()
        a.power("enable")
        served.toy.stuck.set()
        a.send({"type": "move", "pan": 30, "tilt": 10})
        until(lambda: served.toy.inbox.qsize() == 1)
    until(lambda: served.toy.lease.holder is None)
    served.toy.stuck.clear()
    until(lambda: any("no longer leads" in why for why in served.toy.refusals))
    assert served.toy.target == [0.0, 0.0]


def test_a_read_is_answered_while_the_command_thread_is_stuck(served):
    with ToyClient(served.url) as c:
        served.toy.stuck.set()
        assert c.ask({"type": "pose"}, timeout=3) == {"q": [0.0, 0.0]}


def test_a_keeper_holds_the_bench_against_others_until_it_releases(served, monkeypatch):
    class Keeper(keeper.Keeper):
        def connect(self) -> ToyClient:
            return ToyClient(self.url, who=self.who)

    monkeypatch.setenv("TOY_HOLD", "window1")
    k = Keeper(served.url, "a test", "holder")
    k.take(0)
    monkeypatch.delenv("TOY_HOLD")
    with ToyClient(served.url, who="b") as b:
        with pytest.raises(Refused, match="held by holder"):
            b.claim()
        monkeypatch.setenv("TOY_HOLD", "window1")
        assert k.renew() and k.release()
        monkeypatch.delenv("TOY_HOLD")
        until(lambda: not b.frame(fresh=True)["lease"]["held"])
        b.claim()


def run(capsys, *argv: str) -> tuple[int, dict]:
    code = 0
    try:
        ToyCli().main(list(argv))
    except SystemExit as e:
        code = int(e.code or 0)
    return code, json.loads(capsys.readouterr().out.strip().splitlines()[-1])


def test_the_command_line_of_the_table_drives_the_machine(served, capsys):
    at = ("--hub", served.url)
    code, doc = run(capsys, *at, "move", "10", "5")
    assert (code, doc["ok"], doc["error"]["re"]) == (2, False, "move") and "power enable" in doc["error"]["message"]
    assert run(capsys, *at, "power", "enable")[0] == 0
    code, doc = run(capsys, *at, "move", "10", "-5")
    assert code == 0 and doc["ok"] and doc["state"]["power"] == "on"
    until(lambda: served.toy.q == [10.0, -5.0])
    code, doc = run(capsys, *at, "power", "stop")
    assert code == 0 and doc["state"]["power"] == "stopped"
    assert run(capsys, *at, "move", "999", "0")[0] == 64
