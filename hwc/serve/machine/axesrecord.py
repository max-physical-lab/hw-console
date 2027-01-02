"""The recording of a run on an axes machine (hwc.serve.machine.axes): the runner's ticks are tapped while it runs, and when it is over the
bundle is written on a thread of its own (hwc.runs): the tape (`hwc.tape/1`, every tick, unrounded), the replay page's document (hwc.run/1,
the angles read, at FPS) and the manifest. Pages are told `ended` as the tap comes off and `recorded` when the files are there.
Angles are the wire's: radians from the machine's zero, one a drive, which are robot.json's first joints."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, cast

import numpy as np

from hwc import run as hwcrun
from hwc import runs
from hwc.ops.jsonlog import event
from hwc.serve.machine.record import RunnerTap
from hwc.serve.machine.runner import Runner
from hwc.tape import mcap, names
from hwc.tape.fields import Field, tick_sources
from hwc.tape.jsonsafe import json_safe
from hwc.tape.ticks import TickLog, tick_line

SCHEMA, BUNDLE = "hwc.tape/1", "hwc.bundle/1"
FPS = 100.0  # the replay document's sample rate (the tape keeps every tick)
_LOG = logging.getLogger(__name__)


def layout(axes: Sequence[str]) -> mcap.Layout:
    """The container of an axes machine whose drives are named `axes`, in the wire's order."""
    n = len(axes)
    setpoint = Field("setpoint", (n,), "deg", f"{', '.join(axes)} (commanded)")
    return mcap.Layout("hwc.tape", "hwc hwc.serve.machine.axesrecord", "hwc", tick_sources(n, "axis", setpoint))


def stamp_name(kind: str, what: str) -> str:
    return f"{kind}-{what}-{time.strftime('%m%d-%H%M%S')}"


class _Run:
    def __init__(self, name: str, what: str, n: int, zero: np.ndarray) -> None:
        self.name, self.what, self.zero = name, what, zero
        self.ticks, self.tap = TickLog(n), RunnerTap()


class AxesRecorder:
    """One hub's recordings, one at a time. `out(msg)` to the pages; `machine`: what the runs are of ("sim:name"); `robot`: the robot.json
    the documents are written for."""

    def __init__(self, files: runs.Folder, out: Callable[[dict], None], *, axes: Sequence[str], machine: str, robot: Path, git: str | None = None):
        self.files, self.out, self.axes, self.machine, self.robot, self.git = files, out, tuple(axes), machine, Path(robot), git
        self.layout = layout(axes)
        self._run: _Run | None = None
        self._saving: dict[str, threading.Thread] = {}

    def busy(self) -> set[str]:
        """The names being recorded or written."""
        return {*self._saving, *([self._run.name] if self._run else [])}

    def recording(self) -> str | None:
        return None if self._run is None else self._run.name

    def start(self, what: str, runner: Runner, zero: np.ndarray) -> str:
        """Tap `runner` for a run of `what` (a routine's name); `zero`: the drive angles (rad) that are the wire's 0. The recording's name."""
        self.end("replaced")
        name = base = stamp_name(self.machine.partition(":")[0], what)[:60]
        k = 1
        while name in self.busy() or self.files.tape(name).exists() or self.files.document(name).exists():
            k += 1
            name = f"{base}-{k}"
        run = _Run(name, what, len(self.axes), np.array(zero, float))
        run.tap.on(runner, None, run.ticks)
        self._run = run
        return name

    def end(self, ended: str) -> None:
        """The run under way is over (`ended`: "done", "stopped", or why not): off the runner, and its files are written."""
        run, self._run = self._run, None
        if run is None:
            return
        with run.tap.lock():
            run.tap.release()
        loop = run.tap.loop()
        self.out({"type": "ended", "name": run.name, "ended": ended})
        thread = threading.Thread(target=self._save, args=(run, ended, loop), name="run-save")
        self._saving[run.name] = thread
        thread.start()

    def close(self) -> None:
        """The hub ends: the run under way is kept, and every file is written before this returns."""
        self.end("the hub closed")
        for thread in list(self._saving.values()):
            thread.join()

    def _save(self, run: _Run, ended: str, loop: dict | None) -> None:
        try:
            self.write(run, ended, loop)
            self.out({"type": "recorded", "name": run.name})
        except Exception as e:
            event(_LOG, logging.ERROR, "run_not_written", f"run {run.name}: not written ({type(e).__name__}: {e})")
            self.out({"type": "error", "message": f"The run {run.name} was not saved ({e})"})
        finally:
            self._saving.pop(run.name, None)

    def write(self, run: _Run, ended: str, loop: dict | None) -> Path:
        """The bundle's three files; the document's path."""
        if not run.ticks.spaced():
            raise ValueError("it ran too briefly to hold two samples")
        a = cast("dict[str, np.ndarray]", run.ticks.arrays())  # two ticks: no column is empty
        label = f"{self.machine} · {run.what}"
        header = {"kind": "header", "schema": SCHEMA, "run_kind": "script", "name": run.name, "label": label, "machine": self.machine,
                  "git": self.git, "channels": {"tick": [f.channel() for f in self.layout.ticks.fields]}, "zero_rad": run.zero.tolist()}
        end = {"kind": "end", "ended": ended, "loop": loop, "ticks": len(run.ticks), "dropped": 0}
        lines = (tick_line(a["t"][i], a["theta"][i], a["sent"][i], a["setpoint"][i], a["stamp"][i], a["read_q"][i], a["aim_age_ms"][i])
                 for i in range(len(run.ticks)))
        self.files.tapes.mkdir(parents=True, exist_ok=True)
        tape = mcap.write(self.layout, self.files.tapes / (run.name + names.SUFFIX), (header, *lines, end))
        robot = json.loads(self.robot.read_text(encoding="utf-8"))
        doc = document(robot, a, run.zero, name=run.name, label=label, meta={"kind": "script", "machine": self.machine, "ended": ended,
                                                                                "routine": {"name": run.what}})
        out = hwcrun.write(self.files.runs / f"{run.name}.json", doc, robot)
        runs.write_manifest(self.files.tapes, manifest(doc, ended, tape, out, len(run.ticks)))
        return out


