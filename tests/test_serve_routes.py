"""The route table is the one list of what is served (hwc.serve.routes), and a machine's pages carry the build that serves them."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from hwc.serve.machine.config import session_config
from hwc.serve.pages import add_pages
from hwc.serve.routes import Route, mount_names, serve_table

TABLE = (
    Route("/api/a", ("GET", "POST"), mount="a"),
    Route("/api/b", ("GET",), kinds=frozenset({"real"}), mount="b"),
    Route("/files/{name}", ("GET",), mount="files"),
)


async def answer(request: web.Request) -> web.Response:
    return web.json_response({"path": request.path})


def test_each_kind_is_served_its_own_rows_and_the_static_mounts_register_themselves():
    assert mount_names(TABLE, "emu") == ("a", "files")
    app, statics = web.Application(), []
    serve_table(app, TABLE, "emu", "ctx", {"a": lambda c: {("/api/a", "GET"): answer, ("/api/a", "POST"): answer}}, {"files": statics.append})
    assert statics == ["ctx"]
    assert sorted((r.method, r.resource.canonical) for r in app.router.routes() if r.resource and r.method != "HEAD") == [("GET", "/api/a"), ("POST", "/api/a")]


@pytest.mark.parametrize("handlers", [{("/api/a", "GET"): answer}, {("/api/a", "GET"): answer, ("/api/a", "POST"): answer, ("/api/x", "GET"): answer}])
def test_a_factory_that_differs_from_its_rows_is_refused(handlers):
    with pytest.raises(RuntimeError, match="mount 'a'"):
        serve_table(web.Application(), TABLE[:1], "emu", None, {"a": lambda c: handlers})


def test_pages_are_stamped_and_never_taken_from_a_cache(tmp_path: Path):
    (tmp_path / "control.html").write_text("<html><head><title>t</title></head></html>")

    async def go():
        app = web.Application()
        add_pages(app, tmp_path, home="/control.html", build="abc")
        async with TestClient(TestServer(app)) as c:
            shell = await (await c.get("/")).text()  # the app shell, told this machine's page
            assert '<meta name="home" content="/control.html">' in shell
            r = await c.get("/control.html")
            assert (await r.text()).count('<meta name="build" content="abc">') == 1 and "ETag" not in r.headers
            assert (await c.get("/nope.html")).status == 404

    asyncio.run(go())


def test_a_dead_session_is_not_rebuilt():
    class Dead:
        fatal = True

    config = session_config(lambda emit: Dead())  # type: ignore[arg-type, return-value]
    config.build(print)
    with pytest.raises(RuntimeError, match="restart the server"):
        config.build(print)
