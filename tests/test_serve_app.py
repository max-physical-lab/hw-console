"""hwc.serve.app on a toy robot: a minimal Session (tests/toy_session.py) driving the biped through hwc.mj, a ws client that
checks hello and frames with hwc.wire.check and sends targets / scene / reset / pause, the lease between two pages, the
access guard, the unit pieces (inbox, lease, gate) with the hwc/1 policy."""

from __future__ import annotations

import asyncio
import json
import math
from collections.abc import Callable

import pytest
from aiohttp.test_utils import TestClient, TestServer

from hwc import wire
from hwc.serve import app as serve_app
from hwc.serve.app import HUB, Config, make_app, run_app
from hwc.serve.gate import Gate
from hwc.serve.inbox import CAP, Inbox, refusal
from hwc.serve.control.lease import LEASE, Lease
from hwc.serve.policy import hwc_policy
from tests.toy_session import ToySession


def serving(biped, **kw):
    project, robot = biped
    return make_app(Config(build=lambda emit: ToySession(project, robot, emit)), allow="", **kw), robot


async def msg(ws, want: Callable[[dict], bool] = lambda m: True, timeout: float = 10):
    """The next message that `want` accepts (others skipped: frames flow all the time)."""
    async with asyncio.timeout(timeout):
        while True:
            m = json.loads((await ws.receive()).data)
            if want(m):
                return m


def toy(app) -> ToySession:
    live = app[HUB].live
    assert isinstance(live, ToySession)
    return live


def ofType(t: str) -> Callable[[dict], bool]:
    return lambda m: m["type"] == t


def test_hello_frames_and_every_client_message_on_a_toy_robot(biped):
    app, robot = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            ws = await c.ws_connect("/ws")
            hello = await msg(ws, ofType("hello"))
            assert wire.check_hello(hello, robot) == [] and hello["you"] == 1 and hello["scene"] == "default"
            frame = await msg(ws, ofType("frame"))
            assert wire.check(hello, frame, robot) == []
            assert "base" in frame and math.isfinite(frame["t"])

            await ws.send_json({"type": "targets", "q": {"left_knee": 0.5}})  # a partial object leaves the others
            moved = await msg(ws, lambda m: m["type"] == "frame" and abs(m["q"][1] - 0.5) < 1e-3)
            assert wire.check(hello, moved, robot) == [] and moved["q"][0] != 0.5
            await ws.send_json({"type": "targets", "q": [0.1, 0.2, 0.3, 0.4]})
            await msg(ws, lambda m: m["type"] == "frame" and abs(m["q"][3] - 0.4) < 1e-3)
            await ws.send_json({"type": "targets", "q": [0.1]})  # the wrong length: refused, with the fix
            refused = await msg(ws, ofType("refused"))
            assert refused["re"] == "targets" and "joints" in refused["message"] and refused["to"] == 1

            await ws.send_json({"type": "reset"})
            await msg(ws, lambda m: m["type"] == "frame" and m["q"][1] == pytest.approx(robot["joints"][1]["home"], abs=1e-3))

            await ws.send_json({"type": "scene", "scene": "step"})  # a fresh hello with the new scene
            fresh = await msg(ws, lambda m: m["type"] == "hello" and m["scene"] == "step")
            assert wire.check_hello(fresh, robot) == [] and fresh["robot_hash"] == hello["robot_hash"]
            await ws.send_json({"type": "scene", "scene": "nowhere"})
            nope = await msg(ws, ofType("refused"))
            assert nope["re"] == "scene" and "step" in nope["message"]

            await ws.send_json({"type": "mode", "mode": "walk"})
            await msg(ws, lambda m: m["type"] == "frame" and m["mode"] == "walk")
            await ws.send_json({"type": "pause", "on": True})
            still = await msg(ws, lambda m: m["type"] == "frame" and m["paused"])
            assert wire.check_frame(still, robot) == []
            t = still["t"]
            await asyncio.sleep(0.3)
            assert abs(toy(app).scene.data.time - t) < 1e-4  # paused: no simulated time passes (t is the wire's, rounded to 1e-4)
            await ws.send_json({"type": "pause", "on": False})
            await msg(ws, lambda m: m["type"] == "frame" and not m["paused"] and m["t"] > t)

            await ws.send_str("not json")
            assert (await msg(ws, ofType("refused")))["message"].startswith("not JSON")
            await ws.close()
    asyncio.run(go())


