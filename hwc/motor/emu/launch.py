"""The emulated controller board as a hub's child, the one way a SIM hub starts it: the hub owns the link clock the board and the daemon read,
the board runs in the hub's scheduling class (hwc.serve.qos), and its stdin's EOF (the hub's end) stops it."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from typing import NamedTuple

from hwc.motor.clock import Clock
from hwc.serve import qos

READY_S = 300.0  # a first start compiles the firmware core and numba's kernels


class Board(NamedTuple):
    proc: subprocess.Popen
    device: str
    calib: dict  # the emulator's EMU_CALIB


def launch(machine: Path, clock: Clock, mjcf: Path | None = None, include: tuple[Path, ...] = (), ready_s: float = READY_S) -> Board:
    """`clock`: the hub's, made with a `path` (hwc.motor.clock.shared_clock). The board's stderr goes where the hub's does."""
    command = [sys.executable, "-u", "-m", "hwc.motor.emu.emulator", "--machine", str(machine), "--timescale", str(clock.scale),
               "--clock", str(clock.path)]
    for directory in include:
        command += ["--include", str(directory)]
    command += [] if mjcf is None else ["--mjcf", str(mjcf)]
    said: dict[str, str] = {}
    ready = threading.Event()
    proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=os.environ | {qos.LIVE_ENV: "1"})

    def read() -> None:
        for line in proc.stdout:
            name, eq, value = line.strip().partition("=")
            if eq and name.startswith("EMU_"):
                said[name] = value
                if {"EMU_DEVICE", "EMU_CALIB"} <= said.keys():
                    ready.set()
            else:
                sys.stderr.write(line)
        ready.set()

    threading.Thread(target=read, name="emu-stdout", daemon=True).start()
    if not ready.wait(ready_s) or not {"EMU_DEVICE", "EMU_CALIB"} <= said.keys():
        proc.kill()
        raise RuntimeError(f"the emulated board did not start (exit {proc.wait()}): see the hub's log")
    return Board(proc, said["EMU_DEVICE"], json.loads(said["EMU_CALIB"]))
