"""hwc.kin.fk root semantics (robot.schema.json `attach`): a root with attach "base" moves with the base, one with
attach "world" stays at the identity whatever the base does (as web/shared/kin/fk.js)."""

from __future__ import annotations

import numpy as np

from hwc import kin

POSE = {"R": [1, 0, 0, 0, 1, 0, 0, 0, 1], "t": [0, 0, 0]}


def _robot() -> dict:
    return {
        "joints": [{"name": "hinge", "index": 0, "type": "hinge", "range": None, "qpos0": 0.0, "home": 0.0, "actuator": None}],
        "kin": {"base": {"kind": "free", "body": "base", "qpos0": POSE, "home": POSE}, "bodies": [
            {"name": "base", "parent": -1, "attach": "base", "joint": None, "ids": ["base-0"]},
            {"name": "post", "parent": -1, "attach": "world", "joint": None, "ids": ["post-0"]},
            {"name": "arm", "parent": 1, "joint": {"index": 0, "point": [10, 0, 0], "dir": [0, 0, 1]}, "ids": ["arm-0"]},
            {"name": "hand", "parent": 0, "joint": None, "ids": ["hand-0"]},
        ]},
    }


def test_world_root_ignores_the_base_and_base_root_follows_it():
    moved = kin.base_T([100.0, -20.0, 5.0], [1, 0, 0, 0])
    T = kin.fk(_robot(), [0.0], moved)
    assert np.allclose(T[0], moved) and np.allclose(T[3], moved)  # base and what rides on it
    assert np.allclose(T[1], np.eye(4)) and np.allclose(T[2], np.eye(4))  # the world root and its child at q = qpos0


def test_world_root_child_turns_about_its_joint_in_the_world():
    moved = kin.base_T([100.0, 0.0, 0.0], [1, 0, 0, 0])
    a, b = kin.fk(_robot(), [0.5], moved)[2], kin.fk(_robot(), [0.5], None)[2]
    assert np.allclose(a, b)  # no base value reaches it
    assert np.allclose(a[:3, :3], kin.quat_matrix([np.cos(0.25), 0, 0, np.sin(0.25)]))
