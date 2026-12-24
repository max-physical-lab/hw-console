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
from yarl import URL

from hwc import serve
from hwc.serve import qos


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
    (agent, boot, css, missing) = _get("/hwc/", "/hwc/agent.js", "/hwc/shared/boot.js", "/hwc/look/tokens.css", "/hwc/nothing.js")
    for status, cache, body in (agent, boot, css):
        assert status == 200 and cache == "no-cache" and body
    assert b"startAgent" in agent[2] and b"export async function boot" in boot[2]
    assert missing[0] == 404


# hwc/__init__.py and hwc/serve/__init__.py exist: each variant would answer 200 if the static handler let it out of hwc/web/.
# A client normalises "/hwc/../x" before sending, so these go over the wire as written (URL(encoded=True)).
ESCAPES = ["/hwc/%2e%2e/__init__.py", "/hwc/%2E%2E/__init__.py", "/hwc/..%2f__init__.py", "/hwc/%2e%2e%2f__init__.py",
           "/hwc/%252e%252e/__init__.py", "/hwc/%252e%252e%252f__init__.py", "/hwc/shared/..%2f..%2f__init__.py",
           "/hwc/shared/%2e%2e/%2e%2e/serve/__init__.py", "/hwc/..%5c__init__.py", "/hwc/%2e%2e%5c__init__.py",
           "/hwc/....//__init__.py", "/hwc//etc/passwd", "/hwc/%2fetc%2fpasswd", "/hwc/%00/agent.js"]


def test_a_path_out_of_hwc_web_is_never_served():
    async def run():
        app = web.Application()
        serve.mount(app, "/hwc/")
        async with TestClient(TestServer(app)) as c:
            assert (await c.get(URL("/hwc/agent.js", encoded=True))).status == 200  # the same route, the plain way
            return [(p, (r := await c.get(URL(p, encoded=True))).status, await r.read()) for p in ESCAPES]

    for path, status, body in asyncio.run(run()):
        assert status in (400, 403, 404), f"{path} answered {status}"
        assert b"startAgent" not in body and b"import " not in body and b"root:" not in body, f"{path} leaked a file"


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


def test_importing_qos_does_not_import_aiohttp():
    """A spawned worker imports hwc.serve.qos: the package must not drag aiohttp (~250 ms, ~25 MB) in with it."""
    code = "import sys, hwc.serve.qos, hwc.serve; assert 'aiohttp' not in sys.modules, 'aiohttp imported'; assert hwc.serve.WEB.is_dir()"
    subprocess.run([sys.executable, "-c", code], check=True)


def test_qos_states_the_priority_that_was_measured():
    """The module's words are what a design leans on: the class is 6 levels above batch work in a process without a UI, not 16 (hw-console#21)."""
    doc = " ".join((qos.__doc__ or "").split())
    assert "priority 37 against 31 for an ordinary process" in doc and "47" not in doc
