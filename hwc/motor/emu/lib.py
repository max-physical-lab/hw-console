"""The controller's firmware core (hwc/motor/core, plain C) as a Python object, built for a machine with the system C compiler and
loaded with ctypes. Flat wrappers over c/sim_lib.c."""

from __future__ import annotations

import ctypes as C
import hashlib
import os
import shlex
import subprocess
import sys
import tempfile
from functools import cache
from pathlib import Path
from typing import NamedTuple

import numpy as np

from hwc.motor.fwcfg import CORE, const
from hwc.motor.rate import FIRMWARE_HZ
from hwc.ops.durable import replace_path

SIM = Path(__file__).resolve().parent / "c"
EXT = "dylib" if sys.platform == "darwin" else "so"
FLAGS = (
    "-std=c99 -D_DEFAULT_SOURCE -Wall -Wextra -Wpedantic -Wno-unused-parameter -ffp-contract=off -O2 -g -fPIC -shared -Werror=implicit-function-declaration"
)
# A SERVO42D's power-up, s from its supply coming on (each drive draws its own from these ranges), by default the times measured
# 2026-12-11 (four power-ups of six drives): it acknowledges and answers from UP_ANSWER (0x3A = 0), says enabled from UP_ENABLE,
# and its power-up ends UP_GAP after that. A machine whose drives differ gives its own.
UP_ANSWER = (0.79, 0.81)
UP_ENABLE = (1.015, 1.035)
UP_GAP = (1.44, 1.46)  # (1.46 s at most)


class Build(NamedTuple):
    """What makes the core one machine's: its machine.h (with board.h beside it), the further include directories the core
    needs, its drives' supply (V) and their power-up times."""

    name: str
    header: Path
    includes: tuple[Path, ...]
    vdc: float
    up: tuple[tuple[float, float], ...] = (UP_ANSWER, UP_ENABLE, UP_GAP)


class Out(C.Structure):
    _fields_ = [
        ("bus", C.c_int),
        ("id", C.c_uint16),
        ("dlc", C.c_uint8),
        ("d", C.c_uint8 * 8),
        ("t", C.c_double),
    ]


def _build(build: Build) -> Path:
    """The core's shared library, built once: named by the content of everything that goes into it, so a changed source (or a
    CFLAGS arm of the environment) is another file, and put in place whole."""
    cc, extra = os.environ.get("CC", "cc"), os.environ.get("CFLAGS", "")
    dirs = (CORE, SIM, build.header.parent, *build.includes)
    sources = sorted(CORE.glob("*.c")) + sorted(SIM.glob("*.c"))
    h = hashlib.sha256(f"{cc} {FLAGS} {extra}".encode())
    for d in dirs:
        for f in sorted(d.glob("*.[ch]")):
            h.update(f.name.encode() + b"\0" + f.read_bytes())
    cache_dir = Path(os.environ.get("HWC_EMU_CACHE") or Path.home() / ".cache" / "hwc-emu")
    out = cache_dir / f"{build.name}-{h.hexdigest()[:16]}.{EXT}"
    if out.exists():
        return out
    cache_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=cache_dir, suffix=f".{EXT}")
    os.close(fd)
    try:
        done = subprocess.run(
            [
                cc,
                *shlex.split(FLAGS),
                *[f"-I{d}" for d in dirs],
                *shlex.split(extra),
                *map(str, sources),
                "-lm",
                "-o",
                tmp,
            ],
            capture_output=True,
            text=True,
        )
        if done.returncode:
            raise RuntimeError(f"building the core of {build.name} ({extra!r}): {done.stderr[-1500:]}")
        replace_path(tmp, out, fullsync=False)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return out


