"""wire.py: SI in, mm out; the round trip survives JSON; check() names what is wrong."""

from __future__ import annotations

import copy
import json
import math

import pytest

from hwc import wire
from hwc.robot import robot_hash


def parts(biped):
    project, robot = biped
    h = wire.hello(robot, rate=project.rate, mode="stand", modes=project.modes, you="p1")
    f = wire.frame(0.5, 12.3456, [-0.3, 0.6, -0.3, 0.6], mode="stand", p_m=[0.01, -0.02, 0.26], quat=[1, 0, 0, 0], rt=0.98)
    return h, f, robot


def roundtrip(msg):
    return json.loads(wire.encode(msg))


def test_roundtrip_checks_clean(biped):
    h, f, robot = parts(biped)
    assert wire.check(roundtrip(h), roundtrip(f), robot) == []
    assert h["robot_hash"] == robot_hash(robot) and h["joints"] == [j["name"] for j in robot["joints"]]
    assert h["q_home"] == [-0.3, 0.6, -0.3, 0.6] and h["modes"][0] == {"name": "stand", "label": "Stand"}


def test_hello_you_may_be_an_integer(biped):
    project, robot = biped
    h = wire.hello(robot, rate=project.rate, mode="stand", modes=project.modes, you=7)
    assert h["you"] == 7 and wire.check_hello(roundtrip(h), robot) == []


def test_units_metres_become_mm(biped):
    _, f, _ = parts(biped)
    assert f["base"]["p"] == [10.0, -20.0, 260.0]
    assert f["t"] == 0.5 and f["w"] == 12.346


def test_extra_keys_ride_along(biped):
    project, robot = biped
    f = wire.frame(0, 0, [0] * 4, mode="stand", p_m=[0, 0, 0], quat=[1, 0, 0, 0], contacts=[1])
    assert f["contacts"] == [1] and wire.check_frame(f, robot) == []


def test_nan_is_refused(biped):
    _, f, _ = parts(biped)
    f["q"][1] = math.nan
    with pytest.raises(ValueError, match="diverged"):
        wire.encode(f)


def test_free_base_needs_both(biped):
    with pytest.raises(ValueError, match="both"):
        wire.frame(0, 0, [0] * 4, mode="stand", p_m=[0, 0, 0])


def where(problems):
    return [p.where for p in problems]


def test_hello_mismatches(biped):
    h, f, robot = parts(biped)
    bad = copy.deepcopy(h)
    bad["joints"][1], bad["joints"][2] = bad["joints"][2], bad["joints"][1]
    got = wire.check_hello(bad, robot)
    assert where(got) == ["hello.joints"] and "position 1" in got[0].message
    assert where(wire.check_hello(h | {"robot_hash": "0" * 64}, robot)) == ["hello.robot_hash"]
    assert where(wire.check_hello(h | {"q_home": [0, 0, 0, 0]}, robot)) == ["hello.q_home"]
    assert where(wire.check_hello(h | {"scene": "moon"}, robot)) == ["hello.scene"]
    assert where(wire.check_hello(h | {"mode": "dance"}, robot)) == ["hello.mode"]
    assert where(wire.check_hello(h | {"proto": "hwc/2"}, robot)) == ["hello.proto"]
    missing = {k: v for k, v in h.items() if k != "scene"}
    assert where(wire.check_hello(missing, robot)) == ["hello.scene"]


def test_frame_mismatches(biped):
    h, f, robot = parts(biped)
    assert where(wire.check_frame(f | {"q": [0, 0, 0]}, robot)) == ["frame.q"]
    assert where(wire.check_frame({k: v for k, v in f.items() if k != "base"}, robot)) == ["frame.base"]
    assert where(wire.check_frame(f | {"base": {"p": [0, 0, 0], "quat": [2, 0, 0, 0]}}, robot)) == ["frame.base.quat"]
    assert where(wire.check_frame(f | {"mode": "dance"}, robot, h)) == ["frame.mode"]
    assert "q[0]" in "".join(where(wire.check_frame(f | {"q": ["a", 0, 0, 0]}, robot)))


def test_fixed_base_omits_base(arm):
    project, robot = arm
    f = wire.frame(0, 0, [0, 0], mode="hold")
    assert wire.check_frame(f, robot) == []
    assert where(wire.check_frame(f | {"base": {"pose": [0] * 6}}, robot)) == ["frame.base"]


def test_targets(biped):
    _, robot = biped
    assert wire.check_targets({"type": "targets", "q": [0, 0, 0, 0]}, robot) == []
    assert wire.check_targets({"type": "targets", "q": {"left_knee": 0.2}}, robot) == []
    assert where(wire.check_targets({"type": "targets", "q": [0, 0]}, robot)) == ["targets.q"]
    assert where(wire.check_targets({"type": "targets", "q": {"left_ankle": 0.2}}, robot)) == ["targets.q.left_ankle"]
