"""hwc.serve: a consumer's explicit takeover (Lease.hand) and its view of who each page is (Config.on_page)."""

from __future__ import annotations

import asyncio

from aiohttp.test_utils import TestClient, TestServer

from hwc.serve.app import Config, make_app
from hwc.serve.control.lease import Lease
from tests.test_serve_app import msg, ofType
from tests.toy_session import ToySession


def test_hand_gives_the_lease_now_even_from_a_live_holder():
    now = [0.0]
    lease = Lease.without_table(clock=lambda: now[0])
    go = {"type": "mode", "mode": "walk"}
    lease.take(1, go)
    now[0] = 1.0
    assert lease.refuses(2, go) is not None  # held and live
    lease.hand(2)
    assert lease.holder == 2 and lease.last == 1.0 and lease.refuses(1, go) is not None  # the old holder is the one refused now


def test_on_page_sees_each_join_with_its_request_and_each_leave(biped):
    project, robot = biped
    seen: list = []
    cfg = Config(build=lambda emit: ToySession(project, robot, emit),
                 on_page=lambda page, request: seen.append((page, None if request is None else request.headers.get("Origin"))))

    origin: list = []

    async def go():
        async with TestClient(TestServer(make_app(cfg, allow=""))) as c:
            origin.append(f"http://{c.host}:{c.port}")  # (the guard takes a same-origin page only)
            a = await c.ws_connect("/ws", headers={"Origin": origin[0]})
            await msg(a, ofType("hello"))
            b = await c.ws_connect("/ws")
            await msg(b, ofType("hello"))
            await a.close()
            await b.close()
            for _ in range(100):
                if len(seen) == 4:
                    break
                await asyncio.sleep(0.02)
    asyncio.run(go())
    assert seen[:2] == [(1, origin[0]), (2, None)] and sorted(seen[2:]) == [(1, None), (2, None)]
