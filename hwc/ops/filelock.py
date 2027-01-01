"""An exclusive flock with a deadline, which says who holds it."""

from __future__ import annotations

import contextlib
import fcntl
import os
import time
from collections.abc import Iterator
from pathlib import Path


class LockBusy(TimeoutError):
    """The lock stayed taken for the whole timeout; str() names who holds it."""


@contextlib.contextmanager
def flock(lock_path: Path, timeout: float, tag: str) -> Iterator[None]:
    """An exclusive flock on `lock_path` (created on first use; `tag` is written into it, for a person looking: who holds it)."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o644)
    try:
        deadline = time.monotonic() + timeout
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise LockBusy(os.pread(fd, 80, 0).decode(errors="replace").strip() or "unknown") from None
                time.sleep(0.005)
        try:
            with contextlib.suppress(OSError):  # (a full disk takes no tag, and the lock needs none)
                os.ftruncate(fd, 0)
                os.write(fd, f"{tag}\n".encode())
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)
