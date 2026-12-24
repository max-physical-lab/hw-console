"""The live machine's threads ahead of batch work (macOS): the session thread and the server's loop ask for the
user-interactive QoS class. In a process without a UI that is scheduling priority 37 against 31 for an ordinary process, the same
as user-initiated (base priorities read with thread_info: M3 Air, macOS 26). A computer that also runs
a user's suites and studies next to the live twin otherwise starves it (at load 180 on 8 cores a twin fell from 1.6x to
0.85x real time). A no-op elsewhere, or where the call is refused."""

from __future__ import annotations

import ctypes
import sys

USER_INTERACTIVE = 0x21  # QOS_CLASS_USER_INTERACTIVE (sys/qos.h)


def set_class(cls: int) -> bool:
    """Put the calling thread in QoS class `cls`; whether it took."""
    if sys.platform != "darwin":
        return False
    try:
        lib = ctypes.CDLL("/usr/lib/libSystem.dylib")
        return lib.pthread_set_qos_class_self_np(cls, 0) == 0
    except (OSError, AttributeError):
        return False


def interactive() -> bool:
    """Put the calling thread in the user-interactive class; whether it took."""
    return set_class(USER_INTERACTIVE)
