"""SIM for the Linux controller (hwc/motor/linux): the same program as on the real machine, against a simulated slcan adapter.

    python -m hwc.motor.emu.slcan --machine <dir> [--mjcf <model.xml>] [--include <dir>]... [--seed 0] [--program <built port>]
        EMU_DEVICE=/dev/ttys012      (connect a host to it, as to hwc.motor.emu.emulator's)
        EMU_CALIB={"turns": [...]}

host <-> pty <-> port (hwc/motor/linux) <-> slcan ptys <-> SERVO42D models <-> plant, on the wall clock. The port's bytes to the
host pass through here, and only the motor supply's state is read off them: this process is also the host computer's relay, which
copies the state the controller reports onto the drives' supply. The adapter's USB takes the time measured on the real one.

A port that ends is started again RESTART_S later, as the machine's service manager does. Lines on stdin make the failures:
`kill` (the process dies), `freeze <s>` (the computer stands still for s), `unplug <s>` (the adapters leave the USB for s),
`lag <s>` (what the adapters have for the computer stands s in the USB, once, then comes), `cut <s>` (the drives' supply drops
outside the host for s, whatever the controller says).
`mark` starts the record of where the axes truly are, `span` says it: `SIM span [lo, ...] [hi, ...]` rad; `f5` says the F5s the
drives got since: `SIM f5 [[leg, s, speed rpm], ...]`.
Stdin's EOF stops it."""

from __future__ import annotations

import argparse
import json
import math
import os
import select
import signal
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
from .world import FACTORY, World

# One way over the adapter's USB, s, by quantile: the round trip of a read measured on the real adapter and computer (2027-01-02,
# 64000 reads: p50 1.05 ms, p99 1.56, p99.9 1.9, max 6.5) less what the drive and the bus take in the model, halved.
VERSIONS = (b"\x12\x01\x00\x09", b"\x12\x01\x00\x09\x20")  # what 0x40 answers: two batches of the same drive, both real
USB_Q = (0.0, 0.5, 0.99, 0.999, 1.0)
USB_S = (0.15e-3, 0.25e-3, 0.5e-3, 0.65e-3, 2.7e-3)
# How late the real computer's real-time thread wakes with the bus running, s, by quantile (the same day, 96000 ticks): a frame
# of the port leaves that much later than it would here.
LATE_Q = (0.0, 0.5, 0.99, 0.999, 1.0)
LATE_S = (0.0, 10e-6, 57e-6, 203e-6, 5.3e-3)
RESTART_S = 0.1  # the service manager's RestartSec
# With no frame on the buses for QUIET_AFTER_S (the drives have nothing pending) the loop gathers the ttys' bytes NAP_S at a time: waking
# for each of the port's messages is then most of its work.
QUIET_AFTER_S, NAP_S = 0.2, 0.002


