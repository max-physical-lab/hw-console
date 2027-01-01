"""hwc.run/1: made, written, read back and checked against the robot; an old-format file is refused with a fix."""

from __future__ import annotations

import copy
import json
import os

import numpy as np
import pytest

from hwc import cli
from hwc import run as runfile
from hwc import runindex
from hwc.project import ConfigError
from tests import goldens


def biped_run(robot, n=4):
    q0 = [j["home"] for j in robot["joints"]]
    return runfile.make(
        robot, name="walk-1", label="Walk, 4 frames", fps=50, t=[round(0.02 * i, 5) for i in range(n)],
        q=[[round(x + 0.01 * i, 5) for x in q0] for i in range(n)],
        base=[{"p": [10.0 * i, 0.0, 260.0], "quat": [1.0, 0.0, 0.0, 0.0]} for i in range(n)],
        meta={"case": {"vx": 0.2}}, extra={"contacts": [[1, 0]] * n, "est": [[None, None]] * n})


def where(problems):
    return {p.where for p in problems}


def test_made_run_checks_clean_and_matches_the_golden(biped):
    _, robot = biped
    doc = biped_run(robot)
    assert runfile.check(doc, robot) == [] and runfile.check(doc) == []
    goldens.match("run_biped_lite.json", doc)


def test_arm_has_a_fixed_base_and_no_base_key(arm):
    _, robot = arm
    n = 3
    doc = runfile.make(robot, name="sweep", label="s", fps=10, t=[0, 0.1, 0.2], q=[[0.0] * len(robot["joints"])] * n)
    assert runfile.check(doc, robot) == []
    assert "base" in where(runfile.check(doc | {"base": [{"pose": [0] * 6}] * n}, robot))


def test_write_read_roundtrip_is_compact_and_lossless(biped, tmp_path):
    _, robot = biped
    doc = biped_run(robot)
    path = runfile.write(tmp_path / "out" / "walk-1.json", doc, robot)
    text = path.read_text()
    assert "\n" not in text and ",\"" in text and ", \"" not in text  # no whitespace between tokens
    assert runfile.read(path, robot) == doc


@pytest.mark.parametrize("mutate, expect", [
    (lambda d: d.update(t=[0, 0.02, 0.02, 0.06]), "t"),
    (lambda d: d.update(t=[0, 0.02, 0.04]), "q"),
    (lambda d: d["q"][1].pop(), "q"),
    (lambda d: d["q"][2].__setitem__(0, None), "q[2][0]"),
    (lambda d: d.update(base=d["base"][:3]), "base"),
    (lambda d: d["base"][1].pop("quat"), "base[1]"),
    (lambda d: d["base"][2].update(quat=[2, 0, 0, 0]), "base[2].quat"),
    (lambda d: d["extra"].update(contacts=[[1, 0]] * 3), "extra.contacts"),
    (lambda d: d.update(scene="garden"), "scene"),
    (lambda d: d.update(robot="other"), "robot"),
    (lambda d: d.update(robot_hash="0" * 64), "robot_hash"),
    (lambda d: d.update(typo=1), ""),
])
def test_mistakes_name_the_field(biped, mutate, expect):
    _, robot = biped
    doc = copy.deepcopy(biped_run(robot))
    mutate(doc)
    assert expect in where(runfile.check(doc, robot))


def test_euler6_base_wants_a_pose(biped):
    _, robot = biped
    robot = copy.deepcopy(robot)
    robot["kin"]["base"]["kind"] = "euler6"
    doc = biped_run(robot)
    assert "base[0]" in where(runfile.check(doc, robot))
    doc["base"] = [{"pose": [0, 0, 0, 0, 0, 0]}] * 4
    assert runfile.check(doc, robot) == []


def test_old_format_is_refused_with_a_fix(biped, tmp_path):
    """The files recorded before hwc.run/1 (joints, pose, …): not converted, the message says to record again."""
    _, robot = biped
    old = {"name": "golf-flick", "label": "x", "t": [0, 0.005], "pose": [[0] * 6] * 2, "joints": [[[0.0] * 6] * 6] * 2, "ball_pos": [[0] * 3] * 2}
    (p,) = runfile.check(old, robot)
    assert p.where == "schema" and "before hwc.run/1" in p.message and "joints, pose" in p.message and "record the run again" in (p.fix or "")
    (tmp_path / "old.json").write_text(json.dumps(old))
    with pytest.raises(ConfigError, match="record the run again"):
        runfile.read(tmp_path / "old.json", robot)


