"""Large build products served gzipped (a consumer's /assets/): a model.glb of 37 MB took 62 s over WiFi (600 kB/s);
gzipped 15.8 MB. Browsers take brotli (7.1 MB) only over https, and a tailnet page is plain http, so gzip.
`handler(root)` is a GET handler for a route `/assets/{name:.+}`.

Compressed on the first request in a worker thread (~1.3 s for model.glb)
and kept in memory per file, keyed on its mtime and size: a rebuilt asset
is recompressed on its next request, never served stale (a .gz on disk next
to it could be). The ETag is the same key, so a reload that has the file
revalidates to a 304 without sending it. X-Decoded-Length is the file's own
size: Content-Length counts the gzipped bytes, while a page reading the body
(hwc/web/shared/fetchbytes.js: its progress bar) is handed them decoded."""

from __future__ import annotations

import asyncio
import gzip
import mimetypes
from collections import OrderedDict
from pathlib import Path

from aiohttp import web

MIN_SIZE = 64 * 1024  # bytes: smaller files are not worth it
LEVEL = 6  # gzip level: 9 saves 2 % more for 3× the time

mimetypes.add_type("model/gltf-binary", ".glb")

_locks: dict[Path, asyncio.Lock] = {}


def handler(root: Path, *, min_size: int = MIN_SIZE, keep: int | None = None):
    """A GET handler for {name} under root: gzipped when at least min_size bytes and the client takes gzip, else as is.
    keep bounds the in-memory cache to that many files, the least recently served dropped first (None: unbounded);
    each handler owns its cache, so a folder of many large files (recorded runs) does not pin them all."""
    root = root.resolve()
    cache: OrderedDict[Path, tuple[tuple[int, int], bytes]] = OrderedDict()

    async def get(request: web.Request) -> web.StreamResponse:
        path = (root / request.match_info["name"]).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise web.HTTPNotFound()
        st = path.stat()
        if st.st_size < min_size or "gzip" not in request.headers.get("Accept-Encoding", ""):
            return web.FileResponse(path)
        key = (st.st_mtime_ns, st.st_size)
        etag = f'"{key[0]:x}-{key[1]:x}-gz"'
        headers = {"ETag": etag, "Vary": "Accept-Encoding", "X-Decoded-Length": str(st.st_size)}
        if request.headers.get("If-None-Match") == etag:
            return web.Response(status=304, headers=headers)
        async with _locks.setdefault(path, asyncio.Lock()):  # one compression per file at a time
            hit = cache.get(path)
            if hit is None or hit[0] != key:
                body = await asyncio.get_running_loop().run_in_executor(None, _gzip, path)
                hit = cache[path] = (key, body)
            cache.move_to_end(path)
            while keep is not None and len(cache) > keep:
                cache.popitem(last=False)
        kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        return web.Response(body=hit[1], content_type=kind,
                            headers=headers | {"Content-Encoding": "gzip"})

    return get


def _gzip(path: Path) -> bytes:
    return gzip.compress(path.read_bytes(), compresslevel=LEVEL, mtime=0)
