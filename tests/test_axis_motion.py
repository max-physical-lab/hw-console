"""The shaped setpoint and the saved-pose path keep their limits whatever is asked of them."""

from __future__ import annotations

import numpy as np

from hwc.serve.machine.shaper import STEP_S, Shaper
from hwc.serve.machine.spline import Path

V, A, J = np.array([180.0, 120.0]), np.array([500.0, 400.0]), np.array([4000.0, 3000.0])


def test_retargeted_and_driven_at_random_it_stays_inside_speed_acceleration_and_jerk():
    rng, shaper = np.random.default_rng(1), Shaper([0, 0], V, A, J)
    for k in range(20000):
        if k % int(rng.choice([3, 40, 300])) == 0:
            if rng.random() < 0.3:
                shaper.drive(rng.uniform(-200, 200, 2))
            else:
                speed, smooth = rng.choice([20.0, 90.0, 1e9]), rng.choice([1.0, 0.3])
                shaper.set(shaper.x + rng.uniform(-400, 400, 2), speed, smooth, together=rng.random() < 0.5)
        before = shaper.a.copy()
        shaper.step(STEP_S)
        assert np.all(np.abs(shaper.v) <= V * 1.01)
        assert np.all(np.abs(shaper.a) <= A * 1.001)
        assert np.all(np.abs(shaper.a - before) <= J * STEP_S * 1.001)


def test_a_move_past_a_turn_arrives_without_passing_and_both_axes_together():
    shaper = Shaper([0, 0], V, A, J)
    shaper.set([720.0, -90.0], together=True)
    samples, seconds = shaper.settle_time()
    x = np.array(samples)
    assert np.allclose(x[-1], [720.0, -90.0], atol=1e-3)
    assert x[:, 0].max() <= 720.001 and x[:, 1].min() >= -90.001
    assert np.allclose(x[:, 1] / -90.0, x[:, 0] / 720.0, atol=0.02)  # a straight line
    assert 4.0 < seconds < 8.0


def test_a_path_rests_at_its_ends_stretches_to_the_limits_and_a_loop_goes_round():
    points = [[0, 0], [90, 30], [200, -10], [330, 0]]
    path = Path(points, 1.0, V, A)
    h = 1 / 400
    x = np.array([path(k * h) for k in range(int(path.duration / h) + 2)])
    v = np.diff(x, axis=0) / h
    assert path.duration > 1.0  # 1 s would need more than the limits
    assert np.all(np.abs(v) <= V * 1.01) and np.all(np.abs(np.diff(v, axis=0) / h) <= A * 1.02)
    assert np.allclose(v[0], 0, atol=1) and np.allclose(x[-1], points[-1], atol=0.1)
    loop = Path(points, 8.0, V, A, loop=True)
    assert np.allclose(loop(loop.duration), [360, 0], atol=1e-6)  # closed the short way: one turn on


def test_a_rest_short_of_the_goal_is_leaned_out_and_ends():
    """A drive that stops `friction` short of its command (no integral term): the setpoint leans until it reads on the goal, then rests."""
    friction, real = 0.25, np.zeros(2)
    shaper = Shaper([0, 0], V, A, J, read=lambda: real)
    shaper.set([30.0, 30.0])
    for k in range(600):
        out = shaper.at(k * 0.01)
        real[:] = np.where(np.abs(out - real) > friction, out - np.sign(out - real) * friction, real)
    assert np.all(np.abs(real - 30.0) < 0.05) and not shaper.moving()
    stuck = Shaper([0, 0], V, A, J, read=lambda: np.zeros(2))
    stuck.set([5.0, 0.0])
    for k in range(600):
        stuck.at(k * 0.01)
    assert np.all(np.abs(stuck.offset) <= 0.6) and not stuck.moving()
