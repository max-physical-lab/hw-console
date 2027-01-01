"""hwc.serve.verbtable: what one table derives, on a two-axis toy machine."""

from __future__ import annotations

import pytest
from toy_verbs import AXES, TABLE

from hwc.serve.verbs import Verb, args
from hwc.serve.verbtable import VerbTable


def test_policy_and_keys_come_from_the_rows():
    policy = TABLE.policy_for("real")
    assert policy.urgent == {("power", "stop")} and ("move", None) not in policy.free and ("pose", None) in policy.free
    assert policy.drives == {"power", "move"} and TABLE.stop_now_keys() == {("power", "stop")}
    assert TABLE.policy_for("real") is policy


def test_only_ends_and_bounds():
    assert TABLE.only_ends({"type": "power", "action": "release"}) and not TABLE.only_ends({"type": "move"})
    with pytest.raises(ValueError, match="tilt -45..45"):
        TABLE.check(TABLE.find({"type": "move"}), {"type": "move", "pan": 0, "tilt": 90})


@pytest.mark.parametrize("axis, said", [(1, 1), (AXES.count, None), (True, None), ("1", None)])
def test_a_refusal_repeats_an_axis_only_when_it_is_one(axis, said):
    out = TABLE.refusal({"type": "power", "action": "reboot", "axis": axis, "ask": 3}, "no_device: power.reboot: unplugged", 7)
    assert out.get("axis") == said and out["code"] == "no_device" and out["message"] == "unplugged"
    assert (out["action"], out["ask"], out["to"]) == ("reboot", 3, 7)


def test_an_argument_type_nobody_declared_is_refused():
    with pytest.raises(AssertionError, match="argument types"):
        VerbTable((Verb("x", args=args("a:axis")),))
