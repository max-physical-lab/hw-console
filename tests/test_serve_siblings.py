"""hwc.serve.access siblings: a page of one of the consumer's other servers on this host (the same host name, a listed port) is as this
server's own: its socket is let in, its GET and POST answers carry Access-Control-Allow-Origin and its preflight (OPTIONS for GET
or POST, a Content-Type header at most) is answered, so one page switches between machines without loading again and asks the one
it is on. Broken variants: another port, another host on a sibling's port, a default port, credentials in the Origin,
a malformed Origin and an unlisted server are refused; a refusal carries no CORS header; another method or header is not
approved by a preflight; an answer's own Vary is kept."""

from __future__ import annotations

import asyncio
from unittest import mock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from hwc.serve.access import ALLOW, REFUSED, Allow, sibling_cors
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


def test_the_cors_header_goes_on_a_siblings_get_and_post_answers_errors_included_not_refusals_and_keeps_its_vary():
    app = web.Application()
    app[ALLOW] = A

    def answer(status=200, origin=f"http://127.0.0.1:{SIB}", method="GET"):
        r = web.Response(status=status, headers={"Vary": "Accept-Encoding"})
        asyncio.run(sibling_cors(_req(origin, method=method, app=app), r))
        return r

    ok = answer()
    assert ok.headers["Access-Control-Allow-Origin"] == f"http://127.0.0.1:{SIB}"
    assert sorted(ok.headers.getall("Vary")) == ["Accept-Encoding", "Origin"]
    post = answer(method="POST")
    assert post.headers["Access-Control-Allow-Origin"] == f"http://127.0.0.1:{SIB}"
    assert sorted(post.headers.getall("Vary")) == ["Accept-Encoding", "Origin"]
    err = answer(status=400)  # the question's fault ({error}): the page reads it too
    assert err.headers["Access-Control-Allow-Origin"] == f"http://127.0.0.1:{SIB}"
    refused = web.Response(status=403, headers={"Vary": "Accept-Encoding"})
    r_req = _req(f"http://127.0.0.1:{SIB}", app=app)
    r_req[REFUSED] = True  # what the guard sets on a request it refuses
    asyncio.run(sibling_cors(r_req, refused))
    assert "Access-Control-Allow-Origin" not in refused.headers
    for r in (answer(method="DELETE"), answer(method="PUT"), answer(method="OPTIONS"),  # an OPTIONS that is no approved preflight
              answer(origin="http://127.0.0.1:8730"), answer(origin="http://127.0.0.1:9999"), answer(method="POST", origin="http://127.0.0.1:9999")):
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


