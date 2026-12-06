"""hwc.serve.access siblings: a page of one of the consumer's other servers on this host (the same host name, a listed port) is as this
server's own: its socket is let in and its GET answers carry Access-Control-Allow-Origin, so one page switches between machines
without loading again. Broken variants: another port, another host on a sibling's port, and an unlisted server are refused."""

from __future__ import annotations

import asyncio

from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from hwc.serve.access import Allow
from hwc.serve.app import Config, make_app
from tests.toy_session import ToySession

SIB = 8731


def _req(origin: str | None, host: str = "127.0.0.1:8730"):
    headers = {"Host": host, **({"Origin": origin} if origin else {})}
    return make_mocked_request("GET", "/ws", headers=headers)


def test_a_sibling_port_on_the_same_host_is_own_and_nothing_else_is():
    a = Allow.parse("", siblings=[SIB])
    assert a.own(_req("http://127.0.0.1:8730")) and a.own(
        _req(f"http://127.0.0.1:{SIB}")
    )
    assert not a.own(_req("http://127.0.0.1:9999"))  # an unlisted port
    assert not a.own(
        _req(f"http://localhost:{SIB}")
    )  # a sibling's port under another host name
    assert not a.own(_req(None)) and not a.own(_req("http://127.0.0.1:notaport"))
    assert not Allow.parse("").own(
        _req(f"http://127.0.0.1:{SIB}")
    )  # no siblings: only its own
    assert "origin" not in (
        a.why(_req(f"http://127.0.0.1:{SIB}")) or ""
    )  # (a mocked request has no peer: only the origin rule is read here)
    assert "is not this server's" in (a.why(_req("http://127.0.0.1:9999")) or "")


def test_a_sibling_page_reads_the_answers_and_another_does_not(biped):
    project, robot = biped
    app = make_app(
        Config(build=lambda emit: ToySession(project, robot, emit)),
        allow=Allow.parse("", siblings=[SIB]),
    )

    async def go():
        async with TestClient(TestServer(app)) as c:
            r = await c.get(
                "/hwc/shared/viewer.js", headers={"Origin": f"http://127.0.0.1:{SIB}"}
            )
            assert (
                r.status == 200
                and r.headers["Access-Control-Allow-Origin"]
                == f"http://127.0.0.1:{SIB}"
            )
            r = await c.get(
                "/hwc/shared/viewer.js",
                headers={"Origin": f"http://127.0.0.1:{c.port}"},
            )
            assert (
                r.status == 200 and "Access-Control-Allow-Origin" not in r.headers
            )  # its own page: same origin, no header
            r = await c.get(
                "/hwc/shared/viewer.js", headers={"Origin": "http://127.0.0.1:9999"}
            )
            assert r.status == 403 and "Access-Control-Allow-Origin" not in r.headers

    asyncio.run(go())
