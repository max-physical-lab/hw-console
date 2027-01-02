"""The firmware's USB side (fw_wire.c, fw_app.c) as Python objects: the whole app over bytes, built for a machine.
Flat wrappers over c/sim_app.c; the format's other end is hwc.motor.wire."""

from __future__ import annotations

import ctypes as C
from functools import cache

import numpy as np

from hwc.motor import fwcfg, wire
from hwc.motor.rate import FIRMWARE_HZ

from . import lib as fwlib
from .lib import Build

vp, dp, u8p = C.c_void_p, C.POINTER(C.c_double), C.c_char_p


class BitTime(C.Structure):
    _fields_ = [
        ("presc", C.c_uint16),
        ("seg1", C.c_uint16),
        ("seg2", C.c_uint8),
        ("sjw", C.c_uint8),
        ("tq", C.c_uint8),
        ("sample", C.c_double),
    ]


def _msg_fields(n: int) -> list:
    """sim_app.c's sw_msg for a core built for `n` drives."""
    return [
        ("type", C.c_int32),
        ("seq", C.c_int32),
        ("action", C.c_int32),
        ("leg", C.c_int32),
        ("tag_us", C.c_int64),
        ("q", C.c_float * n),
        ("addr", C.c_uint8 * n),
        ("sign", C.c_int8 * n),
        ("turns", C.c_int16 * n),
        ("current", C.c_uint16 * n),
        ("ref_mask", C.c_uint8),
        ("q_ref", C.c_float * n),
        ("aux", C.c_char * (wire.AUX_TEXT + 1)),
        ("fan_level", C.c_uint16),
        ("light_level", C.c_uint16),
        ("mpwr_level", C.c_uint8),
        ("epoch", C.c_uint32),  # MOTION: the host-silence hold it ends (SC3, #1199)
    ]


@cache
def msg_type(n: int) -> type[C.Structure]:
    """sw_msg for a core of `n` drives: one class a count, which a library's argument types and its callers' arrays share."""
    return type(f"Msg{n}", (C.Structure,), {"_fields_": _msg_fields(n)})


_SIG = {
    "fw_crc16": (C.c_uint16, [u8p, C.c_size_t]),
    "fw_crc32": (C.c_uint32, [u8p, C.c_size_t]),
    "fw_cobs_encode": (C.c_size_t, [u8p, C.c_size_t, u8p]),
    "fw_cobs_decode": (C.c_size_t, [u8p, C.c_size_t, u8p, C.POINTER(C.c_bool)]),
    "fw_bittime_choose": (
        C.c_bool,
        [C.c_uint32, C.c_uint32, C.c_double, C.POINTER(BitTime)],
    ),
    "sw_status": (
        C.c_size_t,
        [
            u8p,
            C.c_int,
            dp,
            dp,
            C.c_double,
            C.c_double,
            C.c_int,
            C.POINTER(C.c_int),
            C.c_int,
            C.c_int,
            u8p,
            C.c_uint32,
            C.c_uint32,
            C.c_int,
            C.c_int,
            C.c_int,
            C.c_int,
            C.c_int,
        ],
    ),
    "sw_reply": (C.c_size_t, [u8p, C.c_int, C.c_int, u8p]),
    "sw_auxline": (C.c_size_t, [u8p, C.c_int, u8p]),
    "sw_fanst": (C.c_size_t, [u8p, C.c_int, C.POINTER(C.c_uint32)]),
    "sw_lightst": (C.c_size_t, [u8p, C.c_int, C.c_int]),
    "sw_mpwrst": (C.c_size_t, [u8p, C.c_int, C.POINTER(C.c_uint32)]),
    "sw_fdiag": (C.c_size_t, [u8p, C.POINTER(C.c_int), dp, u8p]),
    "sw_health": (
        C.c_size_t,
        [
            u8p,
            C.c_int,
            C.POINTER(C.c_uint32),
            u8p,
            C.c_int,
            C.c_uint32,
            C.POINTER(C.c_int16),
            C.c_uint32,
            C.POINTER(C.c_uint32),
            C.POINTER(C.c_uint32),
            C.POINTER(C.c_uint32),
            C.c_uint32,
            C.POINTER(C.c_int16),
            C.POINTER(C.c_uint32),
            C.POINTER(C.c_uint32),
            C.POINTER(C.c_uint32),
        ],
    ),
    "sw_origin": (C.c_size_t, [u8p, C.c_int, C.POINTER(C.c_int16)]),
    "sw_decode": (
        C.c_int,
        [u8p, C.c_size_t, vp, C.c_int, C.POINTER(C.c_uint32), C.POINTER(C.c_uint32)],
    ),
    "sa_new": (vp, [dp, C.c_double, C.c_int]),
    "sa_set_cal": (None, [vp, dp, dp]),
    "sa_rx": (None, [vp, C.c_double, u8p, C.c_size_t]),
    "sa_run": (None, [vp, C.c_double]),
    "sa_can_rx": (None, [vp, C.c_double, C.c_int, u8p, C.c_int, C.c_double]),
    "sa_set_busy": (None, [vp, C.c_int]),
    "sa_set_room": (None, [vp, C.c_int]),
    "sa_set_ec": (None, [vp, C.c_int, C.c_int, C.c_int]),
    "sa_set_prove": (None, [vp, C.c_int]),
    "sa_next_wake": (C.c_double, [vp]),
    "sa_tx_done": (None, [vp, C.c_int, C.c_double]),
    "sa_tx_lost": (None, [vp, C.c_double, C.c_int, C.c_int, C.c_char_p, C.c_int]),
    "sa_tx_cancelled": (None, [vp, C.c_double, C.c_int]),
    "sa_pop": (C.c_int, [vp, C.POINTER(fwlib.Out)]),
    "sa_up": (C.c_size_t, [vp, u8p, C.c_size_t]),
    "sa_console": (C.c_size_t, [vp, u8p, C.c_size_t]),
    "sa_get": (C.c_double, [vp, C.c_int, C.c_int]),
    "sa_core_get": (C.c_double, [vp, C.c_int, C.c_int]),
    "sa_core_status": (None, [vp, C.c_double, dp, u8p, C.c_int]),
    "sa_set_aux": (None, [vp, C.c_int]),
    "sa_aux_rx": (None, [vp, C.c_double, u8p, C.c_size_t]),
    "sa_aux_out": (C.c_size_t, [vp, u8p, C.c_size_t]),
    "sa_state_size": (C.c_size_t, []),
    "sa_save": (None, [vp, u8p]),
    "sa_load": (None, [vp, u8p]),
}