@cache
def load(build: Build) -> C.CDLL:
    lib = C.CDLL(str(_build(build)))
    dp, vp = C.POINTER(C.c_double), C.c_void_p
    sig = {
        "sl_fw_new": (vp, [dp, C.c_double]),
        "sl_machine": (None, [dp]),
        "sl_fw_set_cal": (None, [vp, dp, dp]),
        "sl_fw_force_state": (None, [vp, C.c_int]),
        "sl_fw_run": (None, [vp, C.c_double]),
        "sl_fw_usb": (None, [vp, C.c_double, dp, C.c_double, C.c_int]),
        "sl_fw_power": (C.c_int, [vp, C.c_double, C.c_int]),
        "sl_fw_reboot": (C.c_int, [vp, C.c_double, C.c_int]),
        "sl_fw_supply": (None, [vp, C.c_double, C.c_int]),
        "sl_fw_can_rx": (
            None,
            [vp, C.c_double, C.c_int, C.c_char_p, C.c_int, C.c_double],
        ),
        "sl_fw_tx_done": (None, [vp, C.c_int, C.c_double]),
        "sl_fw_next_wake": (C.c_double, [vp]),
        "sl_fw_err": (C.c_char_p, [vp]),
        "sl_fw_reports": (C.c_int, [vp]),
        "sl_fw_pop": (C.c_int, [vp, C.POINTER(Out)]),
        "sl_fw_status": (None, [vp, C.c_double, dp, C.c_char_p, C.c_int]),
        "sl_fw_get": (C.c_double, [vp, C.c_int, C.c_int]),
        "sl_play_new": (vp, []),
        "sl_play_put": (None, [vp, C.c_double, C.c_double, dp]),
        "sl_play_at": (C.c_double, [vp, C.c_int, C.c_double]),
        "sl_play_reset": (None, [vp]),
        "sl_play_get": (C.c_double, [vp, C.c_int]),
        "sl_tick_new": (vp, [C.c_double]),
        "sl_tick_sample": (None, [vp, C.c_double]),
        "sl_tick_reset": (None, [vp]),
        "sl_tick_confirm": (None, [vp, C.c_double, C.c_double]),
        "sl_tick_known": (None, [vp, C.c_double, C.c_double, C.c_double]),
        "sl_tick_get": (C.c_double, [vp, C.c_int]),
        "sl_tick_fresh": (C.c_int, [vp, C.c_double]),
        "sl_tick_index": (C.c_int64, [vp, C.c_double]),
        "sl_tick_time": (C.c_double, [vp, C.c_int64]),
        "sl_tick_samples": (None, [vp, dp, dp]),
        "sl_f5": (C.c_int, [C.c_int] * 4 + [C.c_char_p]),
        "sl_make": (C.c_int, [C.c_int, C.c_char_p, C.c_int, C.c_char_p]),
        "sl_stall": (C.c_int, [C.c_int] * 4 + [C.c_char_p]),
        "sl_silence": (C.c_int, [C.c_int, C.c_uint, C.c_char_p]),
        "sl_cfg_read": (C.c_int, [C.c_int] * 3 + [C.c_char_p]),
        "sl_quant": (C.c_longlong, [C.c_double]),
    }
    for name, (res, args) in sig.items():
        getattr(lib, name).restype, getattr(lib, name).argtypes = res, args
    return lib


class Machine(NamedTuple):
    name: str
    n: int
    per_bus: int
    ratio: tuple[float, ...]  # motor turns per output turn, by drive
    rpm: int  # the F5 speed field
    current_ma: int  # a drive's working current
    build: Build


@cache
def machine(build: Build) -> Machine:
    """A machine's facts, read from the core built for it."""
    v = (C.c_double * (2 + 16))()
    load(build).sl_machine(v)
    n = int(v[0])
    rpm, ma = (int(const(k, build.header)) for k in ("F5_RPM", "CURRENT_MA_DEFAULT"))
    return Machine(build.name, n, int(v[1]), tuple(v[2 : 2 + n]), rpm, ma, build)


def _d(a) -> C.Array:
    return (C.c_double * len(a))(*[float(x) for x in a])


def _frame(fn, *args) -> tuple[int, bytes]:
    buf = C.create_string_buffer(8)
    n = fn(*args, buf)
    return n, buf.raw[:n]


def f5(L: C.CDLL, i: int, rpm: int, acc: int, counts: int) -> bytes:
    return _frame(L.sl_f5, i, rpm, acc, counts)[1]


def make(L: C.CDLL, i: int, payload: bytes) -> bytes:
    buf = C.create_string_buffer(8)
    n = L.sl_make(i, payload, len(payload), buf)
    return buf.raw[:n]


def stall(L: C.CDLL, i: int, on: bool, time_units: int, err: int) -> bytes:
    return _frame(L.sl_stall, i, int(on), time_units, err)[1]


def silence(L: C.CDLL, i: int, ms: int) -> bytes:
    return _frame(L.sl_silence, i, ms)[1]


def cfg_read(L: C.CDLL, i: int, code: int, sub: int = -1) -> bytes:
    return _frame(L.sl_cfg_read, i, code, sub)[1]


def quant(L: C.CDLL, x: float) -> int:
    return int(L.sl_quant(x))


class Play:
    """fw_play.c: the playout."""

    def __init__(self, L: C.CDLL):
        self.L, self.h = L, L.sl_play_new()

    def put(self, local: float, tag: float, q) -> None:
        self.L.sl_play_put(self.h, local, tag, _d(q))

    def at(self, i: int, local: float) -> float:
        return self.L.sl_play_at(self.h, i, local)

    def reset(self) -> None:
        self.L.sl_play_reset(self.h)

    off = property(lambda s: s.L.sl_play_get(s.h, 0))
    seen = property(lambda s: s.L.sl_play_get(s.h, 1))
    count = property(lambda s: int(s.L.sl_play_get(s.h, 2)))


