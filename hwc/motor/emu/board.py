"""The emulated machine as a whole: the C firmware (app.py AppC, the real build's safety layer on) over the co-simulation
world (world.py, its drives keeping their settings page), on a plant adapter (plants.py). Cold: the firmware boots from the
host's CONFIG; its wiring (`calib`: the CONFIG the host must send, with the homing turn counts of where the axes landed
against what the encoders say) is what a host reads from the emulator.

`bring_up`: the machine as a session left it (on, at pose 0, holding): configured, enabled and walked to pose 0 by a stand-in
host in link time before anyone connects, and that host goes on holding it (`Ghost`) until a real one speaks (the firmware
faults a silent PC after 250 ms)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from hwc.motor import wire
from hwc.motor.fwcfg import const, machine_const
from hwc.motor.linkvocab import MPWR_ON, ConfigCmd
from hwc.motor.rate import FIRMWARE_HZ

from . import app as A
from . import lib as c
from . import world as emu_world
from .drive import DRIVE_TICK, REPLY_LATE
from .drivelink import abs_qz
from .plants import Plant
from .record import Record

FIFO = 3  # the G474's CAN TX FIFO depth per bus (hal_can.c TXQ)
FW_ID = 0xC0DE  # what the emulated firmware reports (the real build's is a hash of its source)
WALK_RATE = math.radians(3.0)  # rad/s a booted machine's axes are walked to pose 0 at
STREAM = 1 / FIRMWARE_HZ  # s: the host's stream period
DRIFT = 0.005  # a drive's clock off by up to +-0.5 % (bench: +0.35 % on one)
XTAL = 50e-6  # the G474's crystal: its F5 timer off its rate by up to +-50 ppm (beats the host's)


def machine_clocks(rng, n: int) -> tuple[list, tuple]:
    """A machine's clocks, drawn: each drive's (period, phase) (it serves frames off its bus on its own tick, drive.py) and
    the controller's F5 timer's."""
    tick = const("TICK")
    drives = [(DRIVE_TICK * (1 + rng.uniform(-DRIFT, DRIFT)), rng.uniform(0, DRIVE_TICK)) for _ in range(n)]
    return drives, (tick * (1 + rng.uniform(-XTAL, XTAL)), rng.uniform(0, tick))


def dwell_s(build: c.Build) -> float:
    """s: the off-dwell the board refuses a supply ON inside (FW_MPWR_DWELL_S)."""
    return float(machine_const("MPWR_DWELL_S", build.header))


def zero_error(abs0: np.ndarray, ratio: float | np.ndarray) -> np.ndarray:
    """The encoders' zero error by drive, output rad: q = output + err, within half a motor turn."""
    turn = 2 * math.pi / ratio
    return (abs0 / ratio + turn / 2) % turn - turn / 2


def homing_turns(
    abs0: np.ndarray,
    land: np.ndarray,
    ratio: float | np.ndarray,
    err: np.ndarray | None = None,
) -> np.ndarray:
    """The homing turn counts that put each drive's q at its encoder angle `land` plus `err` (output rad): the single-turn encoder's fraction, as the
    firmware reads it (the 14-bit count, abs_qz: the readback's own quantizer, #835). `err`: the zero error of the frame the host's calibration
    is in (q = output + err); None: the magnets' own, within half a turn.
    A calibration's turns and zero are one measurement, so they share a frame: a machine whose magnets moved since (a hidden zero) gives `err` of the
    frame the host knows, never the magnets' own window, or a drive whose residue crossed the single-turn wrap would carry a whole turn the zero does not (#442)."""
    frac = abs_qz((ratio * land + abs0) % (2 * math.pi)) / ratio
    return np.round((land + (zero_error(abs0, ratio) if err is None else err) - frac) / (2 * math.pi / ratio)).astype(
        int
    )


@dataclass(frozen=True)
class Wiring:
    """The identity wiring of a machine and where its axes landed: what a host's CONFIG needs."""

    legmap: tuple
    sign: tuple
    turns: tuple
    zero: tuple
    current_ma: tuple
    meta: dict = field(default_factory=dict)

    def config(self, seq: int = 0) -> ConfigCmd:
        return ConfigCmd(seq, self.legmap, self.sign, self.turns, self.current_ma, None)


