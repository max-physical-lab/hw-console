"""hwc.run writes whole or not at all: a run file (a hidden temporary, renamed) and the index (a temp name per writer, so two
servers sharing a runs directory never trade halves); the index lists a file of another format disabled, with why."""

from __future__ import annotations

import json
import multiprocessing
import os

import pytest

from hwc import run as runfile
from hwc import runindex
from hwc.ops import durable
from tests.test_run import biped_run


def test_write_is_atomic_on_failure(biped, tmp_path, monkeypatch):
    _, robot = biped
    runs = tmp_path / "runs"  # (the biped fixture's project is in tmp_path)
    path = runfile.write(runs / "r.json", biped_run(robot) | {"label": "first"}, robot)
    before = path.read_bytes()

    def fail(*_):
        raise OSError("disk gone")

    monkeypatch.setattr(durable.os, "replace", fail)
    with pytest.raises(OSError, match="disk gone"):
        runfile.write(path, biped_run(robot) | {"label": "second"}, robot)
    assert path.read_bytes() == before  # the old run is whole
    assert sorted(p.name for p in runs.iterdir()) == ["r.json"]  # no temporary left


def _writer(directory: str, n: int) -> None:
    for _ in range(n):
        runindex.write_index(directory)


def test_index_two_writers(biped, tmp_path):
    _, robot = biped
    for name in "abc":
        runfile.write(tmp_path / f"{name}.json", biped_run(robot) | {"label": name}, robot)
    runindex.write_index(tmp_path)
    ctx = multiprocessing.get_context("spawn")
    procs = [ctx.Process(target=_writer, args=(str(tmp_path), 50)) for _ in range(2)]
    for p in procs:
        p.start()
    reads = 0
    while any(p.is_alive() for p in procs) or reads == 0:
        listed = json.loads((tmp_path / "index.json").read_text())  # parses at every moment: never half a file
        assert {e["name"] for e in listed} == set("abc")
        reads += 1
    for p in procs:
        p.join()
        assert p.exitcode == 0  # neither writer lost its temp file to the other (the shared name did)
    assert not list(tmp_path.glob("*.tmp"))


def test_index_marks_wrong_schema(biped, tmp_path):
    _, robot = biped
    good = runfile.write(tmp_path / "good.json", biped_run(robot) | {"label": "good", "meta": {"kind": "script"}}, robot)
    os.utime(good, (1000, 1000))
    (tmp_path / "old.json").write_text(json.dumps({"name": "golf", "label": "Golf", "t": [0], "pose": [[0]], "joints": [[[0]]]}))
    (tmp_path / "next.json").write_text(json.dumps({"schema": "hwc.run/2", "label": "Next", "meta": {"kind": 3}}))
    index = {e["name"]: e for e in runindex.write_index(tmp_path)}
    assert index["good"] == {"name": "good", "label": "good", "kind": "script"}
    assert index["old"]["invalid"].startswith('"schema" is missing') and "hwc.run/1" in index["old"]["invalid"]
    assert index["old"]["label"] == "Golf"
    assert index["next"]["invalid"].startswith("\"schema\" is 'hwc.run/2'") and "kind" not in index["next"]  # kind: strings only
