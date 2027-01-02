"""The aiohttp side of hwc.serve.mount (kept out of hwc/serve/__init__.py: importing aiohttp costs a worker ~250 ms and ~25 MB)."""

from __future__ import annotations

from aiohttp import web

from hwc.serve import WEB, gzipped


def _no_cache(prefix: str):
    async def stamp(request: web.Request, response: web.StreamResponse) -> None:
        if request.path.startswith(prefix):
            response.headers["Cache-Control"] = "no-cache"

    return stamp


def mount(app: web.Application, prefix: str = "/hwc/") -> None:
    if not (prefix.startswith("/") and prefix.endswith("/")):
        raise ValueError(f"mount prefix must start and end with '/', got {prefix!r} (e.g. \"/hwc/\")")
    app.router.add_get(prefix + "{name:.+}", gzipped.handler(WEB, min_size=1024))  # (every module: a third of the bytes)
    app.on_response_prepare.append(_no_cache(prefix))
