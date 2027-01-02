"""The emulated controller board as a hub's child, the one way a hub starts it: it reads the link time of the hub's shared clock file, says its
device and calibration on two lines of stdout, and stops at its stdin's EOF (the hub's end). It runs in the hub's scheduling class when the hub
is a live process (hwc.serve.qos). After the two lines both pipes are the caller's."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from typing import Any, NamedTuple

READY_S = 300.0  # a first start compiles the firmware core and numba's kernels


class Board(NamedTuple):
    proc: subprocess.Popen
    device: str
    calib: dict  # the emulator's EMU_CALIB


def launch(clock_path: str | None, options: list[str], module: str = "hwc.motor.emu.emulator", ready_s: float = READY_S, **popen: Any) -> Board:
    """`clock_path`: the file of the clock the caller owns (hwc.motor.clock.shared_clock); None: `module` runs on the wall
    clock and takes no --clock. `options`: `module`'s own flags. `popen`: cwd,
    pass_fds. The board's stderr goes where the caller's does. RuntimeError when it does not come up."""
    command = [sys.executable, "-u", "-m", module, *options, *(["--clock", clock_path] if clock_path else [])]
    proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, **popen)
    said: dict[str, str] = {}

    def read() -> None:
        while len(said) < 2 and proc.stdout and (line := proc.stdout.readline()):
            name, eq, value = line.strip().partition("=")
            if eq and name in ("EMU_DEVICE", "EMU_CALIB"):
                said[name] = value
            else:
                sys.stderr.write(line)

    reader = threading.Thread(target=read, name="emu-ready", daemon=True)
    reader.start()
    reader.join(ready_s)
    if len(said) == 2:
        return Board(proc, said["EMU_DEVICE"], json.loads(said["EMU_CALIB"]))
    proc.kill()
    code = proc.wait()
    reader.join(2.0)
    for pipe in (proc.stdin, None if reader.is_alive() else proc.stdout):
        if pipe is not None:
            try:
                pipe.close()
            except OSError:  # (a flush to a dead child: nothing to deliver)
                pass
    raise RuntimeError(f"the emulated board did not come up within {ready_s:.0f} s (it said {said}, exit {code})")
