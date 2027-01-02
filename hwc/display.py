"""The display model of a model GLB and its coarse preview (what hwc/web/shared/boot.js draws with `display`), made by display.mjs
(meshoptimizer: simplified within a bound in millimetres, packed with EXT_meshopt_compression). Needs node on PATH."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

DISPLAY_MM = 0.15  # the display model's surface stays this close to the model's: under a quarter pixel with a half-metre machine in view
PREVIEW_MM = 8.0


def bake(model: Path, out: Path, preview: Path | None = None, *, error_mm: float = DISPLAY_MM, preview_mm: float = PREVIEW_MM) -> list[dict]:
    """Writes `out` (and `preview`) from `model`; one {file, triangles_before, triangles_after, bytes} per file written."""
    args = [str(model), str(out), str(error_mm), *([str(preview), str(preview_mm)] if preview else [])]
    done = subprocess.run(["node", str(Path(__file__).with_name("display.mjs")), *args], capture_output=True, text=True)
    if done.returncode:
        raise RuntimeError(f"display model of {model}: {done.stderr.strip() or f'node exited {done.returncode}'}")
    return [json.loads(line) for line in done.stdout.splitlines()]
