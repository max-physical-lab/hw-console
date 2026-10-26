"""tol: agree iff |a - b| <= max(rel * |b|, floor)."""

from __future__ import annotations

import json
import math

import pytest

from hwc import tol
from hwc.project import ConfigError

T = {"q": (0.01, 1e-6), "z": (0.0, 0.05), "r": (0.1, 0.0)}


def test_relative_part_scales_with_the_reference():
    assert tol.agree("q", 101.0, 100.0, T) and not tol.agree("q", 102.0, 100.0, T)
    assert tol.agree("r", 9.0, 10.0, T) and not tol.agree("r", 12.0, 10.0, T)
    assert tol.agree("r", 1.0, 0.0, T) is False  # rel of a zero reference is zero and the floor is zero: not agreeing


def test_floor_holds_near_zero_and_is_inclusive():
    assert tol.agree("z", 0.05, 0.0, T) and not tol.agree("z", 0.0501, 0.0, T)
    assert tol.agree("q", 5e-7, 0.0, T)  # a zero reference still has the floor
    assert tol.limit("q", -100.0, T) == pytest.approx(1.0)  # |b|, not b


def test_exact_equality_always_agrees_and_nan_never():
    assert tol.agree("r", 0.0, 0.0, T) and tol.agree("r", math.inf, math.inf, T)
    assert not tol.agree("q", math.nan, math.nan, T) and not tol.agree("q", 1.0, math.nan, T)
    assert not tol.agree("q", math.inf, 1.0, T)


def test_unknown_metric_names_the_table():
    with pytest.raises(ConfigError, match="not a metric of the table. Metrics: q, z, r"):
        tol.agree("nope", 1.0, 1.0, T)


@pytest.mark.parametrize("doc", [[], {"m": 1}, {"m": [1]}, {"m": [1, "x"]}, {"m": [-1, 0]}, {"m": [1, None]}, {"m": [True, 0]}, {"m": [math.inf, 0]}])
def test_parse_rejects_bad_entries_with_the_metric_named(doc):
    with pytest.raises(ConfigError) as e:
        tol.parse(doc)
    assert e.value.problems[0].fix


def test_load(tmp_path):
    f = tmp_path / "tol.json"
    f.write_text(json.dumps({"q": [0.01, 1e-6], "z": [0, 0.05]}))
    assert tol.load(f) == {"q": (0.01, 1e-6), "z": (0.0, 0.05)}
    with pytest.raises(ConfigError, match="does not exist"):
        tol.load(tmp_path / "missing.json")
    f.write_text("{")
    with pytest.raises(ConfigError, match="not valid JSON"):
        tol.load(f)
