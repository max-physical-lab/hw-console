"""Records the session's frames into a hwc.run/1 file and its directory index (the replay page's list)."""

from __future__ import annotations

import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from hwc import run, runindex

MAX_S = 600.0  # a forgotten recording stops growing here


class Recorder:
    def __init__(self, directory: Path, robot: Mapping[str, Any], fps: float):
        self.directory, self.robot, self.fps = directory, robot, fps
        self.rows: list[tuple[float, list, Any, dict]] | None = None
        if not (directory / "index.json").is_file():  # the replay page's list reads empty before the first recording, not 404
            directory.mkdir(parents=True, exist_ok=True)
            runindex.write_index(directory)

    @property
    def on(self) -> bool:
        return self.rows is not None

    def start(self) -> None:
        self.rows = []

    def add(self, t: float, state: Mapping[str, Any], extra: dict) -> None:
        if self.rows is not None and len(self.rows) < MAX_S * self.fps:
            self.rows.append((t, state["q"], state.get("base"), extra))

    def stop(self, *, scene: str = "default", meta: Mapping[str, Any] | None = None) -> str | None:
        """Writes what was recorded -> the run's name; None: nothing to write."""
        rows, self.rows = self.rows, None
        if not rows or len(rows) < 2:
            return None
        name = time.strftime("%Y%m%d-%H%M%S")
        t0 = rows[0][0]
        doc = run.make(
            self.robot, name=name, label=f"{time.strftime('%d %b %H:%M:%S')}  ({rows[-1][0] - t0:.0f} s)", fps=self.fps,
            t=[round(r[0] - t0, 4) for r in rows], q=[r[1] for r in rows],
            base=[r[2] for r in rows] if rows[0][2] is not None else None, scene=scene, meta=meta,
            extra={k: [r[3][k] for r in rows] for k in rows[0][3]},
        )
        self.directory.mkdir(parents=True, exist_ok=True)
        run.write(self.directory / f"{name}.json", doc, self.robot)
        runindex.write_index(self.directory)
        return name
