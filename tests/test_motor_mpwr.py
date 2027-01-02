"""The core's motor supply switch (hwc/motor/core/fw_mpwr.c): the off-dwell it reports is the one it enforces."""

from __future__ import annotations

import ctypes as C
import subprocess
from pathlib import Path

from hwc.motor.fwcfg import CORE

PAIR = Path(__file__).parent / "fixtures" / "motor" / "pair"


class Switch(C.Structure):
    _fields_ = [("on", C.c_bool), ("since", C.c_double)]


class State(C.Structure):
    _fields_ = [("on", C.c_uint8), ("ms", C.c_uint32), ("dwell_ms", C.c_uint16)]


def test_a_part_of_a_millisecond_left_is_not_reported_as_none_left(tmp_path):
    so = tmp_path / "mpwr.so"
    includes = [f"-I{d}" for d in (CORE, PAIR, CORE.parent / "hal_include")]
    subprocess.run(
        ["cc", "-shared", "-fPIC", *includes, "-o", so, CORE / "fw_mpwr.c", "-lm"],
        check=True,
    )
    lib = C.CDLL(str(so))
    lib.fw_mpwr_init.argtypes = [C.c_void_p, C.c_double]
    lib.fw_mpwr_get.restype = State
    lib.fw_mpwr_get.argtypes = [C.c_void_p, C.c_double]
    lib.fw_mpwr_set.restype = C.c_bool
    lib.fw_mpwr_set.argtypes = [C.c_void_p, C.c_uint, C.c_double, C.c_char_p, C.c_size_t]
    m, why = Switch(), C.create_string_buffer(200)
    lib.fw_mpwr_init(C.byref(m), 0.0)

    def left(now: float) -> int:
        return lib.fw_mpwr_get(C.byref(m), now).dwell_ms

    dwell = left(0.0) / 1e3
    assert dwell > 0
    assert left(dwell - 0.0004) == 1
    assert not lib.fw_mpwr_set(C.byref(m), 1, dwell - 0.0004, why, len(why))
    assert b"need 1 ms more" in why.value, why.value
    assert left(dwell) == 0
    assert lib.fw_mpwr_set(C.byref(m), 1, dwell, why, len(why))
