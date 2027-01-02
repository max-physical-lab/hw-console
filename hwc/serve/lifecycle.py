"""How a long-running server ends, in one exit-status contract any hwc service shares:

  0            ended by itself
  128 + N      ended by signal N (SIGTERM, SIGINT or SIGHUP: the FIRST one decides), after the session closed
  FATAL_CODE   (75, EX_TEMPFAIL) a fatal session closed: the supervisor (launchd KeepAlive {SuccessfulExit = false}) restarts the process

`serve_with_signals` runs the app on a loop this process owns, so the stop signals are handled from startup through the close (aiohttp
removes its own handlers at cleanup: a signal then would end the process unlogged). The first stop signal raises GracefulExit (run_app
closes the session); a later one, during that close, is only logged: raised again there it would escape run_app and exit 1 silently.
The state is the `received` list the caller passes (a test reads it); a fresh one when none is given.

aiohttp is imported when a server is served, not when this module is."""

from __future__ import annotations

import asyncio
import logging
import os
import signal
import sys
import time
from typing import TYPE_CHECKING, Any, NoReturn

from hwc.ops import jsonlog

if TYPE_CHECKING:
    from aiohttp import web

FATAL_CODE = 75  # EX_TEMPFAIL: a supervisor that restarts on a failure exit starts the server anew
SIGNAL_EXIT = 128  # a process ended by signal N exits 128 + N (the shell's convention)
STOP_SIGNALS = (signal.SIGTERM, signal.SIGINT, signal.SIGHUP)  # SIGHUP ends the server as SIGTERM does

log = logging.getLogger(__name__)


def fatal_exit(flush_s: float = 0.5) -> NoReturn:
    """A fatal session closed (its devices told stop): the pages are told (`flush_s` for the loop to send it), then the process ends with
    FATAL_CODE and the supervisor starts it anew. No restart verb: one mechanism."""
    time.sleep(flush_s)
    os._exit(FATAL_CODE)


def spawn_skips_main() -> None:
    """A spawn child re-imports its parent's __main__ by name before it runs its target: for `python -m <server>` that is the whole
    server. The entry point is the server's main(), nothing a child needs: clear what names __main__ to the spawn, so a child imports
    its target alone."""
    m = sys.modules.get("__main__")
    if m is not None and m.__spec__ is not None:
        m.__spec__ = None
        if hasattr(m, "__file__"):
            del m.__file__


def on_signal(sig: signal.Signals, received: list[signal.Signals]) -> None:
    """Record a stop signal. The first one ends the server (GracefulExit); a later one, during that close, is only logged."""
    from aiohttp.web_runner import GracefulExit

    first = not received
    received.append(sig)
    jsonlog.event(
        log, logging.WARNING, "signal_received", f"{sig.name} received{'' if first else ' during shutdown'}", signal=sig.name, number=int(sig), first=first
    )
    if first:
        raise GracefulExit


def serve_with_signals(app: web.Application, host: str, port: int, received: list[signal.Signals] | None = None, **run_args: Any) -> None:
    """hwc.serve.app.run_app on a loop this process owns, the stop signals handled by on_signal. No access log: its INFO lines are not
    failures, and a crash reporter would take them for the signature. Exits SIGNAL_EXIT + N when the first stop signal was N."""
    from hwc.serve import app as serve_app

    got: list[signal.Signals] = [] if received is None else received
    loop = asyncio.new_event_loop()
    for sig in STOP_SIGNALS:
        loop.add_signal_handler(sig, on_signal, sig, got)
    serve_app.run_app(app, host=host, port=port, loop=loop, handle_signals=False, access_log=None, **{"print": None, **run_args})
    if got:
        sys.exit(SIGNAL_EXIT + got[0])
