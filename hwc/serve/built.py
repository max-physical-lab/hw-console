"""Module files cached for good, per build: a page loads some two hundred modules, and asking the server about each (a 304 still costs a
round trip) is seconds on a slow link. A server that knows its build writes `/@<build>/` before its pages' module addresses; what is
asked under that prefix is the same route's answer, marked immutable, and every relative import inside stays under it. A new build is a
new address; the pages themselves are always asked again."""

from __future__ import annotations

import re

from aiohttp import web

_ADDRESS = re.compile(r"""((?:src|href)=")(?:\./|/(?!@|api/))|(": "|from ')/(?=hwc/|vendor/|three/)""")


def stamp(html: str, build: str) -> str:
    """The page's script, style and import-map addresses under the build's prefix (its data requests stay as they are)."""
    return _ADDRESS.sub(lambda m: f"{m[1] or m[2]}/@{build}/", html)


async def serve(request: web.Request) -> web.StreamResponse:
    """GET /@{build}/{tail}: what `/{tail}` answers; for good when {build} is this server's, else (a page from before a deploy) unmarked."""
    again = request.clone(rel_url="/" + request.match_info["tail"] + (f"?{request.query_string}" if request.query_string else ""))
    match = await request.app.router.resolve(again)
    if match.http_exception is not None:
        raise match.http_exception
    again._match_info = match
    match.add_app(request.app)
    match.freeze()
    response = await match.handler(again)
    if request.match_info["build"] == request.app[BUILD] and response.status == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["X-Immutable"] = "1"
    return response


BUILD = web.AppKey("hwc_build", str)


def add(app: web.Application, build: str) -> None:
    app[BUILD] = build
    app.router.add_get(r"/@{build:[\w.-]+}/{tail:.+}", serve)