@dataclass
class Board:
    world: emu_world.World
    app: A.AppC
    calib: Any  # a Wiring, or the machine host's calibration (the same fields and `config`)
    err: np.ndarray  # the encoders' zero error by drive, output rad (q = output + err)
    ghost: Ghost | None = None  # a booted machine's stand-in host, until a real one speaks
    app_kw: dict | None = None  # how the firmware is built (AppC's: fifo, lib), for a reboot
    powered: bool = False  # `build`'s: the supply's switch was closed at the boot

    def reboot(self, reset: int, switched: bool = False) -> None:
        """The firmware powers up again (reset cause `reset`), the drives and the shafts as they are. On a `powered` board that is the MCU
        reset under live drives of a fixture (the C core reads no switch: `drives_switched` False, as that fixture always had it, #594): the boot is as fast
        as the drives' state allows, and a `power motor off` after it is the no-op the build's own start no longer has; on the bench a reset darkens the
        supply (#511), which the unpowered board's reboot does. `switched`: a `powered` board's core reads the switch as the bench's does (the boot's FW_UP_READY of
        silence before the first angle, #599), the supply as it stood."""
        kw = {
            **(self.app_kw or {}),
            **({"drives_switched": False} if self.powered and not switched else {}),
        }
        self.app = self.world.fw = A.AppC(self.world.m.build, self.world.p.t, reset, fw_id=FW_ID, **kw)
        if self.powered:
            self.world._pin = (
                self.world._pin_now()
            )  # (the unswitched core's pin is no edge: the supply stays, as the fixture's reset always left it)
        self.world.sent.clear()


def assemble(
    build: c.Build,
    p: Plant,
    abs0: np.ndarray,
    clocks: list,
    log: Record,
    calib: Any,
    err: np.ndarray,
    *,
    fifo: int = FIFO,
    lib=None,
    jitter: tuple[float, float] | None = REPLY_LATE,
    seed: int = 0,
    keep: int | None = None,
    addr: list | None = None,
    powered: bool = False,
) -> Board:
    """The controller over plant `p` (its drives' links record into `log`). `fifo`: the port's TX FIFO depth (the G474's 3;
    0: unbounded); `lib`: another build of the core; `jitter`: the drives' reply lateness (world.py `_late`; None: none);
    `keep`: the newest entries each record keeps. `powered`: the supply switch is closed at the boot and the board
    configured; else every drive is dark until the host's `power motor on`, as on the bench."""
    # (the board's drives are fed through the supply's switch, which starts off; `powered` closes it below)
    kw = {"fifo": fifo, "lib": lib, "drives_switched": True}
    # (no calibration: the boot waits for the host's CONFIG; `powered`: booted a dwell ago, so the switch may close now)
    app = A.AppC(build, p.t - (dwell_s(build) + 0.01 if powered else 0.0), 0, fw_id=FW_ID, **kw)
    world = emu_world.World(
        abs0,
        None,
        None,
        clocks,
        fw=app,
        plant=lambda _: p,
        log=log,
        jitter=jitter,
        seed=seed,
        keep=keep,
        addr=addr,
        believed=calib.legmap,
    )  # (the CONFIG the host sends is the identity legmap, whatever the wiring)
    board = Board(world, app, calib, err, None, kw, powered)
    if powered:
        switch_on(board, dwelt=True)
        configure(board)  # (the host's CONFIG of the same wiring leaves a firmware that is off as it is)
    else:
        for dv in world.p.drives:
            dv.cut()  # (a `fault <leg> mute off` brings one back at once, disabled: DriveLink.fed)
    return board


def wiring(m: c.Machine, abs0: np.ndarray, land: np.ndarray, enc0: np.ndarray) -> tuple[Wiring, np.ndarray]:
    """The identity wiring of `m` with its axes landed at `land` and its encoders at `enc0` at pose 0, and the zero error."""
    ratio = np.array(m.ratio)
    err = zero_error(abs0, ratio)
    turns = tuple(int(k) for k in homing_turns(abs0, land, ratio, err))
    zero = tuple(float(z - e) for z, e in zip(enc0, err, strict=True))
    legs, ones = tuple(range(1, m.n + 1)), (1,) * m.n
    return Wiring(legs, ones, turns, zero, (m.current_ma,) * m.n), err


