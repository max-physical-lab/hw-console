"""hwc.motor.linux: the controller as a process, against the simulated slcan adapter (hwc.motor.emu.slcan), as a host drives it."""

from __future__ import annotations

import json
import os
import select
import subprocess
import sys
import time
import tty
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("numba", reason="the simulated drives need the motor extra")

from hwc.motor import fwcfg, wire
from hwc.motor.emu.board import Wiring
from hwc.motor.linkvocab import MPWR_ON

PAIR = Path(__file__).parent / "fixtures" / "motor" / "pair"


class Host:
    """A host on the simulation's device: sends messages, keeps the newest status and health."""

    def __init__(self, device: str, mdef):
        self.fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        tty.setraw(self.fd)
        self.mdef, self.decoder = mdef, wire.Decoder(mdef)
        self.status = self.health = None
        self.refusals: list[str] = []
        self.calib: dict = {}
        self.sim: subprocess.Popen | None = None

    def send(self, msg) -> None:
        os.write(self.fd, wire.encode(msg, self.mdef))

    def pump(self, until, timeout: float, stream=None) -> None:
        """Reads (and streams `stream()` at 200 Hz) until `until()`; fails after `timeout` s with what the machine last said."""
        end, due = time.monotonic() + timeout, 0.0
        while not until():
            now = time.monotonic()
            assert now < end, (
                f"timed out; status {self.status and self.status.status}, refusals {self.refusals}"
            )
            if stream and now >= due:
                self.send(stream())
                due = now + 0.005
            if select.select([self.fd], [], [], 0.001)[0]:
                for m in self.decoder.feed(os.read(self.fd, 4096)):
                    if isinstance(m, wire.StatusMsg):
                        self.status = m
                    elif isinstance(m, wire.HealthMsg):
                        self.health = m
                    elif getattr(m, "ok", True) is False:
                        self.refusals.append(m.text)

    def rest(self, seconds: float) -> None:
        end = time.monotonic() + seconds
        self.pump(lambda: time.monotonic() > end, seconds + 5)

    def configure(self) -> None:
        self.send(
            Wiring(
                (1, 2), (1, 1), tuple(self.calib["turns"]), (0.0, 0.0), (1600, 1600)
            ).config(2)
        )

    def switch_on_and_enable(self) -> None:
        # (the simulated drives start unpowered, and a supply ON inside the off-dwell is refused)
        self.pump(
            lambda: self.health is not None and self.health.mpwr is not None and self.health.mpwr.dwell_ms == 0, 30
        )
        self.send(wire.MpwrCmd(1, MPWR_ON))
        self.pump(self.state("booting"), 10)
        self.configure()
        self.pump(self.state("off"), 20)
        self.send(wire.PowerCmd(3, "enable", None))
        self.pump(self.state("on"), 15)

    def fail(self, line: str) -> None:
        assert self.sim and self.sim.stdin
        self.sim.stdin.write(line + "\n")
        self.sim.stdin.flush()

    def state(self, name: str):
        return lambda: self.status is not None and self.status.status.state == name

    def q(self) -> np.ndarray:
        assert self.status
        return np.array(self.status.status.q)


@pytest.fixture
def sim():
    proc = subprocess.Popen(
        [sys.executable, "-m", "hwc.motor.emu.slcan", "--machine", str(PAIR)],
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
    yield (
        Host(said["EMU_DEVICE"], fwcfg.machine(PAIR / "machine.h")),
        json.loads(said["EMU_CALIB"]),
    )
    proc.stdin.close()
    proc.wait(30)


def test_a_host_powers_configures_enables_and_moves_the_machine_and_its_silence_holds_it(
    sim,
):
    host = sim
    host.switch_on_and_enable()

    # (enabled and then quiet: the host-silence hold, which only a MOTION ends)
    host.pump(lambda: host.health.quiet[0] >= 1, 10)
    start = host.q()
    goal = start + np.array([0.3, 0.2])
    host.send(wire.MotionCmd(4, host.health.quiet[0]))
    t0 = time.monotonic()

    def ramp():
        s = time.monotonic() - t0
        x = min(s / 2.0, 1.0)
        return wire.Target(s, start + (goal - start) * x * x * (3 - 2 * x))

    host.pump(lambda: np.allclose(host.q(), goal, atol=0.005), 20, stream=ramp)
    held = host.health.quiet[0]
    host.pump(lambda: host.health.quiet[0] > held, 10)
    host.rest(0.5)
    assert host.state("on")()
    np.testing.assert_allclose(host.q(), goal, atol=0.005)
    assert host.health.tec == (255,), (
        "the adapter's error counters are not available, never made up"
    )
    assert host.health.misses == (0, 0)


@pytest.mark.parametrize("failure", ["kill", "unplug 2"])
def test_a_port_that_dies_with_the_supply_on_comes_back_saying_so_and_holding_the_drives(
    sim, failure
):
    host = sim
    host.switch_on_and_enable()
    born = host.health.up_ms
    host.fail(failure)
    host.pump(lambda: host.health.up_ms < born, 30)
    host.rest(0.5)
    assert host.health.mpwr.on, (
        "the supply is the host's switch: it did not go off with the port"
    )
    host.configure()
    host.pump(host.state("fault"), 20)
    print(f"after {failure}: {host.status.status.fault}")
    assert "motor power off" not in host.status.status.fault
    assert host.health.mpwr.on


def test_a_computer_that_stands_still_comes_back_without_a_restart(sim):
    host = sim
    host.switch_on_and_enable()
    born, q = host.health.up_ms, host.q()
    host.fail("freeze 2")
    host.rest(4)
    assert host.health.up_ms > born, "the same process"
    assert host.state("on")(), host.status.status.fault
    np.testing.assert_allclose(host.q(), q, atol=0.005)