SIB_ORIGIN = f"http://127.0.0.1:{SIB}"
PRE = {"Origin": SIB_ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"}


def _served(biped, hits):
    """A server with a consumer's POST route (the answers a sibling's page asks); `hits` counts the POSTs that reach it."""
    project, robot = biped
    app = make_app(Config(build=lambda emit: ToySession(project, robot, emit)), allow=Allow.parse("", siblings=[SIB]))

    async def place(request: web.Request) -> web.Response:
        hits.append(await request.json())
        return web.json_response({"ok": True})

    app.router.add_post("/api/place", place)
    return app


def test_a_siblings_post_is_preflighted_and_its_answer_is_readable(biped):
    hits: list = []

    async def go():
        async with TestClient(TestServer(_served(biped, hits))) as c:
            r = await c.options("/api/place", headers=PRE)
            assert r.status == 204 and r.headers["Access-Control-Allow-Origin"] == SIB_ORIGIN
            assert r.headers["Access-Control-Allow-Methods"] == "GET, POST" and r.headers["Access-Control-Allow-Headers"] == "Content-Type"
            assert "Origin" in r.headers.getall("Vary") and "Access-Control-Request-Headers" in r.headers.getone("Vary")
            assert hits == []  # a preflight reaches no handler
            r = await c.options("/api/place", headers={**PRE, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": ""})
            assert r.status == 204 and r.headers["Access-Control-Allow-Origin"] == SIB_ORIGIN
            r = await c.post("/api/place", json={"pose": 1}, headers={"Origin": SIB_ORIGIN})
            assert r.status == 200 and r.headers["Access-Control-Allow-Origin"] == SIB_ORIGIN and await r.json() == {"ok": True}
            assert hits == [{"pose": 1}]

    asyncio.run(go())


@pytest.mark.parametrize("headers", [
    {**PRE, "Origin": "http://127.0.0.1:9999"},  # an unlisted port
    {**PRE, "Origin": f"http://localhost:{SIB}"},  # a sibling's port under another host name
    {**PRE, "Origin": f"http://x@127.0.0.1:{SIB}"},  # credentials
    {**PRE, "Origin": "http://["},  # malformed
    {**PRE, "Origin": "null"},
])
def test_an_unlisted_origins_preflight_is_refused_and_carries_no_cors_header(biped, headers):
    async def go():
        async with TestClient(TestServer(_served(biped, []))) as c:
            r = await c.options("/api/place", headers=headers)
            assert r.status == 403 and not any(k.lower().startswith("access-control-") for k in r.headers)

    asyncio.run(go())


@pytest.mark.parametrize("headers", [
    {**PRE, "Access-Control-Request-Method": "DELETE"},
    {**PRE, "Access-Control-Request-Method": "PUT"},
    {**PRE, "Access-Control-Request-Method": "post"},  # methods are case-sensitive
    {k: v for k, v in PRE.items() if k != "Access-Control-Request-Method"},  # a plain OPTIONS, no preflight
    {**PRE, "Access-Control-Request-Headers": "content-type, x-lease"},  # a header it may not send
    {**PRE, "Access-Control-Request-Headers": "authorization"},
])
def test_a_siblings_preflight_for_another_method_or_header_is_not_approved(biped, headers):
    async def go():
        async with TestClient(TestServer(_served(biped, []))) as c:
            r = await c.options("/api/place", headers=headers)
            assert r.status >= 400 and not any(k.lower().startswith("access-control-") for k in r.headers)  # the route's own answer

    asyncio.run(go())


def test_its_own_page_and_a_script_get_no_preflight_answer(biped):
    async def go():
        async with TestClient(TestServer(_served(biped, []))) as c:
            for origin in ({"Origin": f"http://127.0.0.1:{c.port}"}, {}):
                r = await c.options("/api/place", headers={**PRE, **origin} if origin else {k: v for k, v in PRE.items() if k != "Origin"})
                assert r.status == 405 and not any(k.lower().startswith("access-control-") for k in r.headers)

    asyncio.run(go())


def test_a_siblings_error_answer_is_readable_and_a_refusal_of_its_page_is_not(biped):
    app = _served(biped, [])

    async def bad(request: web.Request) -> web.Response:
        return web.json_response({"error": "pose: want [x, y, z, roll, pitch, yaw]"}, status=400)

    app.router.add_post("/api/bad", bad)

    async def go():
        async with TestClient(TestServer(app)) as c:
            r = await c.post("/api/bad", json={}, headers={"Origin": SIB_ORIGIN})
            assert r.status == 400 and r.headers["Access-Control-Allow-Origin"] == SIB_ORIGIN and "pose" in (await r.json())["error"]
            r = await c.post("/api/nowhere", json={}, headers={"Origin": SIB_ORIGIN})
            assert r.status == 404 and r.headers["Access-Control-Allow-Origin"] == SIB_ORIGIN  # a route that is not there is the guard's pass too
            # the sibling's page, but a host name that is not this computer's: the guard refuses it, and says nothing to the page
            r = await c.post("/api/bad", json={}, headers={"Host": f"evil.example:{c.port}", "Origin": f"http://evil.example:{SIB}"})
            assert r.status == 403 and not any(k.lower().startswith("access-control-") for k in r.headers)

    asyncio.run(go())
