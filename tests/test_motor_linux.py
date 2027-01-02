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

from hwc.motor import fwcfg, wire  # noqa: E402
from hwc.motor.emu.board import Wiring  # noqa: E402
from hwc.motor.linkvocab import MPWR_ON  # noqa: E402

PAIR = Path(__file__).parent / "fixtures" / "motor" / "pair"


class Host:
    """A host on the simulation's device: sends messages, keeps the newest status and health."""

    def __init__(self, device: str, mdef):
        self.fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        tty.setraw(self.fd)
        self.mdef, self.decoder = mdef, wire.Decoder(mdef)
        self.status = self.health = None
        self.refusals: list[str] = []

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
    host, calib = sim
    host.rest(
        3.5
    )  # (the simulated drives start unpowered: a supply ON inside the off-dwell is refused)
    host.send(wire.MpwrCmd(1, MPWR_ON))
    host.pump(host.state("booting"), 5)
    host.send(
        Wiring((1, 2), (1, 1), tuple(calib["turns"]), (0.0, 0.0), (1600, 1600)).config(
            2
        )
    )
    host.pump(host.state("off"), 15)
    host.send(wire.PowerCmd(3, "enable", None))
    host.pump(host.state("on"), 10)

    # (enabled and then quiet: the host-silence hold, which only a MOTION ends)
    host.pump(lambda: host.health is not None and host.health.quiet[0] >= 1, 5)
    assert host.health
    start = host.q()
    goal = start + np.array([0.3, 0.2])
    host.send(wire.MotionCmd(4, host.health.quiet[0]))
    t0 = time.monotonic()

    def ramp():
        s = time.monotonic() - t0
        x = min(s / 2.0, 1.0)
        return wire.Target(s, start + (goal - start) * x * x * (3 - 2 * x))

    host.pump(lambda: np.allclose(host.q(), goal, atol=0.005), 10, stream=ramp)
    held = host.health.quiet[0]
    host.pump(lambda: host.health.quiet[0] > held, 5)
    host.rest(0.5)
    assert host.state("on")()
    np.testing.assert_allclose(host.q(), goal, atol=0.005)
    assert host.health.tec == (255,), (
        "the adapter's error counters are not available, never made up"
    )
    assert host.health.misses == (0, 0)