def test_a_joining_page_sees_the_paused_frame_and_a_reload_finds_the_same_session(biped):
    app, robot = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            a = await c.ws_connect("/ws")
            await msg(a, ofType("hello"))
            await a.send_json({"type": "pause", "on": True})
            await msg(a, lambda m: m["type"] == "frame" and m["paused"])
            live = toy(app)
            await a.close()
            for _ in range(50):
                if not live.gate.watched:
                    break
                await asyncio.sleep(0.05)
            b = await c.ws_connect("/ws")  # a reload: the same machine, still paused, shown its last frame at once
            hello = await msg(b, ofType("hello"))
            assert app[HUB].live is live and hello["paused"] is True and hello["you"] == 2
            still = await msg(b)
            assert still["type"] == "frame" and still["paused"] and wire.check(hello, still, robot) == []
            await b.close()
    asyncio.run(go())


def test_one_page_drives_the_other_may_stop(biped):
    app, _ = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            a, b = await c.ws_connect("/ws"), await c.ws_connect("/ws")
            await msg(a, ofType("hello"))
            await msg(b, ofType("hello"))
            await a.send_json({"type": "mode", "mode": "walk"})
            await msg(a, lambda m: m["type"] == "frame" and m["mode"] == "walk")
            await b.send_json({"type": "targets", "q": [0, 0, 0, 0]})
            no = await msg(b, ofType("refused"))
            assert no["re"] == "targets" and "#1" in no["message"]  # whose it is
            await b.send_json({"type": "power", "action": "release"})  # a machine may fall when released: the holder's (hw-console#25)
            no = await msg(b, ofType("refused"))
            assert no["re"] == "power" and "#1" in no["message"] and toy(app).power == "on"
            await b.send_json({"type": "power", "action": "stop"})  # every page's
            await msg(b, lambda m: m["type"] == "frame")
            assert toy(app).power == "stopped"
            await a.close()
            await b.close()
    asyncio.run(go())


def test_the_guard_covers_the_socket_and_the_modules(biped):
    app, _ = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            for path in ("/ws", "/hwc/agent.js"):
                r = await c.get(path, headers={"Host": f"rebound.example:{c.port}"})
                assert r.status == 403 and "not this computer" in await r.text()
                r = await c.get(path, headers={"Origin": "http://evil.example"})
                assert r.status == 403
            r = await c.get("/hwc/shared/viewer.js")
            assert r.status == 200 and r.headers["Cache-Control"] == "no-cache"
            assert app[HUB].live is None  # refused requests built nothing
    asyncio.run(go())


def test_a_dead_session_is_replaced_and_the_server_going_closes_the_pages(biped):
    app, _ = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            ws = await c.ws_connect("/ws?progress=1")
            await msg(ws, ofType("hello"))
            first = toy(app)
            await ws.close()
            first.stop()  # its thread died
            ws = await c.ws_connect("/ws")
            await msg(ws, ofType("hello"))
            assert toy(app) is not first and toy(app).thread.is_alive()
            await app[HUB].going()
            async with asyncio.timeout(5):
                while (m := await ws.receive()).type.name == "TEXT":  # the frames already on their way
                    pass
            assert m.type.name in ("CLOSE", "CLOSING", "CLOSED")
    asyncio.run(go())


def test_a_fatal_session_whose_thread_is_still_ending_is_replaced_on_the_next_join(biped):
    """A session goes fatal on its own thread, which ends a moment later: a page joining in between must not be kept on the dead session
    (stewart-platform-2-0#1452: its hello refused, and the hub held it as live for good)."""
    app, _ = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            ws = await c.ws_connect("/ws")
            await msg(ws, ofType("hello"))
            first = toy(app)
            await ws.close()
            first.fatal = True  # died; its thread has not ended yet
            assert first.thread.is_alive()
            ws = await c.ws_connect("/ws")
            await msg(ws, ofType("hello"))
            assert toy(app) is not first and not first.thread.is_alive()
            await ws.close()
    asyncio.run(go())


