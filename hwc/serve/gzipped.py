"""Large build products served gzipped (a consumer's /assets/): a model.glb of 37 MB took 62 s over WiFi (600 kB/s);
gzipped 15.8 MB. Browsers take brotli (7.1 MB) only over https, and a tailnet page is plain http, so gzip.
`handler(root)` is a GET handler for a route `/assets/{name:.+}`.

Compressed on the first request in a worker thread (~1.3 s for model.glb)
and kept in memory per file, keyed on its mtime and size: a rebuilt asset
is recompressed on its next request, never served stale (a .gz on disk next
to it could be). The ETag is the content's own hash, so a browser that has
the file revalidates to a 304, also after a deploy that wrote the same bytes
again under a new time. X-Decoded-Length is the file's own
size: Content-Length counts the gzipped bytes, while a page reading the body
(hwc/web/shared/fetchbytes.js: its progress bar) is handed them decoded."""

from __future__ import annotations

import asyncio
import gzip
import hashlib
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
    cache: OrderedDict[Path, tuple[tuple[int, int], str, bytes]] = OrderedDict()

    async def get(request: web.Request) -> web.StreamResponse:
        try:
            path = (root / request.match_info["name"]).resolve()
            ok = path.is_relative_to(root) and path.is_file()
        except (ValueError, OSError):  # (a name no file can have: a null byte, an over-long part)
            ok = False
        if not ok:
            raise web.HTTPNotFound()
        st = path.stat()
        if st.st_size < min_size or "gzip" not in request.headers.get("Accept-Encoding", ""):
            return web.FileResponse(path)
        key = (st.st_mtime_ns, st.st_size)
        async with _locks.setdefault(path, asyncio.Lock()):  # one compression per file at a time
            hit = cache.get(path)
            if hit is None or hit[0] != key:
                hit = cache[path] = (key, *await asyncio.get_running_loop().run_in_executor(None, _gzip, path))
            cache.move_to_end(path)
            while keep is not None and len(cache) > keep:
                cache.popitem(last=False)
        headers = {"ETag": hit[1], "Vary": "Accept-Encoding", "X-Decoded-Length": str(st.st_size)}
        if request.headers.get("If-None-Match") == hit[1]:
            return web.Response(status=304, headers=headers)
        kind = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        return web.Response(body=hit[2], content_type=kind, headers=headers | {"Content-Encoding": "gzip"})

    return get


def _gzip(path: Path) -> tuple[str, bytes]:
    data = path.read_bytes()
    return f'"{hashlib.sha256(data).hexdigest()[:20]}-gz"', gzip.compress(data, compresslevel=LEVEL, mtime=0)
