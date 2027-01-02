"""SIM for the Linux controller (hwc/motor/linux): the same program as on the real machine, against a simulated slcan adapter.

    python -m hwc.motor.emu.slcan --machine <dir> [--mjcf <model.xml>] [--include <dir>]... [--seed 0] [--program <built port>]
        EMU_DEVICE=/dev/ttys012      (connect a host to it, as to hwc.motor.emu.emulator's)
        EMU_CALIB={"turns": [...]}

host <-> pty <-> port (hwc/motor/linux) <-> slcan ptys <-> SERVO42D models <-> plant, on the wall clock. The port's bytes to the
host pass through here, and only the motor supply's state is read off them: this process is also the host computer's relay, which
copies the state the controller reports onto the drives' supply. The adapter's USB takes the time measured on the real one.
Stdin's EOF stops it."""

from __future__ import annotations

import argparse
import json
import math
import os
import select
import subprocess
import sys
import tempfile
import time
import tty
from collections import deque
from pathlib import Path

import numpy as np

from hwc.motor import fwcfg, wire
from hwc.motor.linux import build as linux_build

from . import lib
from .board import wiring
from .can import frame_time
from .clocks import machine_clocks
from .emulator import machine_build
from .plants import CrudePlant, MjcfPlant
from .record import KEEP, record
from .world import World

# One way over the adapter's USB, s, by quantile: the round trip of a read measured on the real adapter and computer (2027-01-02,
# 64000 reads: p50 1.05 ms, p99 1.56, p99.9 1.9, max 6.5) less what the drive and the bus take in the model, halved.
USB_Q = (0.0, 0.5, 0.99, 0.999, 1.0)
USB_S = (0.15e-3, 0.25e-3, 0.5e-3, 0.65e-3, 2.7e-3)
# How late the real computer's real-time thread wakes with the bus running, s, by quantile (the same day, 96000 ticks): a frame
# of the port leaves that much later than it would here.
LATE_Q = (0.0, 0.5, 0.99, 0.999, 1.0)
LATE_S = (0.0, 10e-6, 57e-6, 203e-6, 5.3e-3)


