# pyright: reportAttributeAccessIssue=false
"""Dragging an arm's tip: the branch it is on, the yaw the hand asks for, and an honest miss."""

import math

import mujoco
import numpy as np
import pytest

from hwc.serve.simjoint import Joint
from hwc.serve.simjoint.reach import MISS_MM, Reach

ARM = """<mujoco><compiler angle="radian"/><worldbody><body pos="0 0 0.05"><joint name="yaw" axis="0 0 1"/><geom size="0.02"/>
<body pos="0 0 0.05"><joint name="shoulder" axis="0 1 0"/><geom size="0.02"/>
<body pos="0 0 0.2"><joint name="elbow" axis="0 1 0"/><geom size="0.02"/>
<body pos="0 0 0.2"><joint name="wrist" axis="0 1 0"/><geom size="0.02"/><site name="tip" pos="0 0 0.05"/>
</body></body></body></body></worldbody></mujoco>"""
JOINTS = tuple(Joint(n, math.radians(lo), math.radians(hi), 2.0, 8.0) for n, lo, hi in
               (("yaw", -150, 150), ("shoulder", -40, 80), ("elbow", -70, 110), ("wrist", -90, 90)))
HOME = np.radians([0.0, 10.0, 40.0, 40.0])


@pytest.fixture
def reach():
    return Reach(mujoco.MjModel.from_xml_string(ARM), JOINTS, tip="tip", drive=("shoulder", "elbow"), yaw="yaw", level="wrist")


def drag(reach, start, goal, steps=40):
    q, a = np.array(start), reach.at(np.array(start)).copy()
    pitch = reach.pitch(q)
    for k in range(1, steps + 1):
        q = reach.solve(q, a + (goal - a) * k / steps, pitch)
    return q, float(np.linalg.norm(reach.at(q) - goal))


def test_past_the_axis_from_upright_leans_back_and_does_not_turn(reach):
    up = np.zeros(4)
    q, miss = drag(reach, up, reach.at(up) + [-120, 0, -40])
    assert abs(q[0]) < math.radians(1) and reach.at(q)[0] < -100 and miss < MISS_MM


def test_the_yaw_is_the_bearing_the_hand_asks(reach):
    at = reach.at(HOME).copy()
    r = math.hypot(at[0], at[1])
    goal = np.array([r * math.cos(0.6), r * math.sin(0.6), at[2]])
    q, miss = drag(reach, HOME, goal)
    assert q[0] == pytest.approx(0.6, abs=0.02) and miss < 1.0
    assert np.allclose(q[1:], HOME[1:], atol=0.05)


def test_sideways_from_upright_turns_a_quarter_at_most_and_arrives(reach):
    up = np.zeros(4)
    q, miss = drag(reach, up, reach.at(up) + [0, 150, -60])
    assert abs(q[0]) <= math.radians(90.5) and miss < MISS_MM


def test_out_of_reach_keeps_limits_and_says_so(reach):
    q, miss = drag(reach, HOME, np.array([900.0, 0.0, 300.0]))
    assert miss > MISS_MM
    assert all(j.lo - 1e-9 <= v <= j.hi + 1e-9 for j, v in zip(JOINTS, q, strict=True))
