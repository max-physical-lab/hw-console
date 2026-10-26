"""parity: record per-key hashes of a consumer function, diff two records."""

from __future__ import annotations

import json
import sys
import textwrap

import numpy as np
import pytest

from hwc import parity
from hwc.cli import main
from hwc.project import ConfigError
from tests.toy_robot import copy_fixture

MODULE = textwrap.dedent('''
    import numpy as np
    from hwc.mj import Scene
    from hwc.project import load_project

    def traj(steps=20, eps=0.0):
        s = Scene(load_project(__file__.rsplit("/", 1)[0]))
        out = []
        for _ in range(steps):
            s.step()
            out.append(s.q())
        q = np.array(out)
        q[-1, 0] += eps
        return {"q": q, "meta": {"steps": steps, "names": s.names}}
''')


@pytest.fixture
def consumer(tmp_path, monkeypatch):
    root = copy_fixture("arm2", tmp_path / "arm2")
    cfg = json.loads((root / "hwc.json").read_text())
    cfg["parity"] = {"traj": "parity_toy:traj"}
    (root / "hwc.json").write_text(json.dumps(cfg))
    (root / "parity_toy.py").write_text(MODULE)
    monkeypatch.delitem(sys.modules, "parity_toy", raising=False)
    monkeypatch.setattr(sys, "path", list(sys.path))
    return root


def test_hash_sees_dtype_shape_and_bytes_not_layout():
    a = np.arange(6, dtype=np.float64).reshape(2, 3)
    h = parity.hash_value(a)[0]
    assert parity.hash_value(a.copy())[0] == h
    assert parity.hash_value(np.asfortranarray(a))[0] == h  # same values, other memory layout
    assert parity.hash_value(a.astype(">f8"))[0] == h  # byte order is not content
    assert parity.hash_value(a.reshape(3, 2))[0] != h
    assert parity.hash_value(a.astype(np.float32))[0] != h
    assert parity.hash_value(a.ravel())[0] != h
    assert parity.hash_value(np.nextafter(a, 9))[0] != h  # one ulp
    assert parity.hash_value({"b": 1, "a": [1, 2]})[0] == parity.hash_value({"a": [1, 2], "b": 1})[0]
    assert parity.hash_value(a)[1] == "float64[2, 3]"


def test_unhashable_value_is_an_error():
    with pytest.raises(TypeError, match="numeric numpy arrays or JSON"):
        parity.hash_value(object())


def test_diff_against_itself_is_empty_and_a_perturbation_names_the_key(consumer):
    a = parity.record("parity_toy:traj", {}, consumer)
    b = parity.record("parity_toy:traj", {}, consumer)
    r = parity.diff(a, b)
    assert r.same and not r.differ and not r.warnings
    c = parity.record("parity_toy:traj", {"eps": 1e-15}, consumer)
    r = parity.diff(a, c)
    assert not r.same and r.dict()["first"] == "q" and [d["key"] for d in r.differ] == ["q"]
    assert r.differ[0]["why"] == "same shape, different bytes"
    assert any("config.args differs" in w for w in r.warnings)  # the arguments differ: said, not failed


def test_shape_change_and_key_set_change(consumer):
    a = parity.record("parity_toy:traj", {"steps": 20}, consumer)
    b = parity.record("parity_toy:traj", {"steps": 21}, consumer)
    r = parity.diff(a, b)
    assert [d["key"] for d in r.differ] == ["q", "meta"] and "shape float64[20, 2] -> float64[21, 2]" in r.differ[0]["why"]
    del b["hashes"]["meta"]
    b["hashes"]["extra"] = "0" * 64
    assert [(d["key"], d["why"]) for d in parity.diff(a, b).differ][-2:] == [("meta", "only in A"), ("extra", "only in B")]


def test_platform_mismatch_warns(consumer):
    a = parity.record("parity_toy:traj", {}, consumer)
    b = json.loads(json.dumps(a))
    b["config"]["platform"] = "elsewhere"
    r = parity.diff(a, b)
    assert r.same and "bits may differ across platforms" in r.warnings[0]


def test_record_errors_name_the_problem(consumer, tmp_path):
    with pytest.raises(ConfigError, match="has no function 'nope'"):
        parity.record("parity_toy:nope", {}, consumer)
    with pytest.raises(ConfigError, match="cannot import 'no_such_mod'"):
        parity.record("no_such_mod:f", {}, consumer)
    with pytest.raises(ConfigError, match="must be 'module.path:function'"):
        parity.record("nonsense", {}, consumer)
    (consumer / "parity_bad.py").write_text("def f():\n    return [1]\ndef g():\n    return {'x': object()}\n")
    with pytest.raises(ConfigError, match="returned list"):
        parity.record("parity_bad:f", {}, consumer)
    with pytest.raises(ConfigError, match=r"parity_bad:g\['x'\]"):
        parity.record("parity_bad:g", {}, consumer)
    bad = tmp_path / "a.json"
    bad.write_text('{"schema": "other"}')
    with pytest.raises(ConfigError, match="not a hwc.parity/1 file"):
        parity.load(bad)


def test_cli_record_and_diff(consumer, tmp_path, capsys):
    a, b, c = (str(tmp_path / f"{n}.json") for n in "abc")
    assert main(["parity", "record", "--project", str(consumer), "-o", a]) == 0
    assert main(["parity", "record", "--project", str(consumer), "-o", b]) == 0
    assert main(["parity", "record", "--project", str(consumer), "-o", c, "--arg", "eps=1e-12", "--arg", "steps=20"]) == 0
    capsys.readouterr()
    assert main(["parity", "diff", a, b]) == 0
    assert "same" in capsys.readouterr().out
    assert main(["parity", "diff", a, c]) == 1
    out = capsys.readouterr().out
    assert "DIFF  q: same shape, different bytes" in out and "first differing key 'q'" in out
    assert main(["parity", "diff", a, c, "--json"]) == 1
    doc = json.loads(capsys.readouterr().out)
    assert doc["first"] == "q" and doc["same"] is False
    assert main(["parity", "diff", a, str(tmp_path / "gone.json")]) == 1
    assert "record it first" in capsys.readouterr().out


def test_cli_record_needs_parity_in_hwc_json(capsys, tmp_path):
    root = copy_fixture("arm2", tmp_path / "arm2")
    assert main(["parity", "record", "--project", str(root), "-o", str(tmp_path / "x.json")]) == 1
    assert "no parity.traj" in capsys.readouterr().out
