"""Module files cached for good, per build: a page loads some two hundred modules, and asking the server about each (a 304 still costs a
round trip) is seconds on a slow link. A server that knows its build writes `/@<build>/` before its pages' module addresses; what is
asked under that prefix is the same route's answer, marked immutable, and every relative import inside stays under it. A new build is a
new address; the pages themselves are always asked again. A vendor tree (three.js: hundreds of kB that no deploy changes) is prefixed
by the hash of its own content instead, so a deploy leaves it in the browser's cache."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from pathlib import Path

from aiohttp import web

_ADDRESS = re.compile(r"""((?:src|href)=")(?:\./|/(?!@|api/))|(": "|from ')/(?=hwc/|vendor/|three/)""")


VENDOR = ("vendor/", "three/")  # the trees of a web directory that are addressed by their content


def content_ids(web_dir: Path) -> dict[str, str]:
    """{vendor tree under `web_dir`: the hash of its files' names and bytes}."""
    ids = {}
    for tree in VENDOR:
        files = sorted(p for p in (web_dir / tree).rglob("*") if p.is_file())
        if files:
            h = hashlib.sha256()
            for f in files:
                h.update(f.relative_to(web_dir).as_posix().encode() + b"\0" + hashlib.sha256(f.read_bytes()).digest())
            ids[tree] = h.hexdigest()[:20]
    return ids


def stamp(html: str, build: str, trees: Mapping[str, str] = {}) -> str:
    """The page's script, style and import-map addresses under the build's prefix, a vendor tree's under its content's
    (`content_ids`); its data requests stay as they are."""

    def under(m: re.Match[str]) -> str:
        own = next((i for tree, i in trees.items() if m.string.startswith(tree, m.end())), build)
        return f"{m[1] or m[2]}/@{own}/"

    return _ADDRESS.sub(under, html)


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
    tail, asked = request.match_info["tail"], request.match_info["build"]
    own = next((i for tree, i in request.app[TREES].items() if tail.startswith(tree)), request.app[BUILD])
    if asked == own and response.status == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["X-Immutable"] = "1"
    return response


BUILD = web.AppKey("hwc_build", str)
TREES = web.AppKey("hwc_trees", dict)


def add(app: web.Application, build: str, trees: Mapping[str, str] = {}) -> None:
    app[BUILD], app[TREES] = build, dict(trees)
    app.router.add_get(r"/@{build:[\w.-]+}/{tail:.+}", serve)
