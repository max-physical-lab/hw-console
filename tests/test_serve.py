"""hwc.serve.mount: the browser modules are served under the consumer's prefix, revalidated on every load; `hwc path`
names the same files for node and tsc."""

from __future__ import annotations

import asyncio
import subprocess
import sys
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from hwc import serve


def _get(prefix: str, *paths: str) -> list[tuple[int, str | None, bytes]]:
    async def run():
        app = web.Application()
        serve.mount(app, prefix)
        async with TestClient(TestServer(app)) as c:
            out = []
            for p in paths:
                r = await c.get(p)
                out.append((r.status, r.headers.get("Cache-Control"), await r.read()))
            return out

    return asyncio.run(run())


def test_modules_are_served_under_the_prefix_and_never_cached():
    (agent, boot, css, missing, escape) = _get("/hwc/", "/hwc/agent.js", "/hwc/shared/boot.js", "/hwc/look/tokens.css", "/hwc/nothing.js", "/hwc/../serve.py")
    for status, cache, body in (agent, boot, css):
        assert status == 200 and cache == "no-cache" and body
    assert b"startAgent" in agent[2] and b"export async function boot" in boot[2]
    assert missing[0] == 404
    assert escape[0] in (403, 404), "a path out of hwc/web/ must not be served"


def test_a_custom_prefix_and_a_bad_one():
    assert _get("/vendor/hwc/", "/vendor/hwc/shared/kin/fk.js")[0][0] == 200
    with pytest.raises(ValueError, match="must start and end with '/'"):
        serve.mount(web.Application(), "hwc")


def test_hwc_path_names_the_directory_and_the_resolver():
    def run(what: str) -> Path:
        out = subprocess.run([sys.executable, "-m", "hwc.cli", "path", what], capture_output=True, text=True, check=True)
        return Path(out.stdout.strip())

    web_dir = run("web")
    assert web_dir == serve.WEB and (web_dir / "agent.js").is_file()
    assert run("resolver") == web_dir / "node-resolve.mjs" and run("resolver").is_file()
