"""The display model of a model GLB and its coarse preview (what hwc/web/shared/boot.js draws with `display`), made by display.mjs
(meshoptimizer: simplified within a bound in millimetres, packed with EXT_meshopt_compression). Needs node on PATH."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

from hwc.ops import durable

DISPLAY_MM = 0.15  # the display model's surface stays this close to the model's: under a quarter pixel with a half-metre machine in view
PREVIEW_MM = 8.0
HERE = Path(__file__).parent
MAKER = (HERE / "display.mjs", HERE / "pngsmall.mjs", *sorted((HERE / "web/vendor/meshoptimizer").glob("*.mjs")))
KEPT = 20  # baked models in the cache


def bake(model: Path, out: Path, preview: Path | None = None, *, error_mm: float = DISPLAY_MM, preview_mm: float = PREVIEW_MM) -> list[dict]:
    """Writes `out` (and `preview`) from `model`; one {file, triangles_before, triangles_after, bytes} per file written."""
    outs = [out, *([preview] if preview else [])]
    key = hashlib.sha256(json.dumps([error_mm, preview_mm, len(outs), *(hashlib.sha256(p.read_bytes()).hexdigest() for p in (model, *MAKER))]).encode()).hexdigest()
    cache = Path(os.environ.get("HWC_DISPLAY_CACHE", "~/.cache/hwc-display")).expanduser()
    entry = cache / key  # the same model baked by the same code is copied, not baked again: every release of a machine has a new directory
    report = entry / "report.json"
    if report.is_file():
        for i, path in enumerate(outs):
            shutil.copyfile(entry / str(i), path)
        entry.touch()
        return json.loads(report.read_text())
    args = [str(model), str(out), str(error_mm), *([str(preview), str(preview_mm)] if preview else [])]
    done = subprocess.run(["node", str(HERE / "display.mjs"), *args], capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError(f"display model of {model}: {done.stderr.strip() or f'node exited {done.returncode}'}")
    made = [json.loads(line) for line in done.stdout.splitlines()]
    entry.mkdir(parents=True, exist_ok=True)
    for i, path in enumerate(outs):
        durable.replace_file(entry / str(i), path.read_bytes(), fullsync=False)
    durable.replace_file(report, json.dumps(made).encode(), fullsync=False)  # last: an entry with a report is whole
    for old in sorted(cache.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)[KEPT:]:
        shutil.rmtree(old, ignore_errors=True)
    return made
