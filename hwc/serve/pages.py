"""A machine's own web directory on its server: the app shell at `/` (hwc/web/shell, which shows this machine's `home` page and every
other machine's), every `<name>.html` with its module graph's preload links (hwc.serve.preload) and stamped with the build that serves it (the page
loads itself again once its host runs another: hwc/web/shared/fresh.js; its modules cached for that build: hwc.serve.built), `assets/` and everything else gzipped (hwc.serve.gzipped)."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from aiohttp import web

from hwc.serve import WEB, built, gzipped, hubs, preload


def views_by_page(ops: Mapping[str, Any]) -> dict[str, str]:
    """{page path: view name} of this table's hubs."""
    return {path: view for h in hubs.own_machine(ops)["hubs"] for view, path in h["views"].items()}


def add_pages(app: web.Application, web_dir: Path, *, home: str, build: str | None, ops: Mapping[str, Any] | None = None) -> None:
    """`home`: this machine's Control page; `build`: the commit the server runs, None: unstamped. `ops`: the machine's table; with it, the
    address of a page that is a view opens that view in the app shell (`?embed=1` asks for the bare page: the shell's frames, tests). Add
    the machine's other routes first: the last one here takes every name."""
    views = views_by_page(ops) if ops else {}

    shell = (WEB / "shell" / "index.html").read_text(encoding="utf-8").replace("<head>", f'<head>\n<meta name="home" content="{home}">', 1)
    trees = built.content_ids(web_dir) if build else {}
    shell = preload.add(shell, web_dir)  # its modules asked at once, not a level per round trip
    if build:
        built.add(app, build, trees)
        shell = built.stamp(shell, build, trees)

    async def index(_request: web.Request) -> web.Response:
        return web.Response(text=shell, content_type="text/html", headers={"Cache-Control": "no-cache"})

    linked: dict[str, str] = {}

    async def no_icon(_request: web.Request) -> web.Response:
        return web.Response(status=204)  # a browser asks every origin for one; the pages declare none

    async def page(request: web.Request) -> web.Response:
        # no validator, so a browser asks for all of it every time and never shows a page an older host stamped
        view = views.get(request.path)
        if view and "embed" not in request.query:
            raise web.HTTPFound("/?" + urlencode([("view", view), *request.query.items()]))
        f = web_dir / f"{request.match_info['page']}.html"
        if not f.is_file():
            raise web.HTTPNotFound()
        stamp = f'<head>\n<meta name="build" content="{build}">' if build else "<head>"
        name = f.name
        if name not in linked:
            linked[name] = preload.add(f.read_text(encoding="utf-8"), web_dir)  # once per host: a deploy starts another
        text = linked[name].replace("<head>", stamp, 1)
        return web.Response(text=built.stamp(text, build, trees) if build else text, content_type="text/html")

    app.router.add_get("/", index)
    app.router.add_get("/favicon.ico", no_icon)
    app.router.add_get(r"/{page:[\w-]+}.html", page)
    app.router.add_get("/assets/{name:.+}", gzipped.handler(web_dir / "assets"))
    app.router.add_get("/{name:.+}", gzipped.handler(web_dir, min_size=1024, keep=16))  # JS/CSS/vendor (three: 2.3 MB → 0.47 MB)
