"""hwc.client.argtypes: what the command line's value types accept and refuse (usage errors, never a traceback), and the bounds at the prompt."""

from __future__ import annotations

import argparse

import pytest

from hwc.client import argtypes
from hwc.serve.verbs import Arg


def test_a_list_type_takes_exactly_its_count():
    parse = argtypes.floats(6)
    assert parse("1,2,3,4,5,6") == [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
    with pytest.raises(argparse.ArgumentTypeError, match="6 comma-separated"):
        parse("1,2,3")


def test_a_value_per_axis_is_given_for_each_or_once_for_all():
    parse = argtypes.per_axis(3, int)
    assert parse("5") == [5] * 3 and parse("1,2,3") == [1, 2, 3]
    with pytest.raises(argparse.ArgumentTypeError, match="3 comma-separated integers"):
        parse("1,2")


def test_a_bound_is_inclusive_at_both_ends_and_checks_every_value_of_a_list():
    checked = argtypes.bounded(argtypes.floats(2), Arg("x", "pose", lo=-1.0, hi=2.0))
    assert checked("-1,2") == [-1.0, 2.0]  # the bounds themselves are inside
    with pytest.raises(argparse.ArgumentTypeError, match="not 2.5"):
        checked("0,2.5")
    with pytest.raises(argparse.ArgumentTypeError, match="not -1.5"):
        checked("-1.5,0")
    assert argtypes.bounded(float, Arg("y", "num")) is float  # no bound: the converter itself


def test_a_missing_or_malformed_file_is_a_usage_error_with_its_path(tmp_path):
    missing, bad = tmp_path / "none.json", tmp_path / "bad.json"
    bad.write_text("{")
    for f in (missing, bad):
        with pytest.raises(argparse.ArgumentTypeError, match=str(f)):
            argtypes.json_file(str(f))
    with pytest.raises(argparse.ArgumentTypeError, match=str(missing)):
        argtypes.blob_file(str(missing))
    ok = tmp_path / "ok.json"
    ok.write_text('{"a": 1}')
    assert argtypes.json_file(str(ok)) == {"a": 1}


def test_key_value_pairs_are_numbers_where_they_parse_and_text_otherwise():
    assert argtypes.params(["a=1.5", "b=x"]) == {"a": 1.5, "b": "x"}
    with pytest.raises(argparse.ArgumentTypeError, match="key=value"):
        argtypes.params(["nokey"])


def test_key_value_pairs_read_true_false_and_comma_lists():
    assert argtypes.params(["end=true", "on=false", "xy=40,-5", "dir=0,0,-1", "speed=terminal", "v=1,x"]) == {
        "end": True,
        "on": False,
        "xy": [40.0, -5.0],
        "dir": [0.0, 0.0, -1.0],
        "speed": "terminal",
        "v": "1,x",  # (not a list of numbers: the text, which the host refuses)
    }


@pytest.mark.parametrize("text", ["nan", "inf", "-inf", "1e999", "1,nan", "0,inf"])
def test_a_number_the_wire_cannot_carry_is_a_usage_error(text):
    """nan and inf are not JSON: the hub refuses the whole line, which the client cannot tie to its command."""
    for parse in (argtypes.floats(2), argtypes.TYPES["num"]):
        with pytest.raises((argparse.ArgumentTypeError, ValueError)):
            parse(text)
    assert argtypes.params([f"x={text}"]) == {"x": text}  # (the host's type check names it)


def test_a_json_argument_is_given_in_place_or_in_a_file(tmp_path):
    f = tmp_path / "p.json"
    f.write_text('{"amp": 5}')
    assert argtypes.json_arg("{}") == {} and argtypes.json_arg(' {"amp": 3.5, "hz": 0.3}') == {"amp": 3.5, "hz": 0.3}
    assert argtypes.json_arg(str(f)) == {"amp": 5}
    with pytest.raises(argparse.ArgumentTypeError, match="not JSON"):
        argtypes.json_arg("{amp:")
    with pytest.raises(argparse.ArgumentTypeError, match="no.json"):
        argtypes.json_arg(str(tmp_path / "no.json"))
    assert argtypes.json_arg("[1, 2]") == [1, 2] and argtypes.json_arg(" []") == []  # (a list in place is not a file name)