class Adapter:
    """The slcan adapters as the World's firmware object: what the port wrote is what the "firmware" sends, what a drive answers
    goes back down the tty. One pty per bus."""

    fifo = 0

    def __init__(self, machine, seed: int):
        self.machine = machine
        self.rng = np.random.default_rng(seed)
        self.now = time.monotonic
        self.t0 = self.now()
        self.masters: list[int] = []
        self.paths: list[str] = []
        for _ in range(machine.n // machine.per_bus):
            master, slave = os.openpty()
            tty.setraw(slave)
            os.set_blocking(master, False)
            self.masters.append(master)
            self.paths.append(os.ttyname(slave))
        self.part = [b""] * len(self.masters)
        self.down: deque = (
            deque()
        )  # (due, bus, id, data): the port's frames on their way to the bus
        self.up: deque = deque()  # (due, bus, line): replies on their way to the port
        self.ready: list = []
        self.supply = False
        self.refused = (
            0  # lines that are no slcan frame or command (a real adapter answers BELL)
        )

    def t(self) -> float:
        return self.now() - self.t0

    def delay(self, queue: deque, t: float, late: float = 0.0) -> float:
        d = t + late + float(np.interp(self.rng.random(), USB_Q, USB_S))
        return max(d, queue[-1][0]) if queue else d  # (a tty keeps the order)

    def read(self, bus: int) -> None:
        *lines, self.part[bus] = (
            self.part[bus] + os.read(self.masters[bus], 4096)
        ).split(b"\r")
        for s in lines:
            if s[:1] in (b"C", b"S", b"O"):
                continue
            try:
                ident, n = int(s[1:4], 16), int(s[4:5])
                data = bytes.fromhex(s[5:].decode())
                if s[:1] != b"t" or len(data) != n:
                    raise ValueError
            except ValueError:
                self.refused += 1
                os.write(self.masters[bus], b"\a")
                continue
            late = float(np.interp(self.rng.random(), LATE_Q, LATE_S))
            due = self.delay(self.down, self.t(), late)
            self.down.append((due, bus, ident, data))

    def flush(self) -> None:
        while self.up and self.up[0][0] <= self.t():
            _, bus, line = self.up.popleft()
            os.write(self.masters[bus], line)

    # ---- the World's firmware object ----
    def run(self, t: float) -> None:
        while self.down and self.down[0][0] <= t:
            _, bus, ident, data = self.down.popleft()
            self.ready.append((bus, ident, data, t))

    @property
    def next_wake(self) -> float:
        return self.down[0][0] if self.down else math.inf

    def pop(self) -> list:
        out, self.ready = self.ready, []
        return out

    def motor_on(self) -> bool:
        return self.supply

    def can_rx(self, t: float, leg: int, data: bytes, t_end: float) -> None:
        bus = leg // self.machine.per_bus
        line = b"t%03X%d%s\r" % (leg + 1, len(data), data.hex().upper().encode())
        self.up.append((self.delay(self.up, t), bus, line))

    def set_ec(self, bus: int, tec: int, rec: int) -> None:
        pass  # (the adapter reports no error counters)


def serve(world: World, adapter: Adapter, host: int, port: int, mdef) -> None:
    decoder = wire.Decoder(mdef)
    to_port, to_host = bytearray(), bytearray()
    while True:
        due = min(
            [
                adapter.next_wake,
                adapter.up[0][0] if adapter.up else math.inf,
                adapter.t() + 1e-3,
            ]
        )
        reads = [*adapter.masters, host, port, sys.stdin.fileno()]
        writes = [fd for fd, b in ((port, to_port), (host, to_host)) if b]
        ready, writable, _ = select.select(
            reads, writes, [], max(due - adapter.t(), 0.0)
        )
        if sys.stdin.fileno() in ready and not os.read(sys.stdin.fileno(), 4096):
            return
        for bus, fd in enumerate(adapter.masters):
            if fd in ready:
                adapter.read(bus)
        if host in ready:
            to_port += os.read(host, 4096)
        if port in ready:
            data = os.read(port, 4096)
            to_host += data
            for msg in decoder.feed(data):
                state = (
                    msg
                    if isinstance(msg, wire.MpwrState)
                    else getattr(msg, "mpwr", None)
                )
                if state is not None:
                    adapter.supply = bool(state.on)
        world.advance(adapter.t())
        world.emit()
        adapter.flush()
        for fd, buf in ((port, to_port), (host, to_host)):
            if fd in writable and buf:
                try:
                    del buf[: os.write(fd, buf)]
                except BlockingIOError:
                    pass
        del to_host[:-8192]  # (no host reading: a real tty would drop them too)


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    ap.add_argument(
        "--machine",
        required=True,
        type=Path,
        help="the directory of machine.h, board.h and sim.toml",
    )
    ap.add_argument(
        "--include",
        action="append",
        default=[],
        type=Path,
        help="a further include directory",
    )
    ap.add_argument(
        "--mjcf",
        default=None,
        help="the machine's model (without it: a unit inertia on each shaft)",
    )
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument(
        "--program",
        type=Path,
        default=None,
        help="the built port (default: built here)",
    )
    args = ap.parse_args(argv)
    machine = args.machine.resolve()
    build, sim = machine_build(machine, tuple(x.resolve() for x in args.include))
    m = lib.machine(build)
    rng = np.random.default_rng(args.seed)
    clocks, abs0, log = (
        machine_clocks(rng, m.n)[0],
        rng.uniform(0, 2 * math.pi, m.n),
        record(KEEP),
    )
    if args.mjcf is None:
        h, ratio = math.radians(0.5), np.array(m.ratio)
        plant = CrudePlant(
            abs0, clocks, ratio * rng.uniform(-h, h, m.n), log, ratio, build.vdc
        )
    else:
        plant = MjcfPlant(args.mjcf, abs0, clocks, log, m.ratio, sim, build.vdc)
    calib, _ = wiring(m, abs0, plant.outputs(), np.zeros(m.n))
    adapter = Adapter(m, args.seed)
    world = World(
        abs0,
        None,
        None,
        clocks,
        fw=adapter,
        plant=lambda _: plant,
        log=log,
        seed=args.seed,
        keep=KEEP,
    )
    for drive in world.p.drives:
        drive.cut()  # (dark until the relay closes)
    work = Path(tempfile.mkdtemp(prefix="slcan-sim-"))
    program = args.program or work / "port"
    if args.program is None:
        linux_build.build(machine, program)
    link = work / "link"
    cans = [x for path in adapter.paths for x in ("--can", path)]
    child = subprocess.Popen(
        [str(program), *cans, "--link", str(link), "--stats"], stdin=subprocess.DEVNULL
    )
    try:
        # (the port says its adapters' open commands before its link appears; read them so its writes never wait)
        while not link.exists():
            if child.poll() is not None:
                raise SystemExit(f"the port ended with {child.returncode}")
            for bus, fd in enumerate(adapter.masters):
                if select.select([fd], [], [], 0.01)[0]:
                    adapter.read(bus)
        port = os.open(link, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        tty.setraw(port)
        host, slave = os.openpty()
        tty.setraw(slave)  # (kept open: the pty never hangs up)
        os.set_blocking(host, False)
        device = os.ttyname(slave)
        frame_time(
            1, b"\0"
        )  # (compiled now, not in the loop: drives would read as silent)
        adapter.t0 = adapter.now() - world.p.t  # the world's clock starts with the loop
        print(f"EMU_DEVICE={device}", flush=True)
        print(f"EMU_CALIB={json.dumps({'turns': list(calib.turns)})}", flush=True)
        serve(world, adapter, host, port, fwcfg.machine(build.header))
    finally:
        child.terminate()
        child.wait(timeout=5)


if __name__ == "__main__":
    main()
