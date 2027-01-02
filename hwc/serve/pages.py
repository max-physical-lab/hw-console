"""A machine's own web directory on its server: the home page at `/`, every `<name>.html` stamped with the build that serves it (the page
loads itself again once its host runs another: hwc/web/shared/fresh.js), `assets/` and everything else gzipped (hwc.serve.gzipped)."""

from __future__ import annotations

from pathlib import Path

from aiohttp import web

from hwc.serve import gzipped


def add_pages(app: web.Application, web_dir: Path, *, home: str, build: str | None) -> None:
    """`home`: the path `/` leads to; `build`: the commit the server runs, None: unstamped. Add the machine's other routes first: the
    last one here takes every name."""

    async def index(_request: web.Request) -> web.Response:
        raise web.HTTPFound(home)

    async def page(request: web.Request) -> web.Response:
        # no validator, so a browser asks for all of it every time and never shows a page an older host stamped
        f = web_dir / f"{request.match_info['page']}.html"
        if not f.is_file():
            raise web.HTTPNotFound()
        stamp = f'<head>\n<meta name="build" content="{build}">' if build else "<head>"
        return web.Response(text=f.read_text(encoding="utf-8").replace("<head>", stamp, 1), content_type="text/html")

    app.router.add_get("/", index)
    app.router.add_get(r"/{page:[\w-]+}.html", page)
    app.router.add_get("/assets/{name:.+}", gzipped.handler(web_dir / "assets"))
    app.router.add_get("/{name:.+}", gzipped.handler(web_dir, min_size=1024, keep=16))  # JS/CSS/vendor (three: 2.3 MB → 0.47 MB)
