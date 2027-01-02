"""The recorded runs as a hub serves them: `/runs/index.json` and `/runs/<name>.json` (the replay page's), `/api/runs` (the routines page's
data view: this hub's catalogue, which a sibling hub's page may read too) and the `runs` verb (`list`, `delete`)."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Collection
from pathlib import Path

from aiohttp import web

from hwc import runs


def catalogue_handler(schema: str, kind: str, listing: Callable[[], list[dict]]) -> Callable[[web.Request], Awaitable[web.Response]]:
    """GET /api/runs: {schema, kind, runs}, `kind` the machine this hub serves."""

    async def serve(_request: web.Request) -> web.Response:
        rows = await asyncio.to_thread(listing)  # (a folder's worth of small files: not on the event loop)
        return web.json_response({"schema": schema, "kind": kind, "runs": rows})

    return serve


Send = Callable[[web.Request, Path], Awaitable[web.StreamResponse]]


async def _file(_request: web.Request, doc: Path) -> web.StreamResponse:
    return web.FileResponse(doc, headers={"Content-Type": "application/json"})


def files_handler(files: Callable[[], runs.Folder], index: Callable[[], list[dict]], send: Send = _file) -> Callable[[web.Request], Awaitable[web.StreamResponse]]:
    """GET /runs/{name:.+}: the run list (made at each ask) and the run documents (`send`: how a hub sends one, compressed say)."""

    async def serve(request: web.Request) -> web.StreamResponse:
        filename = request.match_info["name"]
        if filename == "index.json":
            return web.json_response(await asyncio.to_thread(index))
        if not filename.endswith(".json") or Path(filename).name != filename:
            raise web.HTTPNotFound()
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
