"""The three hwc/1 schemas: valid as schemas, accept the toys, and reject mistakes naming the field."""

from __future__ import annotations

import copy
import json

import pytest
from jsonschema import Draft202012Validator

from hwc import schemas, wire
from hwc.robot import validate_robot
from tests import goldens


@pytest.mark.parametrize("kind", schemas.KINDS)
def test_schema_is_a_valid_schema(kind):
    Draft202012Validator.check_schema(schemas.load(kind))


def test_toys_validate(arm, biped):
    for _, robot in (arm, biped):
        assert validate_robot(robot) == []


def test_robot_goldens(arm, biped):
    goldens.match("robot_arm2.json", arm[1])
    goldens.match("robot_biped_lite.json", biped[1])


def where(problems):
    return {p.where for p in problems}


@pytest.mark.parametrize("mutate, expect", [
    (lambda r: r["joints"][1].update(name="Left Knee"), "joints[1].name"),
    (lambda r: r["joints"][1].update(type="ball"), "joints[1].type"),
    (lambda r: r["joints"][0].pop("home"), "joints[0].home"),
    (lambda r: r["kin"]["bodies"][1].update(parent=-2), "kin.bodies[1].parent"),
    (lambda r: r["kin"]["bodies"][0].pop("attach"), "kin.bodies[0].attach"),
    (lambda r: r["kin"]["bodies"][1].update(attach="base"), "kin.bodies[1]"),
    (lambda r: r["kin"]["bodies"][1].update(ids=["bad id.0"]), "kin.bodies[1].ids[0]"),
    (lambda r: r["kin"]["bodies"][1]["joint"].update(point=[1, 2]), "kin.bodies[1].joint.point"),
    (lambda r: r["kin"]["base"].pop("qpos0"), "kin.base.qpos0"),
    (lambda r: r["kin"]["base"].update(kind="floating"), "kin.base.kind"),
    (lambda r: r["scenes"].pop("default"), "scenes.default"),
    (lambda r: r.update(source_hash="abc"), "source_hash"),
    (lambda r: r.update(typo=1), ""),  # additionalProperties: the unknown key
])
def test_robot_errors_name_the_field(biped, mutate, expect):
    robot = copy.deepcopy(biped[1])
    mutate(robot)
    assert expect in where(validate_robot(robot))


@pytest.mark.parametrize("mutate, expect", [
    (lambda r: r["kin"]["bodies"][1].update(parent=2), "kin.bodies[1].parent"),
    (lambda r: r["joints"][2].update(index=7), "joints[2].index"),
    (lambda r: r["kin"]["bodies"][2]["joint"].update(index=0), "kin.bodies[2].joint.index"),
    (lambda r: r["kin"]["bodies"][1]["ids"].append("pelvis-0"), "kin.bodies[1].ids"),
    (lambda r: r["kin"]["bodies"][1]["joint"].update(dir=[0, 0, 0]), "kin.bodies[1].joint.dir"),
    (lambda r: r["joints"][0].update(home=5.0), "joints[0].home"),
    (lambda r: r["kin"]["base"]["home"]["R"].__setitem__(0, 2.0), "kin.base.home.R"),
    (lambda r: r["scenes"]["step"]["static"].append("pelvis-0"), "scenes.step.static"),
])
def test_robot_cross_reference_errors(biped, mutate, expect):
    robot = copy.deepcopy(biped[1])
    mutate(robot)
    assert expect in where(validate_robot(robot))


def test_wire_unknown_types_pass_through():
    """Stewart commands, duck-sim's reset/targets, a vx/vy/wz cmd: consumer-defined types are never rejected."""
    for msg in ({"type": "cmd", "vx": 0.1}, {"type": "place", "pose": [0] * 6}, {"type": "whatever"}):
        assert schemas.validate("wire", msg) == []
    assert schemas.validate("wire", {"type": "reset"}) == []
    assert "type" in where(schemas.validate("wire", {"no": "type"}))


def test_wire_known_types_are_checked():
    assert "k" in where(schemas.validate("wire", {"type": "timescale", "k": 0}))
    assert "action" in where(schemas.validate("wire", {"type": "power", "action": "explode"}))
    assert "mode" in where(schemas.validate("wire", {"type": "mode"}))
    assert "q" in where(schemas.validate("wire", {"type": "targets", "q": "x"}))
    assert schemas.validate("wire", {"type": "targets", "q": {"left_hip": 0.1}}) == []
    assert schemas.validate("wire", {"type": "scene", "scene": "garden"}) == []
    assert "scene" in where(schemas.validate("wire", {"type": "scene"}))


def test_run_schema():
    run = {"schema": "hwc.run/1", "name": "walk", "label": "Walk", "robot": "biped_lite", "robot_hash": "0" * 64, "scene": "default",
           "fps": 60, "t": [0.0, 0.1], "q": [[0, 0, 0, 0]] * 2, "base": [{"p": [0, 0, 260], "quat": [1, 0, 0, 0]}] * 2, "extra": {"ball": [[0, 0, 0]] * 2}}
    assert schemas.validate("run", run) == []
    assert "schema" in where(schemas.validate("run", run | {"schema": "hwc.run/0"}))
    assert "fps" in where(schemas.validate("run", run | {"fps": 0}))
    assert "scene" in where(schemas.validate("run", {k: v for k, v in run.items() if k != "scene"}))


def test_wire_goldens_for_node(biped):
    """tests/golden/wire_*.json are what the node test validates with ajv against the same schema files."""
    project, robot = biped
    h = wire.hello(robot, rate=project.rate, mode="stand", modes=project.modes, scene="step", build=None)
    f = wire.frame(1.25, 1000.5, [-0.3, 0.6, -0.3, 0.6], mode="stand", p_m=[0, 0, 0.26], quat=[1, 0, 0, 0], rt=1.0, contacts=[1, 0])
    goldens.match("wire_hello.json", h)
    goldens.match("wire_frame.json", f)
    goldens.match("wire_targets.json", {"type": "targets", "q": {"left_hip": 0.1}})
    json.loads(wire.encode(h))
