"""hwc.mj on the toy robots: address maps, base readout, frames that pass wire.check, bit-exact snapshots."""

from __future__ import annotations

import json

import numpy as np
import pytest

from hwc import wire
from hwc.mj import Scene
from hwc.project import ConfigError, load_project
from tests.toy_robot import copy_fixture


def hello(project, robot):
    return wire.hello(robot, rate=project.rate, mode=project.modes[0], modes=project.modes)


def test_address_maps_follow_the_wire_order(biped):
    project, robot = biped
    s = Scene(project)
    assert s.names == [j["name"] for j in robot["joints"]] == ["left_hip", "left_knee", "right_hip", "right_knee"]
    for n in s.names:
        jid = s.model.joint(n).id
        assert s.address(n) == (s.model.jnt_qposadr[jid], s.model.jnt_dofadr[jid])
    assert list(s.qadr) == [7, 8, 9, 10] and list(s.vadr) == [6, 7, 8, 9]  # after the free joint's 7 qpos / 6 dof
    with pytest.raises(KeyError, match="not a wire joint"):
        s.address("nope")


def test_explicit_joint_list_reorders_the_maps(tmp_path):
    root = copy_fixture("biped_lite", tmp_path / "b")
    cfg = json.loads((root / "hwc.json").read_text())
    cfg["joints"] = ["right_knee", "left_hip", "right_hip", "left_knee"]
    (root / "hwc.json").write_text(json.dumps(cfg))
    s = Scene(load_project(root))
    assert s.names == cfg["joints"] and list(s.qadr) == [10, 7, 9, 8]
    s.set_q([1, 2, 3, 4])
    assert list(s.data.qpos[7:11]) == [2, 4, 3, 1] and list(s.q()) == [1, 2, 3, 4]


def test_reset_places_the_home_pose(biped):
    project, robot = biped
    s = Scene(project)
    assert np.allclose(s.q(), [j["home"] for j in robot["joints"]])
    assert s.base() == {"p": [0.0, 0.0, 260.0], "quat": [1.0, 0.0, 0.0, 0.0]}  # home.json: 0.26 m, in mm on the wire side
    s.reset([0.1, 0.2, 0.3, 0.4])
    assert np.allclose(s.q(), [0.1, 0.2, 0.3, 0.4])
    with pytest.raises(ValueError, match="4 joints"):
        s.set_q([0, 0])


def test_frame_round_trips_through_wire_check_free_base(biped):
    project, robot = biped
    s = Scene(project)
    h = hello(project, robot)
    assert wire.check(h, s.frame(mode="stand"), robot) == []
    s.step(60)  # falls and rotates: the quaternion must stay unit
    s.set_q([0.3, 0.8, -0.2, 1.1])
    f = s.frame(mode="walk", paused=True, k=2.0, rt=0.9)
    assert wire.check(h, f, robot) == []
    assert f["q"] == [round(x, 5) for x in s.q()] and f["t"] == pytest.approx(s.data.time, abs=1e-4)
    b = s.base_m()
    assert b is not None
    p, quat = b
    assert f["base"]["p"] == [round(float(x) * 1000, 2) for x in p] and f["base"]["quat"] == [round(float(x), 6) for x in quat]
    assert abs(float(np.linalg.norm(quat)) - 1) < 1e-12 and f["base"]["p"][2] < 260.0


def test_fixed_base_frame_has_no_base(arm):
    project, robot = arm
    s = Scene(project)
    assert s.base() is None and s.base_m() is None
    f = s.frame(mode="hold")
    assert "base" not in f and wire.check(hello(project, robot), f, robot) == []


def test_snapshot_restore_is_bit_exact(biped):
    project, _ = biped
    s = Scene(project)
    s.step(25)
    snap = s.snapshot()
    s.step(100)
    a = (s.data.qpos.copy(), s.data.qvel.copy(), s.data.time)
    s.restore(snap)
    assert s.data.time == pytest.approx(25 * s.model.opt.timestep)
    s.step(100)
    assert np.array_equal(a[0], s.data.qpos) and np.array_equal(a[1], s.data.qvel) and a[2] == s.data.time
    s.restore(snap)  # the snapshot is a value: restoring twice gives the same
    s.step(100)
    assert np.array_equal(a[0], s.data.qpos)


def test_snapshot_keeps_actuator_targets(arm):
    project, _ = arm
    s = Scene(project)
    s.data.ctrl[:] = [0.5, -0.5]
    s.step(10)
    snap = s.snapshot()
    s.data.ctrl[:] = 0
    s.step(50)
    s.restore(snap)
    assert list(s.data.ctrl) == [0.5, -0.5]


def test_unknown_scene_and_bad_project_are_errors(biped, tmp_path):
    project, _ = biped
    assert Scene(project, "step").names == Scene(project).names
    with pytest.raises(ConfigError, match="'nope' is not a scene"):
        Scene(project, "nope")
    root = copy_fixture("arm2", tmp_path / "a")
    (root / "arm.xml").write_text("<mujoco><worldbody><body name='other'><joint name='j'/><geom size='1'/></body></worldbody></mujoco>")
    with pytest.raises(ConfigError, match="'base' is not a body"):
        Scene(load_project(root))


def test_mixed_hinge_slide_frame_and_targets_use_wire_units(tmp_path):
    root = copy_fixture("zoo", tmp_path / "zoo")
    scene = Scene(load_project(root))
    slide = scene.names.index("slide_y")
    hinge = next(i for i, kind in enumerate(scene.joint_types) if kind == "hinge")
    q = scene.q()
    q[slide], q[hinge] = .0123, .25
    scene.set_q(q)
    frame = scene.frame(mode="hold")
    assert frame["q"][slide] == pytest.approx(12.3)
    assert frame["q"][hinge] == pytest.approx(.25)
    decoded = wire.joint_values(frame["q"], scene.joint_types, to_wire=False)
    assert decoded[slide] == pytest.approx(.0123)
    assert decoded[hinge] == pytest.approx(.25)
