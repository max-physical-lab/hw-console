"""A live hub's threads ahead of batch work (macOS). A thread starts in the default class (scheduling priority 31) whatever its creator's, and a
launchd `ProcessType` does not raise it; a computer that also runs a user's builds and test suites then starves the hub: a SIM's
emulator fell to 0.3-0.6x real time and a dragged target took 160-240 ms to show (M3 Air, macOS 26, load 15-20, 2027-01-02; raised: 0.65x, 110 ms,
interleaved A/B).

`live_process()` raises the calling thread and every thread started after it (hwc.serve.app.run_app does: every hwc hub, real or simulated)
to user-initiated (priority 37 against 31 for an ordinary process) and says so to the children (`follow_parent()`, a hub's emulator). A thread that means to stay behind sets its
class itself (`set_class(DEFAULT)`). A no-op off macOS, or where the call is refused."""

from __future__ import annotations

import ctypes
import os
import sys
import threading

DEFAULT = 0x15  # QOS_CLASS_DEFAULT (sys/qos.h)
USER_INITIATED = 0x19
USER_INTERACTIVE = 0x21
LIVE_ENV = "HWC_LIVE_QOS"  # set for the children of a live process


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


def _first_event(frame, event, arg) -> None:
    sys.setprofile(None)  # (once: the call below is itself a call event)
    set_class(USER_INITIATED)


def live_process() -> None:
    """The calling thread, every thread `threading` starts from now on, and the children that ask (`follow_parent`): user-initiated."""
    os.environ[LIVE_ENV] = "1"
    set_class(USER_INITIATED)
    threading.setprofile(_first_event)


def follow_parent() -> None:
    """A child's `main`: as its parent, when that was a live process."""
    if os.environ.get(LIVE_ENV):
        live_process()