def document(robot: Mapping[str, Any], ticks: Mapping[str, Any], zero: np.ndarray, *, name: str, label: str, meta: dict) -> dict:
    """The hwc.run/1 document of a run's ticks: the angles read (rad from `zero`) at FPS, the other joints at home, the angles sent beside."""
    read, sent, t = ticks["read_q"] - zero, ticks["sent"] - zero, ticks["t"]
    keep = np.isfinite(t) & np.isfinite(read).all(axis=1)  # (before a drive's first read there is no angle)
    read, sent, t = read[keep], sent[keep], t[keep]
    if len(t) < 2:
        raise ValueError("no drive was read")
    frame = np.floor((t - t[0]) * FPS).astype(np.int64)
    first = np.concatenate(([True], np.diff(frame) > 0))  # one sample a frame of time, strictly later each
    read, sent, t = read[first], sent[first], t[first] - t[0]
    n = read.shape[1]
    rest = [float(j.get("home", 0.0)) for j in robot["joints"][n:]]
    q = np.hstack([read, np.tile(rest, (len(t), 1))]) if rest else read
    return hwcrun.make(robot, name=name, label=label, fps=FPS, t=np.round(t, 4), q=np.round(q, 5), meta=meta,
                       extra={"sent": json_safe(np.round(sent, 5))})


def manifest(doc: Mapping[str, Any], ended: str, tape: Path, out: Path, ticks: int) -> dict:
    meta = doc["meta"]
    return {"schema": BUNDLE, "name": doc["name"], "label": doc["label"], "kind": meta["kind"], "machine": meta["machine"], "ended": ended,
            "duration_s": doc["t"][-1], "samples": len(doc["t"]), "ticks": ticks, "routine": meta["routine"],
            "tape": {"file": tape.name, "bytes": tape.stat().st_size}, "doc": {"file": out.name, "bytes": out.stat().st_size}}


def titled(entry: Mapping[str, Any]) -> dict:
    """A run is called by the routine it played."""
    return {"title": str((entry.get("routine") or {}).get("name") or entry["name"]), "auto": False}
