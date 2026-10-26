"""Serving hwc's browser modules: `mount(app, "/hwc/")` puts hwc/web/ (shared/, look/, agent.js, ...) under a prefix of the
consumer's aiohttp app, `Cache-Control: no-cache` like the consumer's own pages (the browser revalidates every file, so an
edited module is picked up on reload).

The consumer's HTML names the prefix in its importmap, next to three.js, which hwc ships neither of (a CDN or a local copy):

    <script type="importmap">{ "imports": { "three": "…", "three/addons/": "…", "hwc/": "/hwc/" } }</script>
    <link rel="stylesheet" href="/hwc/look/tokens.css">
    <script type="module">import { startAgent } from 'hwc/agent.js'; startAgent();</script>

Node (tests) and tsc see the same modules: `hwc path web` prints the directory, `hwc path resolver` the file for
`node --import`. Access control is the consumer's (its middleware sees these requests like any other)."""

from __future__ import annotations

from pathlib import Path

from aiohttp import web

WEB = Path(__file__).resolve().parent.parent / "web"


def _no_cache(prefix: str):
    async def stamp(request: web.Request, response: web.StreamResponse) -> None:
        if request.path.startswith(prefix):
            response.headers["Cache-Control"] = "no-cache"

    return stamp


def mount(app: web.Application, prefix: str = "/hwc/") -> None:
    """Serve hwc/web/ at `prefix` (must start and end with /) on `app`."""
    if not (prefix.startswith("/") and prefix.endswith("/")):
        raise ValueError(f"mount prefix must start and end with '/', got {prefix!r} (e.g. \"/hwc/\")")
    app.router.add_static(prefix, WEB, follow_symlinks=False)
    app.on_response_prepare.append(_no_cache(prefix))
