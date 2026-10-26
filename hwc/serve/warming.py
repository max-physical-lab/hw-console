"""The pages waiting for a session's build.

A build takes seconds (a cold one 3-5 s on a laptop, a restored one about as long). A page that connects meanwhile waits for
its hello; one that asks (`/ws?progress=1`) is told where the build is instead of nothing: {type: warming, step, of, name, t}
(step: its index in the steps this build takes, hwc.serve.progress; of: how many; t: s since the build began), the latest at
once on joining, each next as it starts."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

from aiohttp import web

from hwc.serve import progress


class Warming:
    """The pages waiting for the session's hello, told the build's steps; send(ws, text): the hub's."""

    def __init__(self, send: Callable[[web.WebSocketResponse, str], None]):
        self.send = send
        self.pages: set[web.WebSocketResponse] = set()
        self.last: str | None = None  # the build's latest step (its message) while one runs
        self.t0 = 0.0
        self.steps: tuple[str, ...] = ()  # the steps the build takes from here (progress.plan)

    def build[T](self, builder: Callable[[], T], loop: asyncio.AbstractEventLoop) -> T:
        """builder(), its steps told to the waiting pages; in an executor thread."""
        self.t0 = time.monotonic()

        def soon(fn: Callable[..., Any], *args: Any) -> None:  # on the loop, unless it has closed (the server shut down meanwhile)
            if not loop.is_closed():
                try:
                    loop.call_soon_threadsafe(fn, *args)
                except RuntimeError:  # closed between the check and the call
                    pass

        teller = SimpleNamespace(plan=lambda steps: soon(self._plan, steps),
                                 step=lambda name: soon(self._step, name, time.monotonic()))
        try:
            with progress.told(teller):
                return builder()
        finally:
            soon(self._done)

    def _plan(self, steps: tuple[str, ...]) -> None:
        self.steps = steps

    def _step(self, name: str, at: float) -> None:
        if name not in self.steps:
            return  # not planned (a build that says no plan): nothing to place it in
        self.last = json.dumps({"type": "warming", "step": self.steps.index(name), "of": len(self.steps),
                                "name": name, "t": round(at - self.t0, 3)})
        for ws in self.pages:
            self.send(ws, self.last)

    def _done(self) -> None:
        self.last, self.steps = None, ()

    def wait(self, ws: web.WebSocketResponse) -> None:
        """`ws` waits for its hello: told the build's latest step now, and the next ones."""
        self.pages.add(ws)
        if self.last is not None:
            self.send(ws, self.last)

    def joined(self, ws: web.WebSocketResponse) -> None:
        self.pages.discard(ws)