class Adapter:
    """The slcan adapters as the World's firmware object: what the port wrote is what the "firmware" sends, what a drive answers
    goes back down the tty. One pty per bus."""

    fifo = 0

    def __init__(self, machine, seed: int, work: Path):
        self.machine = machine
        self.rng = np.random.default_rng(seed)
        self.now = time.monotonic
        self.t0 = self.now()
        self.paths = [
            str(work / f"can{k}") for k in range(machine.n // machine.per_bus)
        ]
        self.masters: list[int] = []
        self.slaves: list[int] = []
        self.plug()
        self.down: deque = (
            deque()
        )  # (due, bus, id, data): the port's frames on their way to the bus
        self.up: deque = deque()  # (due, bus, line): replies on their way to the port
        self.ready: list = []
        self.supply = False
        self.cut_until = 0.0  # s (t()): the drives have no supply before this (the `cut` failure)
        self.heard = 0.0  # s (t()): when the port last put something on a bus
        self.held = 0.0  # s: nothing reaches the port before this (the `lag` failure)
        self.refused = (
            0  # lines that are no slcan frame or command (a real adapter answers BELL)
        )

    def plug(self) -> None:
        for path in self.paths:
            master, slave = os.openpty()
            tty.setraw(slave)
            os.set_blocking(master, False)
            Path(path).symlink_to(os.ttyname(slave))
            self.masters.append(master)
            self.slaves.append(slave)
        self.part = [b""] * len(self.paths)

    def unplug(self) -> None:
        for fd in (*self.masters, *self.slaves):
            os.close(fd)
        for path in self.paths:
            Path(path).unlink()
        self.masters, self.slaves = [], []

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
            self.heard = self.t()
            due = self.delay(self.down, self.heard, late)
            self.down.append((due, bus, ident, data))

    def flush(self) -> None:
        while self.up and self.up[0][0] <= self.t():
            _, bus, line = self.up.popleft()
            if self.masters:
                os.write(self.masters[bus], line)

    # ---- the World's firmware object ----
    def run(self, t: float) -> None:
        while self.down and self.down[0][0] <= t:
            _, bus, ident, data = self.down.popleft()
            self.ready.append((bus, ident, data, t))
            if (
                data[0] == 0x92 and self.supply
            ):  # the drive confirms its zero (the world's model answers reads only)
                leg = bus * self.machine.per_bus + (ident - 1) % self.machine.per_bus
                self.can_rx(t, leg, bytes([0x92, 1, (ident + 0x93) & 0xFF]), t)

    @property
    def next_wake(self) -> float:
        return self.down[0][0] if self.down else math.inf

    def pop(self) -> list:
        out, self.ready = self.ready, []
        return out

    def motor_on(self) -> bool:
        return self.supply and self.t() >= self.cut_until

    def can_rx(self, t: float, leg: int, data: bytes, t_end: float) -> None:
        bus = leg // self.machine.per_bus
        line = b"t%03X%d%s\r" % (leg + 1, len(data), data.hex().upper().encode())
        self.up.append((max(self.delay(self.up, t), self.held), bus, line))

    def set_ec(self, bus: int, tec: int, rec: int) -> None:
        pass  # (the adapter reports no error counters)


class Port:
    """The port process and the pty it makes: started, and started again when it ends."""

    def __init__(self, program: Path, adapter: Adapter, work: Path):
        self.adapter, self.link = adapter, work / "link"
        self.command = [str(program), "--link", str(self.link), "--stats"]
        self.command += [x for path in adapter.paths for x in ("--can", path)]
        self.child: subprocess.Popen | None = None
        self.fd: int | None = None
        self.due = 0.0  # s (monotonic): when to start it
        self.look = 0.0  # s (monotonic): when to ask again whether it ended (a system call, not one per loop)
        self.thaw = math.inf

    def tend(self) -> None:
        now = time.monotonic()
        if now >= self.thaw and self.child:
            self.thaw = math.inf
            self.child.send_signal(signal.SIGCONT)
        if self.child and now >= self.look:
            self.look = now + RESTART_S
            if self.child.poll() is not None:
                print(f"SIM port ended with {self.child.returncode}", flush=True)
                self.close()
                self.due = now + RESTART_S
        if not self.child and self.adapter.masters and now >= self.due:
            self.link.unlink(missing_ok=True)
            self.child = subprocess.Popen(self.command, stdin=subprocess.DEVNULL)
        if self.child and self.fd is None and self.link.exists():
            self.fd = os.open(self.link, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
            tty.setraw(self.fd)

    def freeze(self, seconds: float) -> None:
        if self.child:
            self.child.send_signal(signal.SIGSTOP)
            self.thaw = time.monotonic() + seconds

    def kill(self) -> None:
        if self.child:
            self.child.kill()
            self.child.wait()

    def close(self) -> None:
        if self.fd is not None:
            os.close(self.fd)
        self.child, self.fd = None, None

    def stop(self) -> None:
        if self.child:
            self.child.send_signal(signal.SIGCONT)
            self.child.terminate()
            self.child.wait(timeout=5)
        self.close()


def fail(line: str, port: Port, adapter: Adapter, span: Span) -> float:
    """One failure line of stdin; -> when the adapters come back (inf: they are there)."""
    word, *arg = line.split()
    if word == "mark":
        span.mark()
    elif word == "span":
        span.say()
    elif word == "f5":
        span.say_f5()
    elif word == "modes":
        span.say_modes()
    elif word == "pid":
        span.say_pid()
    elif word == "lag":
        adapter.held = adapter.t() + float(arg[0])
    elif word == "cut":
        adapter.cut_until = adapter.t() + float(arg[0])
    elif word == "kill":
        port.kill()
    elif word == "freeze":
        port.freeze(float(arg[0]))
    elif word == "unplug" and adapter.masters:
        adapter.unplug()
        return time.monotonic() + float(arg[0])
    else:
        print(f"SIM no such failure: {line!r}", file=sys.stderr)
    return math.inf


def relay(fd: int, decoder: wire.Decoder, adapter: Adapter) -> bytes:
    """The port's bytes for the host; the supply state they say is copied onto the drives', as the host's relay does."""
    try:
        data = os.read(fd, 4096)
    except OSError:
        return b""  # (the port ended: tend() starts it again)
    for msg in decoder.feed(data):
        state = msg if isinstance(msg, wire.MpwrState) else getattr(msg, "mpwr", None)
        if state is not None:
            adapter.supply = bool(state.on)
    return data


class Span:
    """The lowest and highest the axes have truly been since `mark`."""

    def __init__(self, world: World):
        self.world = world
        self.mark()

    def mark(self) -> None:
        self.lo = self.hi = self.world.p.outputs().copy()
        self.since = self.world.p.t

    def take(self) -> None:
        now = self.world.p.outputs()
        self.lo, self.hi = np.minimum(self.lo, now), np.maximum(self.hi, now)

    def say(self) -> None:
        print(
            f"SIM span {json.dumps([self.lo.tolist(), self.hi.tolist()])}", flush=True
        )

    def say_f5(self) -> None:
        got = [
            [e[1], e[0], e[4]]
            for e in self.world.p.drives[0].log  # (one record, of all drives)
            if e[2] == "f5" and e[0] >= self.since
        ]
        print(f"SIM f5 {json.dumps(got)}", flush=True)

    def say_modes(self) -> None:
        modes = [regs[(0x82, None)][0] for regs in self.world.regs]
        print(f"SIM modes {json.dumps(modes)}", flush=True)

    def say_pid(self) -> None:
        kept = [
            regs[(0x96, 0)].hex() + regs[(0x96, 1)].hex() for regs in self.world.regs
        ]
        print(f"SIM pid {json.dumps(kept)}", flush=True)


def send(fd: int, buf: bytearray) -> None:
    """What `fd` takes of `buf` now; a tty whose other end ended takes nothing any more."""
    try:
        del buf[: os.write(fd, buf)]
    except BlockingIOError:
        pass
    except OSError:
        buf.clear()


def serve(world: World, adapter: Adapter, host: int, port: Port, mdef) -> None:
    decoder = wire.Decoder(mdef, (wire.T_HEALTH, wire.T_MPWRST))  # (all that says the supply)
    to_port, to_host = bytearray(), bytearray()
    replug, span = math.inf, Span(world)
    while True:
        if time.monotonic() >= replug:
            adapter.plug()
            replug = math.inf
        port.tend()
        due = min(
            [
                adapter.next_wake,
                adapter.up[0][0] if adapter.up else math.inf,
                adapter.t() + 1e-3,
            ]
        )
        fd = port.fd
        if fd is None:
            to_port.clear()
        reads = [*adapter.masters, host, sys.stdin.fileno()]
        if fd is not None:
            reads.append(fd)
        writes = [f for f, b in ((fd, to_port), (host, to_host)) if f is not None and b]
        if adapter.t() - adapter.heard > QUIET_AFTER_S:
            time.sleep(NAP_S)
        ready, _, _ = select.select(
            reads, writes, [], max(due - adapter.t(), 0.0)
        )
        if sys.stdin.fileno() in ready:
            said = os.read(sys.stdin.fileno(), 4096)
            if not said:
                return
            for line in said.decode().splitlines():
                replug = min(replug, fail(line, port, adapter, span))
        for bus, can in enumerate(adapter.masters):
            if can in ready:
                adapter.read(bus)
        if host in ready:
            to_port += os.read(host, 4096)
        if fd is not None and fd in ready:
            to_host += relay(fd, decoder, adapter)
        world.advance(adapter.t())
        world.emit()
        span.take()
        adapter.flush()
        # at once, not on the next round: a select per message doubled the loop (what a tty does not take waits for it to be writable)
        for f, buf in ((fd, to_port), (host, to_host)):
            if f is not None and buf:
                send(f, buf)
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
    work = Path(tempfile.mkdtemp(prefix="slcan-sim-"))
    adapter = Adapter(m, args.seed, work)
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
        regs=[{**FACTORY, (0x40, None): VERSIONS[i % 2]} for i in range(m.n)],
    )
    for drive in world.p.drives:
        drive.cut()  # (dark until the relay closes)
    program = args.program or work / "port"
    if args.program is None:
        linux_build.build(machine, program)
    port = Port(program, adapter, work)
    try:
        host, slave = os.openpty()
        tty.setraw(slave)  # (kept open: the pty never hangs up)
        os.set_blocking(host, False)
        frame_time(
            1, b"\0"
        )  # (compiled now, not in the loop: drives would read as silent)
        adapter.t0 = adapter.now() - world.p.t  # the world's clock starts with the loop
        print(f"EMU_DEVICE={os.ttyname(slave)}", flush=True)
        print(f"EMU_CALIB={json.dumps({'turns': list(calib.turns)})}", flush=True)
        serve(world, adapter, host, port, fwcfg.machine(build.header))
    finally:
        port.stop()


if __name__ == "__main__":
    main()
