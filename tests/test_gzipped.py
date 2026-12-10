"""hwc.serve.gzipped: keep bounds the per-handler cache (observed as recompressions) and bodies decode to the file's own bytes."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from hwc.serve import gzipped


async def _get_all(root: Path, names: list[str], **kw) -> list[bytes]:
    """Request each name (gzip accepted) once, in order; return the decoded bodies."""
    app = web.Application()
    app.router.add_get("/{name:.+}", gzipped.handler(root, **kw))
    bodies = []
    async with TestClient(TestServer(app)) as client:
        for n in names:
            r = await client.get(f"/{n}", headers={"Accept-Encoding": "gzip"})
            assert r.status == 200
            bodies.append(await r.read())  # the client has already undone Content-Encoding
    return bodies


def _files(root: Path) -> list[str]:
    names = [f"f{i}.bin" for i in range(4)]
    for i, n in enumerate(names):
        (root / n).write_bytes(bytes([i]) * 4096)
    return names


@pytest.mark.parametrize(("keep", "compressions"), [(None, 4), (2, 8)])
def test_keep_bounds_the_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, keep: int | None, compressions: int) -> None:
    names = _files(tmp_path)
    calls: list[Path] = []
    real = gzipped._gzip
    monkeypatch.setattr(gzipped, "_gzip", lambda p: (calls.append(p), real(p))[1])
    bodies = asyncio.run(_get_all(tmp_path, names * 2, min_size=1024, keep=keep))
    assert len(calls) == compressions  # 4 files cycled twice: unbounded compresses each once; keep=2 evicts before each reuse
    assert bodies == [(tmp_path / n).read_bytes() for n in names * 2]


def test_small_files_are_served_as_is(tmp_path: Path) -> None:
    (tmp_path / "s.txt").write_text("x")
    assert asyncio.run(_get_all(tmp_path, ["s.txt"], keep=2)) == [b"x"]
