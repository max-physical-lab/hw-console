"""The clocks of an emulated machine, drawn: how far a drive's and the controller's are off. Light to import (no core library, no
world), so that a real hub's timing terms name the same spreads without loading the emulator."""

from __future__ import annotations

from hwc.motor.fwcfg import const

from .drive import DRIVE_TICK

DRIFT = 0.005  # a drive's clock off by up to +-0.5 % (bench: +0.35 % on one)
XTAL = 50e-6  # the G474's crystal: its F5 timer off its rate by up to +-50 ppm (beats the host's)


def machine_clocks(rng, n: int) -> tuple[list, tuple]:
    """A machine's clocks, drawn: each drive's (period, phase) (it serves frames off its bus on its own tick, drive.py) and
    the controller's F5 timer's."""
    tick = const("TICK")
    drives = [(DRIVE_TICK * (1 + rng.uniform(-DRIFT, DRIFT)), rng.uniform(0, DRIVE_TICK)) for _ in range(n)]
    return drives, (tick * (1 + rng.uniform(-XTAL, XTAL)), rng.uniform(0, tick))
