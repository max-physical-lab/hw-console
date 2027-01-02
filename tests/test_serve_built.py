"""hwc.serve.built: a deployed page's modules live under its build's prefix and are cached for good."""

from __future__ import annotations

import asyncio
from unittest.mock import Mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from hwc import serve
from hwc.serve import built, pages
from hwc.serve.access import Allow


def test_stamp_moves_module_addresses_only() -> None:
    html = '<link href="/hwc/look/a.css"><script src="./control/main.js"></script>{ "three": "/vendor/three.js", "hwc/": "/hwc/" }<a href="/api/x">'
    assert built.stamp(html, "abc") == (
        '<link href="/@abc/hwc/look/a.css"><script src="/@abc/control/main.js"></script>'
        '{ "three": "/@abc/vendor/three.js", "hwc/": "/@abc/hwc/" }<a href="/api/x">'
    )


def test_a_prefixed_module_is_the_same_file_marked_immutable(tmp_path) -> None:
    (tmp_path / "control.html").write_text('<head></head><script src="./m.js"></script>')
    (tmp_path / "m.js").write_text("export {};")

    async def ask() -> None:
        app = web.Application()
        serve.mount(app)
        pages.add_pages(app, tmp_path, home="/control.html", build="abc")
        async with TestClient(TestServer(app)) as client:
            page = await (await client.get("/control.html")).text()
            assert 'src="/@abc/m.js"' in page
            for path in ("/@abc/m.js", "/@abc/hwc/shell/embed.js"):
                got = await client.get(path)
                assert got.status == 200 and "immutable" in got.headers["Cache-Control"]
            old = await client.get("/@old/m.js")
            assert old.status == 200 and "immutable" not in old.headers.get("Cache-Control", "")
            assert "/@abc/hwc/shell/main.js" in await (await client.get("/")).text()

    asyncio.run(ask())


def test_an_old_page_address_opens_that_view_in_the_shell(tmp_path) -> None:
    (tmp_path / "script.html").write_text("<head></head>")
    (tmp_path / "agent.html").write_text("<head></head>")
    ops = {"hosts": {"h": {"ip": "100.64.0.1"}}, "services": {"sim": {"host": "h", "port": 1, "page": "/control.html", "views": {"motions": "/script.html"}}}}

    async def ask() -> None:
        app = web.Application()
        pages.add_pages(app, tmp_path, home="/control.html", build=None, ops=ops)
        async with TestClient(TestServer(app)) as client:
            old = await client.get("/script.html?play=a+b", allow_redirects=False)
            assert old.status == 302 and old.headers["Location"] == "/?view=motions&play=a+b"
            assert (await client.get("/script.html?embed=1", allow_redirects=False)).status == 200
            assert (await client.get("/agent.html", allow_redirects=False)).status == 200

    asyncio.run(ask())


def test_only_a_stop_may_come_from_another_hubs_page() -> None:
    allow = Allow.parse("100.64.0.0/10", "100.64.0.2")
    shell = {"Origin": "http://100.64.0.1:8000"}
    ask = lambda path, headers: allow.why(make_mocked_request("POST", path, {"Host": "100.64.0.2:9000", **headers}, transport=_peer("100.64.0.7")))
    assert ask("/api/stop", shell) is None
    assert ask("/api/power", shell) is not None
    assert ask("/api/stop", {"Origin": "http://evil.example"}) is not None


def _peer(address: str):
    transport = Mock()
    transport.get_extra_info.side_effect = lambda name, default=None: (address, 5000) if name == "peername" else default
    return transport
