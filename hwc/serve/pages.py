"""A machine's own web directory on its server: the app shell at `/` (hwc/web/shell, which shows this machine's `home` page and every
other machine's), every `<name>.html` with its module graph's preload links (hwc.serve.preload) and stamped with the build that serves it (the page
loads itself again once its host runs another: hwc/web/shared/fresh.js; its modules cached for that build: hwc.serve.built), `assets/` and everything else gzipped (hwc.serve.gzipped)."""

from __future__ import annotations

from pathlib import Path

from aiohttp import web

from hwc.serve import WEB, built, gzipped, preload


def add_pages(app: web.Application, web_dir: Path, *, home: str, build: str | None) -> None:
    """`home`: this machine's Control page; `build`: the commit the server runs, None: unstamped. Add the machine's other routes first: the
    last one here takes every name."""

    shell = (WEB / "shell" / "index.html").read_text(encoding="utf-8").replace("<head>", f'<head>\n<meta name="home" content="{home}">', 1)
    if build:
        built.add(app, build)
        shell = built.stamp(shell, build)

    async def index(_request: web.Request) -> web.Response:
        return web.Response(text=shell, content_type="text/html", headers={"Cache-Control": "no-cache"})

    linked: dict[str, str] = {}

    async def page(request: web.Request) -> web.Response:
        # no validator, so a browser asks for all of it every time and never shows a page an older host stamped
        f = web_dir / f"{request.match_info['page']}.html"
        if not f.is_file():
            raise web.HTTPNotFound()
        stamp = f'<head>\n<meta name="build" content="{build}">' if build else "<head>"
        name = f.name
        if name not in linked:
            linked[name] = preload.add(f.read_text(encoding="utf-8"), web_dir)  # once per host: a deploy starts another
        text = linked[name].replace("<head>", stamp, 1)
        return web.Response(text=built.stamp(text, build) if build else text, content_type="text/html")

    app.router.add_get("/", index)
    app.router.add_get(r"/{page:[\w-]+}.html", page)
    app.router.add_get("/assets/{name:.+}", gzipped.handler(web_dir / "assets"))
    app.router.add_get("/{name:.+}", gzipped.handler(web_dir, min_size=1024, keep=16))  # JS/CSS/vendor (three: 2.3 MB → 0.47 MB)
