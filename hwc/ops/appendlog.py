"""An append-only log of JSON rows, one a line: each append on its own line and fsynced, so a crash costs at most the row it cut.
stdlib only."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, cast


def _torn_tail(path: Path) -> bool:
    """True when the log does not end in a newline: a crash cut its last row. The next row starts on its own line, or it is lost too."""
    try:
        with open(path, "rb") as f:
            n = f.seek(0, os.SEEK_END)
            if n == 0:
                return False
            f.seek(n - 1)
            return f.read(1) != b"\n"
    except FileNotFoundError:
        return False


def append_log(path: Path, row: dict[str, Any], *, fsync: bool = True) -> None:
    """`row` as one JSON line at the end of the append-only log `path` (its folder made on first use), after a repaired torn tail; OSError when
    the log cannot take it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    lead = "\n" if _torn_tail(path) else ""
    with open(path, "a", encoding="utf-8") as f:
        f.write(lead + json.dumps(row, sort_keys=True) + "\n")
        f.flush()
        if fsync:
            os.fsync(f.fileno())


def read_log(path: Path) -> list[dict[str, Any]]:
    """The rows of the append-only log `path`, in order; a line that is no JSON (cut by a crash, a bad byte in it) is left out. OSError when it
    cannot be read (missing: none)."""
    try:
        lines = path.read_bytes().splitlines()  # (each line decoded on its own, by json.loads)
    except FileNotFoundError:
        return []
    rows: list[dict[str, Any]] = []
    for ln in lines:
        try:
            row: Any = json.loads(ln)
        except ValueError:  # (a UnicodeDecodeError is one)
            continue
        if isinstance(row, dict):
            rows.append(cast("dict[str, Any]", row))
    return rows
