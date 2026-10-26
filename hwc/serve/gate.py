"""Whether the session runs.

Two independent reasons stop it: nobody watching (`watched` false: no page connected) and the user's Pause (`paused`).
Stopped, the session thread parks on a condition (no wake-ups: ~0 CPU), no simulated time passes and no frames go out.
The state stays as it is: opening the gate continues from it at once, no rebuild. Every change counts (`version`), so a
thread doing something before it waits waits only if nothing changed meanwhile (a Resume and a Pause while it worked: it
looks again). `close()` opens it for good (the session is stopping: whatever waits must see that). `listeners` are
called with the new `open` after every change (a worker process that follows the gate)."""

from __future__ import annotations

import threading


class Gate:
    def __init__(self, watched: bool = True):
        self._cv = threading.Condition()
        self.watched, self.paused, self.closed = watched, False, False
        self.version = 0
        self.listeners: list = []  # f(open) after every change

    def _set(self, **kw) -> None:
        with self._cv:
            for k, v in kw.items():
                setattr(self, k, v)
            self.version += 1
            self._cv.notify_all()
            now = self.open
        for f in self.listeners:
            f(now)

    def watch(self, on: bool) -> None:
        self._set(watched=on)

    def pause(self, on: bool) -> None:
        self._set(paused=on)

    def close(self) -> None:
        self._set(closed=True)

    def poke(self) -> None:
        """Nothing changed but a parked thread should look again (a command it takes while paused)."""
        self._set()

    @property
    def open(self) -> bool:
        return self.closed or (self.watched and not self.paused)

    def wait(self, version: int | None = None) -> None:
        """Until it opens, or (version given) until anything changed since that version."""
        with self._cv:
            self._cv.wait_for(lambda: self.open or (version is not None and self.version != version))

    def hold(self) -> bool:
        """For a walk's `cancelled` check: parks while the gate is shut; never cancels (False)."""
        if not self.open:
            self.wait()
        return False
