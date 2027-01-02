"""The simulated joint machine on the toy arm: the shared verbs drive the MuJoCo plant, Stop holds, Park lets go."""

from __future__ import annotations

import json
import time

import pytest

from hwc.mj import Scene
from hwc.serve.control.lease import Lease
from hwc.serve.simjoint import Joint
from hwc.serve.simjoint.host import SimJoints, holds, table
from hwc.serve.simjoint.plant import MujocoPlant
from tests.builder import built

RATE = {"frame_hz": 50, "ctrl_hz": 100}


class Cued(SimJoints):
    lamp = 0.0

    def cue(self, values):
        self.lamp = values["lamp"]


@pytest.fixture
def sim(tmp_path):
    project, _ = built("arm2", tmp_path)
    scene = Scene(project)
    joints = tuple(Joint(n, -1.0, 1.0, vmax=2.0, amax=8.0) for n in scene.names)
    scripts = {"wave": [(0.5, {joints[0].name: 0.4, "lamp": 1.0}), (0.5, {joints[0].name: -0.4})]}
    rows = table(joints, scripts)
    sent: list[dict] = []
    lease = Lease(rows.policy_for("emu"), table=rows, holds=holds(lambda: tmp_path, "TOY_HOLD"))
    live = Cued(sent.append, lease, robot=json.loads(project.robot_json.read_text()), joints=joints,
                plant=MujocoPlant(scene, scene.names), rate=RATE, scripts=scripts)
    return live, sent


def send(live, sent, **msg):
    before = len(sent)
    live.command(msg, 1)
    live.run_queued()
    return [m for m in sent[before:] if m.get("type") == "refused"]


def run(live, seconds):
    for _ in range(int(seconds * RATE["ctrl_hz"])):
        live.tick(1 / RATE["ctrl_hz"])


def stopped(live):
    """A Stop runs on a thread of its own: the test's ticks wait for it, or a busy computer runs a second of them first."""
    end = time.monotonic() + 10
    while live.power != "stopped":
        assert time.monotonic() < end, live.power
        time.sleep(0.001)


def test_move_reaches_the_target_and_out_of_limits_is_refused(sim):
    live, sent = sim
    assert not send(live, sent, type="move", target=[0.5, -0.3])
    run(live, 3)
    assert live.commanded == pytest.approx([0.5, -0.3]) and live.frame()["q"] == pytest.approx([0.5, -0.3], abs=0.15)
    assert send(live, sent, type="move", target=[2.0, 0.0])


def test_stop_holds_where_it_is_and_park_releases(sim):
    live, sent = sim
    send(live, sent, type="move", target=[0.8, 0.0], secs=2.0)
    run(live, 1.0)
    send(live, sent, type="power", action="stop")
    stopped(live)
    at = live.commanded.copy()
    run(live, 1.0)
    assert live.commanded == pytest.approx(at) and 0.1 < at[0] < 0.7
    assert send(live, sent, type="move", target=[0.0, 0.0])  # stopped: Enable first
    send(live, sent, type="power", action="enable")
    send(live, sent, type="park")
    run(live, 3)
    assert live.power == "off" and live.frame()["host"]["power"]["drives"] == ["off", "off"]


def test_stream_and_script_cues(sim):
    live, sent = sim
    send(live, sent, type="stream", target=[0.6, 0.2])
    run(live, 2)
    assert live.commanded == pytest.approx([0.6, 0.2]) and not live.busy()
    send(live, sent, type="script", name="wave")
    run(live, 4)
    assert live.lamp == 1.0 and live.commanded[0] == pytest.approx(-0.4) and not live.busy()


def test_release_lets_go_and_enable_holds_the_sagged_pose(sim):
    live, sent = sim
    send(live, sent, type="power", action="release")
    run(live, 0.5)
    send(live, sent, type="power", action="enable")
    assert live.commanded == pytest.approx(live.state["at"])