def bind(lib: C.CDLL) -> C.CDLL:
    """`lib`'s app entry points with their types (a library of lib.load, or another build of the core)."""
    for name, (res, args) in _SIG.items():
        getattr(lib, name).restype, getattr(lib, name).argtypes = res, args
    return lib


def codec(build: Build) -> C.CDLL:
    """The core built for `build`, its entry points typed: what the C side of that machine's wire is."""
    core = bind(fwlib.load(build))
    mdef = fwcfg.machine(build.header)
    core.sw_decode.argtypes = [
        u8p,
        C.c_size_t,
        C.POINTER(msg_type(mdef.n)),
        C.c_int,
    ] + [C.POINTER(C.c_uint32)] * 2
    return core


class AppC:
    """fw_app over flat calls: bytes from the PC in, bytes to the PC and CAN frames out."""

    def __init__(
        self,
        build: Build,
        now: float,
        reset: int = 0,
        fw_id: int = 0xC0DE,
        ratio=0,  # (0: the machine's)
        rpm=None,  # (None: the machine's)
        acc=0,
        read_hz=100.0,
        pattern=3,
        tim=(1 / FIRMWARE_HZ, 0.0),
        isr_margin=1e-4,
        fifo=0,
        lib=None,
        drives_switched=False,
    ):
        """fifo: the port's TX FIFO depth (the G474's is 3; 0: unbounded and no TX completion reported, as the Python mirror's world has it);
        lib: another build of the core (a mutant), bound with `bind`; drives_switched: the drives are fed through the motor supply's switch, the
        board's: the core starts with it off, so a fresh machine says `motor power off` until the host's MPWR ON (default False: fed past it, as the
        in-process tests have it; the emulator's build starts dark)."""
        self.mdef = fwcfg.machine(build.header)
        core, self.machine = codec(build), fwlib.machine(build)
        self.L, self.fifo = lib or core, fifo
        rpm = self.machine.rpm if rpm is None else rpm
        self.cfg = (
            ratio,
            rpm,
            acc,
            read_hz,
            pattern,
            tim[0],
            tim[1],
            isr_margin,
            fw_id,
            fifo,
            float(drives_switched),
        )
        self.h = self.L.sa_new((C.c_double * 11)(*self.cfg), now, reset)
        self.up = bytearray()
        self.dec = wire.Decoder(self.mdef)
        self.esp = False  # an ESP32-C3 on USART3 (set_esp: host/emu/espwire.py); none, AUX is refused

    def __getstate__(self) -> dict:
        """The C state as bytes (sa_save): this library's build only (a mutant's `lib` is not kept)."""
        if self.L is not codec(self.machine.build):
            raise TypeError("AppC: a mutant build's core is not kept")
        b = C.create_string_buffer(self.L.sa_state_size())
        self.L.sa_save(self.h, b)
        return {
            **{k: v for k, v in self.__dict__.items() if k not in ("L", "h")},
            "state": b.raw,
        }

    def __setstate__(self, d: dict) -> None:
        state = d.pop("state")
        self.__dict__.update(d)
        self.L = L = codec(self.machine.build)  # (a mutant's library is never kept: __getstate__)
        self.h = L.sa_new((C.c_double * 11)(*self.cfg), 0.0, 0)  # (its own pointers; the rest is the bytes)
        L.sa_load(self.h, state)
        L.sa_set_aux(self.h, int(self.esp))  # (sa_load keeps the new object's port: the link is said again)

    def set_cal(self, abs_zero, land) -> None:
        self.L.sa_set_cal(self.h, fwlib._d(abs_zero), fwlib._d(land))

    def rx(self, now: float, data: bytes) -> None:
        self.L.sa_rx(self.h, now, data, len(data))

    def run(self, t: float) -> None:
        self.L.sa_run(self.h, t)

    def prove(self, on: bool) -> None:
        """Whether an Enable makes its check stroke (firmware/g474/core/fw_prove.c) before it is on: off only for a start that is a machine already on."""
        self.L.sa_set_prove(self.h, int(on))

    def set_esp(self, on: bool) -> None:
        """An ESP32-C3 on USART3 from now on (`on`), or none (AUX refused: "no ESP link on this machine")."""
        self.esp = bool(on)
        self.L.sa_set_aux(self.h, int(on))

    def aux_rx(self, now: float, data: bytes) -> None:
        """The ESP's bytes, received at `now`."""
        self.L.sa_aux_rx(self.h, now, data, len(data))

    def aux_out(self) -> bytes:
        """The bytes the firmware wrote to the ESP since the last call (its `$G474` lines, the host's AUX lines)."""
        buf = C.create_string_buffer(1024)
        n = self.L.sa_aux_out(self.h, buf, 1024)
        return buf.raw[:n]

    def can_rx(self, t: float, leg: int, data: bytes, t_end: float) -> None:
        self.L.sa_can_rx(self.h, t, leg, data, len(data), t_end)

    def tx_done(self, bus: int, t_end: float) -> None:
        self.L.sa_tx_done(self.h, bus, t_end)

    def tx_cancel(self, now: float, bus: int, frames: list[tuple[int, bytes]]) -> None:
        """The port cancelled `frames` (id, data), all of bus `bus`'s FIFO, stuck: every one is told lost, then each leaves the core's wire book."""
        for ident, data in frames:
            self.L.sa_tx_lost(self.h, now, bus, ident, data, len(data))
        for _ in frames:
            self.L.sa_tx_cancelled(self.h, now, bus)

    def set_busy(self, busy: bool) -> None:
        self.L.sa_set_busy(self.h, int(busy))

    def set_room(self, room: int) -> None:
        """Bytes the port's TX ring has free from now on: a write that does not fit is refused, a frame that may not be dropped counted
        lost (usb_cdc.c hal_usb_write; the board's ring is 2048 bytes, hwc/motor/emu/emulator.py UP_HELD)."""
        self.L.sa_set_room(self.h, int(room))

    def set_ec(self, bus: int, tec: int, rec: int) -> None:
        """The error counters the port reports for `bus` from now on (the mock of the G474's ECR)."""
        self.L.sa_set_ec(self.h, bus, tec, rec)

    def pop(self) -> list[tuple[int, int, bytes, float]]:
        out, o = [], fwlib.Out()
        while self.L.sa_pop(self.h, o):
            out.append((o.bus, o.id, bytes(o.d[: o.dlc]), o.t))
        return out

    def messages(self) -> list:
        """The messages the firmware wrote to USB since the last call, decoded by hwc/motor/wire.py's own decoder."""
        buf = C.create_string_buffer(1 << 16)
        n = self.L.sa_up(self.h, buf, 1 << 16)
        return self.dec.feed(buf.raw[:n])

    def up_bytes(self) -> bytes:
        """The raw USB bytes the firmware wrote since the last call (what the PC's serial port would read)."""
        buf = C.create_string_buffer(1 << 16)
        n = self.L.sa_up(self.h, buf, 1 << 16)
        return buf.raw[:n]

    def console(self) -> str:
        buf = C.create_string_buffer(4096)
        n = self.L.sa_console(self.h, buf, 4096)
        return buf.raw[:n].decode()

    def get(self, what: int, i: int = 0) -> float:
        return self.L.sa_core_get(self.h, what, i)

    def count(self, what: int, i: int = 0) -> float:
        return self.L.sa_get(self.h, what, i)

    def motor_on(self) -> bool:
        """The motor supply's pin as the core last gave the port (sa_get 23: fw_app_port.mpwr_set): what the gate does."""
        return bool(self.L.sa_get(self.h, 23, 0))

    next_wake = property(lambda s: s.L.sa_next_wake(s.h))
    ack = property(lambda s: int(s.L.sa_get(s.h, 14, 0)))
    cfg_crc = property(lambda s: int(s.L.sa_get(s.h, 6, 0)))
    state = property(lambda s: wire.STATES[int(s.L.sa_get(s.h, 7, 0))])

    def status(self, now: float) -> dict:
        v, fault = (C.c_double * 26)(), C.create_string_buffer(256)
        self.L.sa_core_status(self.h, now, v, fault, 256)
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
            "qok": int(v[23]),
            "back": tuple(i for i in range(n) if int(v[24]) >> i & 1)
            if v[25]
            else None,  # the drive heartbeat (fw_ping.c); None: the core runs none
            "fault": fault.value.decode(),
        }