class TickC:
    """fw_tick.c: one drive's tick fit."""

    def __init__(self, L: C.CDLL, nominal: float):
        self.L, self.h = L, L.sl_tick_new(nominal)

    def sample(self, x: float) -> None:
        self.L.sl_tick_sample(self.h, x)

    def reset(self) -> None:
        self.L.sl_tick_reset(self.h)

    def confirm(self, lo: float, hi: float) -> None:
        self.L.sl_tick_confirm(self.h, lo, hi)

    def known(self, tick: float, period: float, local: float) -> None:
        self.L.sl_tick_known(self.h, tick, period, local)

    def fresh(self, local: float) -> bool:
        return bool(self.L.sl_tick_fresh(self.h, local))

    def index(self, local: float) -> int:
        return int(self.L.sl_tick_index(self.h, local))

    def time(self, k: int) -> float:
        return self.L.sl_tick_time(self.h, k)

    def samples(self) -> tuple[list, list]:
        n, x = (C.c_double * 128)(), (C.c_double * 128)()
        self.L.sl_tick_samples(self.h, n, x)
        m = int(self.L.sl_tick_get(self.h, 5))
        return list(n)[:m], list(x)[:m]

    phase = property(lambda s: s.L.sl_tick_get(s.h, 0))
    period = property(lambda s: s.L.sl_tick_get(s.h, 1))
    last = property(lambda s: s.L.sl_tick_get(s.h, 2))
    good = property(lambda s: int(s.L.sl_tick_get(s.h, 3)))
    locked = property(lambda s: bool(s.L.sl_tick_get(s.h, 4)))
    n = property(lambda s: s.samples()[0])
    x = property(lambda s: s.samples()[1])


class FwC:
    """The whole core: fw_t over flat calls; the frames it sends are drained with `pop()`."""

    fifo = 0  # no bounded TX FIFO (app.py AppC has one): unbounded, no TX completion reported

    def set_ec(self, bus: int, tec: int, rec: int) -> None:
        raise NotImplementedError("the bare core reads no error counters (fifo 0: World never calls this)")

    def tx_cancel(self, now: float, bus: int, frames: list[tuple[int, bytes]]) -> None:
        raise NotImplementedError("the bare core queues no frame (fifo 0: World never calls this)")

    def __init__(
        self,
        build: Build,
        now: float,
        ratio=None,  # (None: the machine's, as rpm)
        rpm=None,
        acc=0,
        read_hz=100.0,
        pattern=3,
        tim=(1 / FIRMWARE_HZ, 0.0),
        isr_margin=1e-4,
        sign=None,
        f5n=0,
    ):
        self.machine = machine(build)
        self.L = load(build)
        sign = (1.0,) * self.machine.n if sign is None else sign
        c = _d(
            [
                ratio or 0,
                rpm or 0,
                acc,
                read_hz,
                pattern,
                tim[0],
                tim[1],
                isr_margin,
                *sign,
                f5n,
            ]
        )
        self.h = self.L.sl_fw_new(c, now)

    def tx_done(self, bus: int, t_end: float) -> None:
        self.L.sl_fw_tx_done(self.h, bus, t_end)

    def set_cal(self, abs_zero, land) -> None:
        self.L.sl_fw_set_cal(self.h, _d(abs_zero), _d(land))

    def force_state(self, state: int) -> None:
        """Tests only: put the core in `state` (fw_state) and nothing else (what a command meets there)."""
        self.L.sl_fw_force_state(self.h, state)

    def run(self, t: float) -> None:
        self.L.sl_fw_run(self.h, t)

    def usb(self, t: float, q, tag: float, tagged: bool = True) -> None:
        self.L.sl_fw_usb(self.h, t, _d(q), tag, int(tagged))

    def power(self, t: float, action: int) -> bool:
        return bool(self.L.sl_fw_power(self.h, t, action))

    def reboot(self, t: float, leg: int) -> bool:
        return bool(self.L.sl_fw_reboot(self.h, t, leg))

    def supply(self, t: float, on: bool) -> None:
        """The motor supply as the core is told it (fw_supply): the bare core has no switch of its own."""
        self.L.sl_fw_supply(self.h, t, int(on))

    def can_rx(self, t: float, leg: int, data: bytes, t_end: float) -> None:
        self.L.sl_fw_can_rx(self.h, t, leg, data, len(data), t_end)

    def pop(self) -> list[tuple[int, int, bytes, float]]:
        out, o = [], Out()
        while self.L.sl_fw_pop(self.h, o):
            out.append((o.bus, o.id, bytes(o.d[: o.dlc]), o.t))
        return out

    def status(self, now: float) -> dict:
        v, fault = (C.c_double * 26)(), C.create_string_buffer(256)
        self.L.sl_fw_status(self.h, now, v, fault, 256)
        n = self.machine.n
        return {
            "t": np.array(v[0:n]),
            "q": np.array(v[6 : 6 + n]),
            "now": v[12],
            "off": v[13],
            "state": int(v[14]),
            "clearable": bool(v[15]),
            "drives": [int(x) for x in v[16 : 16 + n]],
            "has_fault": bool(v[22]),
            "fault": fault.value.decode(),
        }

    def get(self, what: int, i: int = 0) -> float:
        return self.L.sl_fw_get(self.h, what, i)

    err = property(lambda s: s.L.sl_fw_err(s.h).decode())
    reports = property(lambda s: s.L.sl_fw_reports(s.h))
    next_wake = property(lambda s: s.L.sl_fw_next_wake(s.h))
