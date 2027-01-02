"""hwc.tape and hwc.runs through the axes recorder: a run tapped from the runner becomes a tape that reads back, a replay document the run
checker accepts and a catalogue entry that can be trashed."""

from __future__ import annotations

import contextlib
import json
import threading
from typing import Any

import numpy as np

from hwc import run as hwcrun
from hwc import runs
from hwc.serve.machine.axesrecord import BUNDLE, AxesRecorder, layout, titled
from hwc.tape import mcap, reader
from hwc.tape.ticks import TickColumns
from toy_robot import toy

AXES = ("pan", "tilt")


class Runner:
    """What the recorder takes of hwc.serve.machine.runner.Runner."""

    lock = contextlib.nullcontext()
    ticks: Any = None

    def set_recording(self, sent, ticks, over=None):
        self.ticks = ticks
        return (0, 0)

    def since(self, mark, to=None):
        return {"ticks": 400, "overruns": 0, "mean_ms": 0.1, "max_ms": 0.2}


def recorded(tmp_path):
    _, robot = toy("arm2", tmp_path)
    (tmp_path / "robot.json").write_text(json.dumps(robot))
    told, done = [], threading.Event()

    def out(msg):
        told.append(msg)
        if msg["type"] in ("recorded", "error"):
            done.set()

    files, runner = runs.Folder(tmp_path), Runner()
    tapped: Any = runner
    rec = AxesRecorder(files, out, axes=AXES, machine="sim:toy", robot=tmp_path / "robot.json")
    zero = np.array([0.5, -0.5])
    name = rec.start("sweep", tapped, zero)
    assert rec.busy() == {name}
    for i in range(400):  # 800 Hz, 0.5 s; the first ticks before a drive's first read
        q = zero + [i * 1e-3, -i * 1e-3]
        runner.ticks.record_tick(10 + i / 800, 0.0, q, np.degrees(q), [i / 800] * 2, [np.nan] * 2 if i < 4 else q, float("nan"))
    rec.end("stopped")
    assert done.wait(30)
    rec.close()
    assert [m["type"] for m in told] == ["ended", "recorded"], told
    assert runner.ticks is None and rec.busy() == set()
    return files, name, robot


def test_a_recorded_run_reads_back_replays_and_is_catalogued(tmp_path):
    files, name, robot = recorded(tmp_path)
    tape = reader.read(str(files.tape(name)), mcap.lines(layout(AXES), files.tape(name)), schema="hwc.tape/1")
    assert tape.header is not None and tape.end is not None
    assert len(tape.ticks) == 400 and tape.end["ended"] == "stopped" and tape.header["zero_rad"] == [0.5, -0.5]
    cols = TickColumns(2)
    for t in tape.ticks:
        cols.add(t)
    assert np.isnan(cols.wide("read_q")[:4]).all() and np.allclose(cols.wide("read_q")[-1], [0.899, -0.899])

    doc = hwcrun.read(files.document(name), robot)
    assert np.allclose(doc["q"][-1][:2], [doc["extra"]["sent"][-1][0], doc["extra"]["sent"][-1][1]])
    assert len(doc["q"][0]) == len(robot["joints"]) and doc["t"][0] == 0 and 40 <= len(doc["t"]) <= 51

    def fields(path):
        return runs.manifest_of(files, path, BUNDLE)

    (row,) = runs.listing(files, fields, titled)
    assert (row["title"], row["ended"], row["ticks"], row["tape_present"]) == ("sweep", "stopped", 400, True)
    assert runs.replay_index(files, fields, titled)[0]["label"].startswith("sweep · ")
    assert sorted(runs.trash(files, name, fields)) == sorted([f"{name}.tape.mcap", f"{name}.manifest.json", f"{name}.json"])
    assert runs.listing(files, fields) == []
