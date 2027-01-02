"""The computer a server runs on, for the app shell's overview: {name, cpu, memory, disk}, the last three as used fractions 0..1."""

from __future__ import annotations

import socket
import time
from pathlib import Path
from typing import Any

import psutil

KEEP_S = 2.0  # the CPU share is "since the last reading": two readings a moment apart would say 0
_last: tuple[float, dict[str, Any]] | None = None
psutil.cpu_percent(None)  # the first reading counts from here


def facts() -> dict[str, Any]:
    global _last
    if _last is None or time.monotonic() - _last[0] >= KEEP_S:
        _last = time.monotonic(), {
            "name": socket.gethostname().split(".")[0],
            "cpu": round(psutil.cpu_percent(None) / 100, 3),
            "memory": round(psutil.virtual_memory().percent / 100, 3),
            "disk": round(psutil.disk_usage(str(Path.home())).percent / 100, 3),
        }
    return dict(_last[1])


def addresses() -> set[str]:
    """Every address of this computer's network cards."""
    return {a.address for cards in psutil.net_if_addrs().values() for a in cards}
