"""hwc.motor.linux: the controller as a process, against the simulated slcan adapter (hwc.motor.emu.slcan), as a host drives it."""

from __future__ import annotations

import json
import math
import os
import select
import subprocess
import sys
import time
import tty
from pathlib import Path
from typing import Any

import numpy as np
import pytest

pytest.importorskip("numba", reason="the simulated drives need the motor extra")

from hwc.motor import fwcfg, wire
from hwc.motor.emu.board import Wiring
from hwc.motor.linkvocab import MPWR_ON

PAIR = Path(__file__).parent / "fixtures" / "motor" / "pair"


class Host:
    """A host on the simulation's device: sends messages, keeps the newest status and health."""

    def __init__(self, proc: subprocess.Popen, device: str, calib: dict):
        self.fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        tty.setraw(self.fd)
        self.mdef = fwcfg.machine(PAIR / "machine.h")
        self.decoder = wire.Decoder(self.mdef)
        self.sim, self.calib = proc, calib
        self.got_status: Any = None
        self.got_health: Any = None
        self.refusals: list[str] = []

    @property
    def status(self) -> Any:
        assert self.got_status is not None, "no STATUS yet"
        return self.got_status.status

    @property
    def health(self) -> Any:
        assert self.got_health is not None, "no HEALTH yet"
        return self.got_health

    def send(self, msg) -> None:
        os.write(self.fd, wire.encode(msg, self.mdef))

    def pump(self, until, timeout: float, stream=None) -> None:
        """Reads (and streams `stream()` at 200 Hz) until `until()`; fails after `timeout` s with what the machine last said."""
        end, due = time.monotonic() + timeout, 0.0
        while self.got_status is None or self.got_health is None or not until():
            now = time.monotonic()
            assert now < end, (
                f"timed out; status {self.got_status and self.status}, refusals {self.refusals}"
            )
            if stream and now >= due:
                self.send(stream())
                due = now + 0.005
            if select.select([self.fd], [], [], 0.001)[0]:
                for m in self.decoder.feed(os.read(self.fd, 4096)):
                    if isinstance(m, wire.StatusMsg):
                        self.got_status = m
                    elif isinstance(m, wire.HealthMsg):
                        self.got_health = m
                    elif getattr(m, "ok", True) is False:
                        self.refusals.append(m.text)

    def rest(self, seconds: float) -> None:
        end = time.monotonic() + seconds
        self.pump(lambda: time.monotonic() > end, seconds + 5)

    def until(self, state: str, timeout: float) -> None:
        self.pump(lambda: self.status.state == state, timeout)

    def q(self) -> np.ndarray:
        return np.array(self.status.q)

    def configure(self) -> None:
        wiring = Wiring(
            (1, 2), (1, 1), tuple(self.calib["turns"]), (0.0, 0.0), (1600, 1600)
        )
        self.send(wiring.config(2))

    def switch_on_and_enable(self) -> None:
        # (the simulated drives start unpowered, and a supply ON inside the off-dwell is refused)
        self.pump(lambda: self.health.mpwr.dwell_ms == 0, 30)
        self.send(wire.MpwrCmd(1, MPWR_ON))
        self.until("booting", 10)
        self.configure()
        self.until("off", 20)
        self.send(wire.PowerCmd(3, "enable", None))
        self.until("on", 15)

    def move(self, by: list[float], seconds: float) -> np.ndarray:
        """Ends the host-silence hold and streams a smooth move `by` rad from where the machine stands; -> the goal, reached."""
        self.pump(lambda: self.health.quiet[1] == 1, 10)
        start = self.q()
        goal = start + np.array(by)
        self.send(wire.MotionCmd(4, self.health.quiet[0]))
        t0 = time.monotonic()

        def ramp():
            s = time.monotonic() - t0
            x = min(s / seconds, 1.0)
            return wire.Target(s, start + (goal - start) * x * x * (3 - 2 * x))

        self.pump(
            lambda: np.allclose(self.q(), goal, atol=0.003), seconds + 20, stream=ramp
        )
        return goal

    def fail(self, line: str) -> None:
        assert self.sim.stdin
        self.sim.stdin.write(line + "\n")
        self.sim.stdin.flush()

    def f5s(self) -> np.ndarray:
        """The F5s the drives got since the last `mark`: (leg, s, speed rpm) each."""
        self.fail("f5")
        assert self.sim.stdout
        while True:
            line = self.sim.stdout.readline()
            assert line, "the simulation ended"
            if line.startswith("SIM f5 "):
                return np.array(json.loads(line.removeprefix("SIM f5 ")))

    def modes(self) -> list[int]:
        """The work mode (0x82) each drive holds."""
        self.fail("modes")
        assert self.sim.stdout
        while True:
            line = self.sim.stdout.readline()
            assert line, "the simulation ended"
            if line.startswith("SIM modes "):
                return json.loads(line.removeprefix("SIM modes "))

    def pid(self) -> list[str]:
        """The 0x96 gains each drive keeps: Kp, Ki, Kd, Kv."""
        self.fail("pid")
        assert self.sim.stdout
        while True:
            line = self.sim.stdout.readline()
            assert line, "the simulation ended"
            if line.startswith("SIM pid "):
                return json.loads(line.removeprefix("SIM pid "))

    def span(self) -> tuple[np.ndarray, np.ndarray]:
        """The simulation's truth since the last `mark`: the lowest and highest the axes have been, rad."""
        self.fail("span")
        assert self.sim.stdout
        while True:
            line = self.sim.stdout.readline()
            assert line, "the simulation ended"
            if line.startswith("SIM span "):
                lo, hi = json.loads(line.removeprefix("SIM span "))
                return np.array(lo), np.array(hi)


