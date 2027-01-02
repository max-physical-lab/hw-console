"""The emulated drive's integral time (servo.py `p["ti"]`): a standing error under friction decays with it; without it, it stays."""

import math

from hwc.motor.emu.servo import Servo, load

J0, FRICTION, TARGET = 1.28e-5, 0.02, 0.005  # kg m^2, N m at the shaft, rad (inside the friction band of the P loop: 0.009)


def rest(ti: float | None) -> float:
    """The error left 6 s after a command to a shaft with Coulomb friction."""
    p = load()[0]
    servo = Servo(p if ti is None else {**p, "ti": ti})
    servo.command(0.0, TARGET, 3000.0, 0)
    theta, omega, dt, drag = 0.0, 0.0, p["dt"], FRICTION / J0 * p["dt"]
    for k in range(int(6.0 / dt)):
        omega += servo.step(k * dt, theta, omega) * dt
        omega -= math.copysign(min(drag, abs(omega)), omega)
        theta += omega * dt
    return abs(TARGET - theta)


def test_integral_takes_out_the_friction_error():
    assert rest(None) > 0.9 * TARGET and rest(0.9) < 0.02 * TARGET