def test_nan_is_not_a_recording(biped, tmp_path):
    _, robot = biped
    doc = biped_run(robot)
    doc["extra"]["est"][1] = [float("nan"), 0.0]
    with pytest.raises(ConfigError, match="NaN or inf"):
        runfile.write(tmp_path / "bad.json", doc, robot)
    assert not (tmp_path / "bad.json").exists()


def test_index_lists_newest_first(biped, tmp_path):
    _, robot = biped
    for i, name in enumerate(("a", "b", "c")):
        path = runfile.write(tmp_path / f"{name}.json", biped_run(robot) | {"name": name, "label": f"run {name}"}, robot)
        os.utime(path, (1000 + i, 1000 + i))
    assert runindex.write_index(tmp_path) == [{"name": n, "label": f"run {n}"} for n in "cba"]
    assert json.loads((tmp_path / "index.json").read_text()) == runindex.write_index(tmp_path)


def test_an_unchanged_run_file_is_not_parsed_again_by_the_next_index(biped, tmp_path, monkeypatch):
    """hw-console#10: write_index after every save parsed every earlier run (about 20 MB each); a file's line is kept by (path, mtime, size)."""
    _, robot = biped
    runindex._PARSED.clear()
    for name in ("a", "b"):
        runfile.write(tmp_path / f"{name}.json", biped_run(robot) | {"name": name, "label": f"run {name}"}, robot)
    parsed: list[str] = []
    real = runindex._index_line
    monkeypatch.setattr(runindex, "_index_line", lambda f: parsed.append(f.stem) or real(f))
    first = runindex.write_index(tmp_path)
    assert sorted(parsed) == ["a", "b"]
    assert runindex.write_index(tmp_path) == first and sorted(parsed) == ["a", "b"]  # nothing parsed again
    runfile.write(tmp_path / "a.json", biped_run(robot) | {"name": "a", "label": "run a, again"}, robot)  # replaced (renamed into place)
    again = {e["name"]: e["label"] for e in runindex.write_index(tmp_path)}
    assert again == {"a": "run a, again", "b": "run b"} and sorted(parsed) == ["a", "a", "b"]  # only the changed file


def test_index_skips_a_bad_file_with_a_reason_and_is_written_whole(biped, tmp_path):
    _, robot = biped
    good = runfile.write(tmp_path / "good.json", biped_run(robot) | {"label": "a good one"}, robot)
    os.utime(good, (1000, 1000))
    (tmp_path / "cut.json").write_text('{"schema":"hwc.run/1","t":[0,0.0')  # truncated: a recording killed mid-write
    (tmp_path / "list.json").write_text("[1, 2]")  # JSON, not an object
    (tmp_path / "binary.json").write_bytes(b"\xff\xfe\x00")
    listed = runindex.write_index(tmp_path)
    index = {e["name"]: e for e in listed}
    assert set(index) == {"good", "cut", "list", "binary"}
    assert index["good"] == {"name": "good", "label": "a good one"}  # the others are untouched by the bad ones
    assert "not valid JSON" in index["cut"]["invalid"] and "list" in index["list"]["invalid"] and index["binary"]["invalid"]
    assert all(e["label"] == e["name"] for n, e in index.items() if n != "good")
    assert json.loads((tmp_path / "index.json").read_text()) == listed
    assert runindex.write_index(tmp_path) == listed  # a second run does not take index.json for a run file
    assert list(tmp_path.glob("*.tmp")) == []  # no half-written index left behind


def test_cli_run_check(biped, tmp_path, capsys):
    project, robot = biped
    good = runfile.write(tmp_path / "good.json", biped_run(robot), robot)
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"joints": []}))
    assert cli.main(["run", str(good), "--robot", str(project.robot_json)]) == 0
    assert cli.main(["run", str(good), str(bad), "--robot", str(project.robot_json)]) == 1
    assert "before hwc.run/1" in capsys.readouterr().out


def _judged_docs(robot):
    """Good and bad documents: each the schema or the numpy path judges, with the problem it has."""
    good = biped_run(robot)
    cases = {"good": good}

    def bad(name, edit):
        d = copy.deepcopy(good)
        edit(d)
        cases[name] = d

    bad("nan_q", lambda d: d["q"][1].__setitem__(0, float("nan")))
    bad("inf_t", lambda d: d["t"].__setitem__(2, float("inf")))
    bad("t_not_increasing", lambda d: d["t"].__setitem__(2, d["t"][1]))
    bad("t_shorter_than_q", lambda d: d.__setitem__("t", d["t"][:-1]))
    bad("ragged_q", lambda d: d["q"].__setitem__(0, d["q"][0][:-1]))
    bad("bool_t", lambda d: d["t"].__setitem__(0, True))
    bad("none_q", lambda d: d["q"][3].__setitem__(2, None))
    bad("str_q", lambda d: d["q"][3].__setitem__(2, "0.1"))
    bad("numpy_t", lambda d: d["t"].__setitem__(0, np.float64(0.0)))  # a numpy scalar takes the schema path (not the fast one) and is a number to both
    bad("empty", lambda d: d.update(t=[], q=[]))
    return cases