@pytest.fixture
def host(request):
    """The simulation (the fixture's params: further arguments of it) and a host on it."""
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "hwc.motor.emu.slcan",
            "--machine",
            str(PAIR),
            *getattr(request, "param", ()),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    assert proc.stdin and proc.stdout
    said: dict[str, str] = {}
    while not {"EMU_DEVICE", "EMU_CALIB"} <= said.keys():
        line = proc.stdout.readline()
        assert line, f"the simulation ended with {proc.wait()}"
        key, _, value = line.strip().partition("=")
        said[key] = value
    yield Host(proc, said["EMU_DEVICE"], json.loads(said["EMU_CALIB"]))
    proc.stdin.close()
    proc.wait(30)


def test_a_host_powers_configures_enables_and_moves_the_machine_and_its_silence_holds_it(
    host,
):
    host.switch_on_and_enable()
    assert host.modes() == [4, 5], "each drive holds the work mode its axis names"
    assert host.pid() == ["00dc001e010e0140"] * 2, (
        "a Kp/Ki that alone differs is kept: Kd/Kv is written after it"
    )
    goal = host.move([0.3, 0.2], 2.0)
    held = host.health.quiet[0]
    host.pump(lambda: host.health.quiet[0] > held, 10)
    host.rest(0.5)
    assert host.status.state == "on"
    np.testing.assert_allclose(host.q(), goal, atol=0.005)
    assert host.health.tec == (255,), (
        "the adapter's error counters are not available, never made up"
    )
    assert host.health.misses == (0, 0)


@pytest.mark.parametrize("failure", ["kill", "unplug 2"])
def test_a_port_that_dies_with_the_supply_on_comes_back_holding_with_its_angles(
    host, failure
):
    host.switch_on_and_enable()
    born, q = host.health.up_ms, host.q()
    host.fail(failure)
    host.pump(lambda: host.health.up_ms < born, 30)
    host.rest(0.5)
    assert host.health.mpwr.on, (
        "the supply is the host's switch: it did not go off with the port"
    )
    host.configure()  # (no reference: the controller kept its own, and goes on by itself)
    host.until("on", 20)
    np.testing.assert_allclose(host.q(), q, atol=0.005)


def test_a_computer_that_stands_still_comes_back_without_a_restart(host):
    host.switch_on_and_enable()
    born, q = host.health.up_ms, host.q()
    host.fail("freeze 2")
    host.rest(4)
    assert host.health.up_ms > born, "the same process"
    assert host.status.state == "on", host.status.fault
    np.testing.assert_allclose(host.q(), q, atol=0.005)


