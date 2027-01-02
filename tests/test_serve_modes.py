from types import SimpleNamespace

import numpy as np
import pytest

from hwc.serve.machine.brake import BRAKE_SHARE, Brake, stop_mode
from hwc.serve.machine.modes import Follow, Hold, at_rest, cut

A_LIM = 1000.0


def host(mode, ticks, reachable=True):
    ik = SimpleNamespace(reach=lambda x, q: (x, np.full(len(x), reachable)))
    return SimpleNamespace(mode=mode, ticks=ticks, setpoint=np.array([9.0, 9.0]), q=np.zeros(2), ik=ik)


def moving(v):
    return [(0.0, np.zeros(2)), (0.1, np.array([v * 0.1, 0.0]))]


def test_a_moving_command_brakes_to_rest_within_the_cap():
    v = np.radians(40.0)
    got = stop_mode(host(Follow(lambda t: np.zeros(2)), moving(v)), None, A_LIM)
    assert isinstance(got, Brake) and got.T == pytest.approx(40.0 / (BRAKE_SHARE * A_LIM))
    end = got.pose(got.t0 + 10, None)
    assert end == pytest.approx(got.target) and got.target[0] == pytest.approx(v * 0.1 + v * got.T / 2)
    assert stop_mode(host(got, moving(v)), "move", A_LIM) is got and got.label == "move"


@pytest.mark.parametrize("ticks,reachable", [([], True), (moving(0.0), True), (moving(1.0), False)])
def test_without_a_known_velocity_it_holds_the_setpoint(ticks, reachable):
    got = stop_mode(host(Follow(lambda t: np.zeros(2)), ticks, reachable), "idle", A_LIM)
    assert type(got) is Hold and got.target == pytest.approx([9.0, 9.0])


def test_a_hold_keeps_its_own_pose_and_is_at_rest():
    h = host(Hold([1.0, 2.0], "move"), moving(1.0))
    got = stop_mode(h, None, A_LIM)
    assert got.target == pytest.approx([1.0, 2.0]) and got.label == "move"
    assert at_rest(SimpleNamespace(host=h))


def test_the_first_cut_stands():
    mode = SimpleNamespace(cut=None, dropped=None)
    cut(SimpleNamespace(mode=mode), "stop")
    cut(SimpleNamespace(mode=mode), "later")
    assert mode.cut == "stop"
