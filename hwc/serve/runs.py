"""The recorded runs as a hub serves them: `/runs/index.json` and `/runs/<name>.json` (the replay page's), `/api/runs` (the routines page's
data view: this hub's catalogue) and the `runs` verb (`list`, `delete`).

The data view shows every hub's runs. Another hub may run on another computer, which a page may not read (hwc.serve.access), so the page asks its
own hub and that one asks the other, server to server: `/api/runs?hub=NAME` and `/runs/<name>.json?hub=NAME` hand on what the hub NAME of the
project's table says, read only."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Collection
from pathlib import Path
from urllib.parse import quote

import aiohttp
from aiohttp import web

from hwc import runs
from hwc.ops.config import load_ops
from hwc.serve import hubs

DOCUMENT_TIMEOUT_S = 20.0  # another hub's run document: megabytes over the network; its catalogue has hubs.TIMEOUT_S, as its state has
Ops = Callable[[], hubs.Ops]  # the project's table, read at each ask (the default: deploy/ops.json as `hwc ops` finds it)


async def _relay(ops: Ops, name: str, path: str, timeout_s: float) -> web.StreamResponse:
    """What the hub `name` answers to GET `path`; 404 for a name that is no hub of the table, 502 when it does not answer in `timeout_s`."""
    origin = next((r["origin"] for r in hubs.table(await asyncio.to_thread(ops)) if r["name"] == name), None)
    if origin is None:
        raise web.HTTPNotFound()
    try:
        async with aiohttp.ClientSession() as s, s.get(origin + path, timeout=aiohttp.ClientTimeout(total=timeout_s), allow_redirects=False) as r:
            if r.status != 200:
                return web.json_response({"error": f"{name}: HTTP {r.status}"}, status=502)
            body = await r.read()
    except (aiohttp.ClientError, TimeoutError):
        return web.json_response({"error": f"{name} did not answer"}, status=502)
    answer = web.Response(body=body, content_type="application/json")
    answer.enable_compression()
    return answer


def catalogue_handler(schema: str, kind: str, listing: Callable[[], list[dict]],
                      ops: Ops = load_ops) -> Callable[[web.Request], Awaitable[web.StreamResponse]]:
    """GET /api/runs: {schema, kind, runs}, `kind` the machine this hub serves; with `?hub=NAME`, that hub's answer."""

    async def serve(request: web.Request) -> web.StreamResponse:
        if name := request.query.get("hub"):
            return await _relay(ops, name, "/api/runs", hubs.TIMEOUT_S)
        rows = await asyncio.to_thread(listing)  # (a folder's worth of small files: not on the event loop)
        return web.json_response({"schema": schema, "kind": kind, "runs": rows})

    return serve


Send = Callable[[web.Request, Path], Awaitable[web.StreamResponse]]


async def _file(_request: web.Request, doc: Path) -> web.StreamResponse:
    return web.FileResponse(doc, headers={"Content-Type": "application/json"})


def files_handler(files: Callable[[], runs.Folder], index: Callable[[], list[dict]], send: Send = _file,
                  ops: Ops = load_ops) -> Callable[[web.Request], Awaitable[web.StreamResponse]]:
    """GET /runs/{name:.+}: the run list (made at each ask) and the run documents (`send`: how a hub sends one, compressed say); a document
    with `?hub=NAME` is that hub's."""

    async def serve(request: web.Request) -> web.StreamResponse:
        filename = request.match_info["name"]
        if filename == "index.json":
            return web.json_response(await asyncio.to_thread(index))
        if not filename.endswith(".json") or Path(filename).name != filename:
            raise web.HTTPNotFound()
        if name := request.query.get("hub"):
            return await _relay(ops, name, f"/runs/{quote(filename)}", DOCUMENT_TIMEOUT_S)
        doc = await asyncio.to_thread(lambda: files().document(filename.removesuffix(".json")))
        if not doc.is_file():
            raise web.HTTPNotFound()
        return await send(request, doc)

    return serve


def delete(msg: dict, *, busy: Collection[str], trash: Callable[[str], object]) -> str:
    """The `runs delete` verb's move: the run named to the trash (`trash`: hwc.runs.trash over the hub's folder); its name. A run being
    recorded or written is refused (ValueError), as is a name that is none."""
    name = msg.get("name")
    if not isinstance(name, str) or not runs.NAME.fullmatch(name):
        raise ValueError(f"runs delete: name {name!r}: a recording's name (letters, digits, '_', '.', '-')")
    if name in busy:
        raise ValueError(f"runs delete: {name} is being recorded or written")
    try:
        trash(name)
    except OSError as e:
        raise ValueError(f"runs delete: {e}") from e
    return name