def test_the_prewarm_builds_before_any_page_and_parks(biped):
    app, _ = serving(biped, prewarm=True)

    async def go():
        async with TestClient(TestServer(app)):
            for _ in range(100):
                if app[HUB].live is not None:
                    break
                await asyncio.sleep(0.05)
            live = toy(app)
            assert live is not None and not live.gate.watched and not live.gate.open
            t = live.scene.data.time
            await asyncio.sleep(0.2)
            assert live.scene.data.time == t  # nobody watches: no simulated time
    asyncio.run(go())


# ---- the pieces, with the hwc/1 policy ----

def test_a_stop_jumps_the_queue_and_a_targets_flood_coalesces():
    box = Inbox()
    box.put(1, {"type": "mode", "mode": "walk"})
    box.put(2, {"type": "timescale", "k": 2})
    dropped = box.put(3, {"type": "power", "action": "stop"})
    assert [(p, m["type"]) for p, m, _ in dropped] == [(1, "mode")] and "Stop came after" in dropped[0][2]
    assert [box.get()[1]["type"] for _ in range(box.qsize())] == ["power", "timescale"]
    for x in range(100):
        box.put(1, {"type": "targets", "q": [x]})
    assert box.qsize() == 1 and box.get()[1]["q"] == [99]
    for x in range(CAP):
        box.put(1, {"type": "timescale", "k": 1 + x})
    (p, m, why), = box.put(1, {"type": "reset"})
    assert p == 1 and "behind" in why
    assert refusal(m, why, 1) == {"type": "refused", "to": 1, "re": "reset", "message": why}


def test_lease_free_commands_and_a_silent_holder():
    now = [0.0]
    lease = Lease.without_table(hwc_policy(release_holds_pose=True), clock=lambda: now[0])
    go = {"type": "mode", "mode": "walk"}
    assert lease.refuses(1, go) is None
    lease.take(1, go)
    assert "#1" in (lease.refuses(2, {"type": "targets", "q": []}) or "")
    for free in ({"type": "power", "action": "stop"}, {"type": "power", "action": "release"}, {"type": "pause", "on": True}):
        assert lease.refuses(2, free) is None
        lease.take(2, free)
        assert lease.holder == 1  # free commands take nothing
    assert lease.refuses(2, {"type": "pause", "on": False}) is not None and lease.refuses(2, {"type": "power", "action": "enable"}) is not None
    assert lease.refuses(2, [1]) is None and lease.refuses(2, {"type": ["x"]}) is None  # not commands: the session refuses
    now[0] = LEASE + 0.1
    assert lease.refuses(2, go) is None
    lease.take(2, go)
    lease.leave(2)
    assert lease.holder is None


def test_gate_opens_only_watched_and_not_paused():
    g = Gate(watched=False)
    assert not g.open
    g.watch(True)
    assert g.open
    g.pause(True)
    assert not g.open
    v = g.version
    g.poke()
    assert g.version == v + 1
    g.close()
    assert g.open


def test_run_app_waits_the_configs_shutdown_not_the_modules(biped, monkeypatch):
    """run_app hands aiohttp the Config's shutdown (a consumer with its own value used to get SHUTDOWN or aiohttp's default)."""
    project, robot = biped
    seen: dict = {}
    monkeypatch.setattr(serve_app.web, "run_app", lambda app, **kw: seen.update(kw))
    mine = make_app(Config(build=lambda emit: ToySession(project, robot, emit), shutdown=2.5), allow="")
    run_app(mine, host="127.0.0.1", port=1)
    assert seen == {"shutdown_timeout": 2.5, "host": "127.0.0.1", "port": 1}
    seen.clear()
    run_app(mine, shutdown_timeout=9.0)
    assert seen == {"shutdown_timeout": 9.0}  # an explicit one wins
    assert mine[HUB].config.shutdown != serve_app.SHUTDOWN
