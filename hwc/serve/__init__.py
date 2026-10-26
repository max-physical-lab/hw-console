"""Serving hwc's browser modules: `mount(app, "/hwc/")` puts hwc/web/ (shared/, look/, agent.js, ...) under a prefix of the
consumer's aiohttp app, `Cache-Control: no-cache` like the consumer's own pages (the browser revalidates every file, so an
edited module is picked up on reload).

The consumer's HTML names the prefix in its importmap, next to three.js, which hwc ships neither of (a CDN or a local copy):

    <script type="importmap">{ "imports": { "three": "…", "three/addons/": "…", "hwc/": "/hwc/" } }</script>
    <link rel="stylesheet" href="/hwc/look/tokens.css">
    <script type="module">import { startAgent } from 'hwc/agent.js'; startAgent();</script>

Node (tests) and tsc see the same modules: `hwc path web` prints the directory, `hwc path resolver` the file for
`node --import`. Access control is the consumer's (its middleware sees these requests like any other).

This package imports nothing heavy: `hwc.serve.qos` (a worker process lowering its own priority) must not pay for aiohttp, so
`mount` imports it when called (hwc/serve/static.py)."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from aiohttp import web

WEB = Path(__file__).resolve().parent.parent / "web"


def mount(app: web.Application, prefix: str = "/hwc/") -> None:
    """Serve hwc/web/ at `prefix` (must start and end with /) on `app`."""
    from hwc.serve.static import mount as _mount

    _mount(app, prefix)