@pytest.mark.parametrize("case", ["good", "nan_q", "inf_t", "t_not_increasing", "t_shorter_than_q", "ragged_q", "bool_t",
                                  "none_q", "str_q", "numpy_t", "empty"])
def test_the_fast_path_judges_what_the_schema_path_judges(biped, monkeypatch, case):
    _, robot = biped
    doc = _judged_docs(robot)[case]
    fast = runfile.check(copy.deepcopy(doc), robot)
    monkeypatch.setattr(runfile, "_plain", lambda d: False, raising=False)  # the reference: the schema checks every item (no fast path: any code)
    schema = runfile.check(copy.deepcopy(doc), robot)
    assert fast == schema
    assert bool(fast) == (case not in ("good", "numpy_t"))


def test_a_run_with_tuples_is_written_and_reads_back_checked(biped, tmp_path):
    _, robot = biped
    doc = biped_run(robot)
    doc["t"] = tuple(doc["t"])
    doc["q"] = tuple(tuple(r) for r in doc["q"])
    path = runfile.write(tmp_path / "tuples.json", doc, robot)
    back = json.loads(path.read_text())
    assert back["t"] == list(doc["t"]) and back["q"][0] == list(doc["q"][0])
    assert runfile.read(path, robot)["t"] == list(doc["t"])


def test_index_takes_a_known_runs_label_and_kind_from_its_producer(biped, tmp_path):
    _, robot = biped
    runfile.write(tmp_path / "known.json", biped_run(robot) | {"name": "known", "label": "from the file"}, robot)
    (tmp_path / "unknown.json").write_text("not json")  # no record for it: the file is parsed, and listed invalid
    records = {"known": {"label": "from the manifest", "kind": "walk"}}
    listed = {e["name"]: e for e in runindex.write_index(tmp_path, known=records.get)}
    assert listed["known"] == {"name": "known", "label": "from the manifest", "kind": "walk"}
    assert "not valid JSON" in listed["unknown"]["invalid"]
    (tmp_path / "known.json").write_text("{broken")  # a known run is listed from its record, not from its file
    again = {e["name"]: e for e in runindex.write_index(tmp_path, known=records.get)}
    assert again["known"]["label"] == "from the manifest"


def test_the_schema_is_not_given_the_sample_arrays_of_a_plain_run(biped, monkeypatch):
    """The schema walks every item of a list (2.47 M numbers for a 60 s run): a plain run's t and q are numpy's to check, so the schema
    gets placeholders for them (the rest of the document is the schema's)."""
    _, robot = biped
    seen: list[dict] = []
    real = runfile.validate

    def spy(name, doc):
        seen.append(doc)
        return real(name, doc)

    monkeypatch.setattr(runfile, "validate", spy)
    assert runfile.check(copy.deepcopy(biped_run(robot)), robot) == []
    assert seen and all(d["t"] == [0.0] and d["q"] == [[0.0]] for d in seen)


def test_a_run_of_arrays_writes_the_same_file_as_a_run_of_lists(biped, tmp_path):
    _, robot = biped
    lists = biped_run(robot)
    arrays = runfile.make(
        robot, name=lists["name"], label=lists["label"], fps=lists["fps"], t=np.array(lists["t"]), q=np.array(lists["q"]), base=lists["base"],
        meta=lists["meta"], extra={"contacts": np.array(lists["extra"]["contacts"]), "est": lists["extra"]["est"]})
    assert isinstance(arrays["q"], np.ndarray) and runfile.check(arrays, robot) == []
    a, b = runfile.write(tmp_path / "a.json", lists, robot), runfile.write(tmp_path / "b.json", arrays, robot)
    assert a.read_bytes() == b.read_bytes()


def test_arrays_are_checked_like_lists(biped, tmp_path):
    _, robot = biped
    good = biped_run(robot)
    q = np.array(good["q"])
    q[1, 0] = np.nan
    assert "q" in where(runfile.check(good | {"q": q}, robot))
    assert "extra.force" in where(runfile.check(good | {"extra": {"force": np.zeros((3, 2))}}, robot))  # (3 rows, 4 frames)
    for bad in (good | {"q": q}, good | {"extra": {"force": np.full((4, 2), np.inf)}}, good | {"q": np.zeros(4)}):
        with pytest.raises(ConfigError):
            runfile.write(tmp_path / "bad.json", bad, robot)
    assert not (tmp_path / "bad.json").exists()
