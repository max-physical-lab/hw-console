"""hwc.serve.access siblings: a page of one of the consumer's other servers on this host (the same host name, a listed port) is as this
server's own: its socket is let in and its GET answers carry Access-Control-Allow-Origin, so one page switches between machines
without loading again. Broken variants: another port, another host on a sibling's port, a default port, credentials in the Origin,
a malformed Origin and an unlisted server are refused; a refusal carries no CORS header; an answer's own Vary is kept."""

from __future__ import annotations

import asyncio
from unittest import mock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from hwc.serve.access import ALLOW, Allow, sibling_cors
from hwc.serve.app import Config, make_app
from tests.toy_session import ToySession

SIB = 8731


def _req(origin: str | None, host: str = "127.0.0.1:8730", method: str = "GET", app=None):
    """A request from this computer (a loopback peer), so why() reads every rule, the Origin's included."""
    transport = mock.Mock()
    transport.get_extra_info.side_effect = lambda k, d=None: ("127.0.0.1", 50000) if k == "peername" else d
    headers = {"Host": host, **({"Origin": origin} if origin else {})}
    return make_mocked_request(method, "/ws", headers=headers, transport=transport, app=app)


A = Allow.parse("", siblings=[SIB])


@pytest.mark.parametrize("origin", ["http://127.0.0.1:8730", f"http://127.0.0.1:{SIB}"])
def test_its_own_and_a_siblings_page_are_let_in(origin):
    assert A.own(_req(origin)) and A.why(_req(origin)) is None


@pytest.mark.parametrize("origin", [
    "http://127.0.0.1:9999",  # an unlisted port
    f"http://localhost:{SIB}",  # a sibling's port under another host name
    "http://127.0.0.1",  # the default port
    f"http://x@127.0.0.1:{SIB}",  # credentials: no browser sends them
    "http://[",  # malformed: refused, not a 500
    "null",
])
def test_anything_else_is_not_own_and_is_refused(origin):
    assert not A.own(_req(origin))
    assert "is not this server's" in (A.why(_req(origin)) or "")


def test_no_siblings_only_its_own_and_no_origin_is_no_page():
    assert not Allow.parse("").own(_req(f"http://127.0.0.1:{SIB}"))
    assert not A.own(_req(None)) and A.why(_req(None)) is None  # a script (no Origin) is let in, but is no page


def test_an_allow_carries_its_bound_address():
    assert Allow.of(A, None, "ignored") is A
    assert Allow.of(None, "10.0.0.1", "", "h").bound == "10.0.0.1"
    with pytest.raises(ValueError, match="carries its bound address"):
        Allow.of(A, "10.0.0.1", None)


def test_the_cors_header_goes_on_a_siblings_get_answer_only_and_keeps_its_vary():
    app = web.Application()
    app[ALLOW] = A

    def answer(status=200, origin=f"http://127.0.0.1:{SIB}", method="GET"):
        r = web.Response(status=status, headers={"Vary": "Accept-Encoding"})
        asyncio.run(sibling_cors(_req(origin, method=method, app=app), r))
        return r

    ok = answer()
    assert ok.headers["Access-Control-Allow-Origin"] == f"http://127.0.0.1:{SIB}"
    assert sorted(ok.headers.getall("Vary")) == ["Accept-Encoding", "Origin"]
    for r in (answer(status=403), answer(method="POST"), answer(origin="http://127.0.0.1:8730"), answer(origin="http://127.0.0.1:9999")):
        assert "Access-Control-Allow-Origin" not in r.headers and r.headers.getall("Vary") == ["Accept-Encoding"]


def test_a_sibling_page_reads_the_answers_and_another_does_not(biped):
    project, robot = biped
    app = make_app(Config(build=lambda emit: ToySession(project, robot, emit)), allow=Allow.parse("", siblings=[SIB]))

    async def go():
        async with TestClient(TestServer(app)) as c:
            r = await c.get("/hwc/shared/viewer.js", headers={"Origin": f"http://127.0.0.1:{SIB}"})
            assert r.status == 200 and r.headers["Access-Control-Allow-Origin"] == f"http://127.0.0.1:{SIB}"
            r = await c.get("/hwc/shared/viewer.js", headers={"Origin": f"http://127.0.0.1:{c.port}"})
            assert r.status == 200 and "Access-Control-Allow-Origin" not in r.headers  # its own page: same origin, no header
            r = await c.get("/hwc/shared/viewer.js", headers={"Origin": "http://127.0.0.1:9999"})
            assert r.status == 403 and "Access-Control-Allow-Origin" not in r.headers

    asyncio.run(go())