class Ghost:
    """A stand-in host: 800 Hz TARGETs for `q` with tags of its own (negative: before any real host's), until `board` hears a real one."""

    def __init__(self, board: Board, q):
        self.board = board
        self.q = np.asarray(q, float)
        self.k = 0
        self.next = board.world.p.t

    def feed(self, t: float) -> None:
        while self.next <= t:
            self.board.app.rx(
                t,
                wire.encode(wire.Target(-1e3 + self.k * STREAM, self.q), self.board.app.mdef),
            )
            self.k, self.next = self.k + 1, self.next + STREAM

    def next_due(self) -> float:
        return self.next


def run_to(board: Board, t_end: float, ghost: Ghost | None = None) -> None:
    """The world on to `t_end` (plant s), the ghost's frames fed as they fall due."""
    w = board.world
    while w.p.t < t_end:
        step_to = min(t_end, ghost.next_due() if ghost else t_end)
        w.advance(max(step_to, w.p.t + w.p.dt))
        if ghost:
            ghost.feed(w.p.t)
        w.emit()


def wait_state(board: Board, state: str, limit: float, ghost: Ghost | None = None) -> None:
    end = board.world.p.t + limit
    while board.app.state != state:
        if board.world.p.t > end:
            raise RuntimeError(
                f"the emulated firmware did not reach {state!r} in {limit} s: {board.app.state} {board.app.status(0.0)['fault']!r}"
            )
        run_to(board, board.world.p.t + 0.01, ghost)


def switch_on(board: Board, dwelt: bool = False) -> None:
    """The host's `power motor on`, as the bench's host gives it: MPWR ON, then the drives power up by themselves (each in its own time, world.py
    motor), and the run waits for the last one to be over (UP_MAX: the last enable, the wait, the boot's reads). `dwelt`: the firmware booted a dwell ago
    (a powered start's), the off-dwell needs no run."""
    w, app = board.world, board.app
    if not dwelt:
        run_to(board, w.p.t + dwell_s(w.m.build))  # the off-dwell first: the core refuses an ON inside it
    app.rx(w.p.t, wire.encode(wire.MpwrCmd(1, MPWR_ON), app.mdef))
    w.emit()
    run_to(board, w.p.t + w.m.build.up[1][1] + const("UP_READY") + 0.25)


def configure(board: Board) -> None:
    """The board's own CONFIG (by a stand-in host), and the run to its `off`: the boot's reads and waits are over."""
    w, app = board.world, board.app
    app.rx(w.p.t, wire.encode(board.calib.config(1), app.mdef))
    w.emit()
    wait_state(board, "off", 10)


def bring_up(board: Board) -> Ghost:
    """CONFIG, Enable and a walk to pose 0 (output 0), by a stand-in host; the ghost that keeps holding it is left on `board.ghost`."""
    w, app = board.world, board.app
    if not app.motor_on():  # the bench's start is dark: the supply goes on first, the drives power up, then the CONFIG
        switch_on(board)
    if app.state != "off":  # (a powered start's CONFIG is done)
        configure(board)
        app.up_bytes()  # (no host was there: the switch's and the CONFIG's answers are nobody's, as in bring_up)
    run_to(board, w.p.t + 0.5)  # (the drives answered; the platform at rest: Enable refuses while it moves)
    app.prove(False)  # (the start is a machine left on: its Enable was made, check stroke and all, before)
    app.rx(w.p.t, wire.encode(wire.PowerCmd(2, "enable", None), app.mdef))
    w.emit()
    start = w.p.outputs() + board.err  # (in the firmware's own coordinates: what its q says)
    ghost = Ghost(board, start)
    wait_state(board, "on", 10, ghost)
    app.prove(True)
    t0, walk = w.p.t, float(np.abs(start - board.err).max() / WALK_RATE)
    while w.p.t < t0 + walk + 1.0:
        ghost.q = board.err + (start - board.err) * max(0.0, 1.0 - (w.p.t - t0) / walk)
        run_to(board, w.p.t + STREAM, ghost)
    app.up_bytes()  # no host was there: a G474 holds nothing unconfigured (usb_cdc.c), so the boot's frames are gone, not served to the first
    board.ghost = ghost  # real host (whose handshake read an `off` STATUS of this boot: it sent a CONFIG into a machine that was on, or never stopped it)
    return ghost
