"""Writes that must not be lost with the process, each on a thread of its own: a session's shutdown waits for those still running."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable


class LastWrites:
    def __init__(self, name: str) -> None:
        self._name = name
        self._threads: list[threading.Thread] = []
        self._closed = False
        self._lock = threading.Lock()

    def run(self, write: Callable[[], object]) -> None:
        """`write` on a thread of its own; on the caller's once the list is closed."""
        with self._lock:
            if not self._closed:
                t = threading.Thread(target=write, name=self._name, daemon=True)
                t.start()  # (before it is listed: one that never started cannot be joined)
                self._threads = [x for x in self._threads if x.is_alive()] + [t]
                return
        write()

    def close(self, wait: float) -> None:
        """No thread is started any more, and those running get `wait` s, all together."""
        with self._lock:
            self._closed, threads = True, self._threads
        end = time.monotonic() + wait
        for t in threads:
            t.join(max(0.0, end - time.monotonic()))