@pytest.mark.parametrize("host", [("--mjcf", str(PAIR / "loaded.xml"))], indirect=True)
def test_a_loaded_axis_does_not_sag_while_its_controller_is_killed_and_goes_on_without_a_release(
    host,
):
    host.switch_on_and_enable()
    host.move([0.0, math.radians(45)], 3.0)
    host.rest(1.0)
    born, q = host.health.up_ms, host.q()
    host.fail("mark")
    stood, _ = host.span()
    host.fail("kill")
    host.pump(lambda: host.health.up_ms < born, 30)
    host.configure()
    host.until("on", 20)
    host.rest(0.5)  # (the load swings back: the sag is measured below)
    np.testing.assert_allclose(
        host.q(),
        q,
        atol=math.radians(0.2),
        err_msg="the angle it stands at, from the kept one",
    )
    goal = host.move([0.0, math.radians(1)], 1.0)
    host.rest(1.0)
    lo, hi = host.span()
    sag, over = math.degrees(stood[1] - lo[1]), math.degrees(hi[1] - stood[1])
    print(
        f"tilt across the kill and the next move: sag {sag:.3f} deg, highest {over:+.3f} deg"
    )
    assert sag <= 0.2
    np.testing.assert_allclose(host.q(), goal, atol=math.radians(0.2))


@pytest.mark.parametrize("host", [("--mjcf", str(PAIR / "loaded.xml"))], indirect=True)
def test_a_released_machine_left_alone_takes_the_next_enable_where_it_stood(host):
    host.switch_on_and_enable()
    host.move([0.3, 0.0], 2.0)
    host.rest(1.0)  # (a release is refused while it moves)
    host.send(wire.PowerCmd(5, "release", None))
    host.until("off", 10)
    host.rest(3.0)  # (past plants.REST_S: the model's physics rests)
    q = host.q()
    host.send(wire.PowerCmd(6, "enable", None))
    host.until("on", 15)
    host.rest(1.0)
    assert host.status.state == "on", host.status.fault
    assert host.health.misses == (0, 0)
    np.testing.assert_allclose(host.q(), q, atol=math.radians(0.2))
    host.move([0.0, math.radians(5)], 1.0)


def test_a_moving_axis_is_sent_the_paths_speed_and_a_standing_one_is_left_in_peace(
    host,
):
    """A dash to each target (every F5 at the drive's top speed) and one F5 repeated while it stands are both loud on the real
    drives (gimbal, 2027-01-02)."""
    host.switch_on_and_enable()
    host.pump(lambda: host.health.quiet[1] == 1, 10)
    start = host.q()
    host.send(wire.MotionCmd(4, host.health.quiet[0]))
    t0 = time.monotonic()

    def ramp():
        s = time.monotonic() - t0
        way = s * s if s < 0.5 else s - 0.25  # up to 1 rad/s in 0.5 s
        return wire.Target(s, start + np.array([way, 0.0]))

    host.pump(lambda: time.monotonic() - t0 > 0.5, 5, stream=ramp)
    host.fail("mark")
    host.pump(lambda: time.monotonic() - t0 > 1.5, 5, stream=ramp)
    got = host.f5s()
    rpm = got[got[:, 0] == 0, 2]
    path = 1.0 * 6.0 * 60.0 / (2 * math.pi)  # (pan turns its motor six times)
    assert 0.8 * path < np.median(rpm) < 1.2 * path
    host.rest(1.0)
    host.fail("mark")
    host.rest(1.0)
    standing = host.f5s()
    assert 0 < np.sum(standing[:, 0] == 0) <= 12  # (one per FW_F5_REFRESH)


def test_replies_that_stood_in_the_usb_under_a_fast_move_are_no_restarted_drive(host):
    host.switch_on_and_enable()
    host.pump(lambda: host.health.quiet[1] == 1, 10)
    start = host.q()
    host.send(wire.MotionCmd(4, host.health.quiet[0]))
    t0, lagged = time.monotonic(), 0

    def ramp():
        nonlocal lagged
        s = time.monotonic() - t0
        if s > 1.0 + 0.2 * lagged and lagged < 5:
            host.fail("lag 0.1")
            lagged += 1
        way = s * s if s < 0.5 else s - 0.25  # up to speed in 0.5 s
        return wire.Target(
            s, start + np.array([7.0 * way, 0.0])
        )  # rad/s: 0.4 of the pan's slew

    host.pump(lambda: time.monotonic() - t0 > 2.5, 10, stream=ramp)
    assert host.status.state == "on", host.status.fault
    assert lagged == 5
