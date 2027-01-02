"""The computer a server runs on, for the app shell's overview: {name, cpu, memory, disk}, the last three as used fractions 0..1."""

from __future__ import annotations

import socket
from pathlib import Path
from typing import Any

import psutil

psutil.cpu_percent(None)  # the first reading counts from here


def facts() -> dict[str, Any]:
    return {
        "name": socket.gethostname().split(".")[0],
        "cpu": round(psutil.cpu_percent(None) / 100, 3),  # since the last reading
        "memory": round(psutil.virtual_memory().percent / 100, 3),
        "disk": round(psutil.disk_usage(str(Path.home())).percent / 100, 3),
    }


def addresses() -> set[str]:
    """Every address of this computer's network cards."""
    return {a.address for cards in psutil.net_if_addrs().values() for a in cards}
