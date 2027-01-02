"""The end of one live session, as a collaborator it owns (`Live.end`): the thread guard, the fatal end and the shutdown. A machine subclasses it
and says what its own end consists of through the hooks; the order they run in is here."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from typing import Any

from hwc.ops import jsonlog
from hwc.serve.machine.threadguard import guarded

REAP_S = 0.5  # s between the tries at the companions a shutdown left running (each try joins for at most its own stop timeout)


class SessionEnd:
    """`o`: the Live session (its fields, locks and companions). `fatal_exit` returns the server's exit hook, read at the call: a server may set
    it after the session is built."""

    name = "machine"  # of the threads the end starts
    logger = logging.getLogger("hwc.serve.machine")

    def __init__(
        self, owner: Any, fatal_exit: Callable[[], Callable[[], None] | None]
    ) -> None:
        self.o = owner
        self._fatal_exit = fatal_exit
        self._die_lock = (
            threading.Lock()
        )  # a leaf lock: at most one fatal emission and one shutdown spawn

    def guarded(self, fn, name: str):
        """The session's thread target under the guard: a death of any kind ends the session (a thread that ends silently is a safety function
        gone)."""
        return guarded(
            fn, lambda e: self.die(f"the {name} thread died: {type(e).__name__}: {e}")
        )

    def die(self, message: str) -> None:
        """The session is over: told fatally, the other threads stopped, the machine shut down now (the hub's stop() finds it done)."""
        with self._die_lock:
            if self.o.fatal:
                return
            self.o.fatal = True
        try:
            jsonlog.event(self.logger, logging.CRITICAL, "fatal", f"fatal: {message}")
            # `fatal` first: the hub closes every page's socket at a message with fatal: true (hwc.serve.app), so what follows it is lost
            self.o._out({"type": "fatal", "why": message})
            self.o._out(
                {
                    "type": "error",
                    "message": f"{message}. Restart the server",
                    "fatal": True,
                }
            )
        except Exception as e:
            jsonlog.event(
                self.logger,
                logging.ERROR,
                "fatal_emit_failed",
                f"fatal: notifying pages failed: {type(e).__name__}: {e}",
            )
        finally:
            self.o._stop.set()
            self.o._wake.set()
            threading.Thread(
                target=self.shutdown, name=f"{self.name}-close", daemon=True
            ).start()  # (off this thread: it ends now)

    def shutdown(self) -> None:
        """The machine closed once: the companions stopped, then the machine. A second end (a fatal one after an orderly shutdown) closes nothing
        and still reaches the fatal exit."""
        with self.o._closing:
            with (
                self.o.swap
            ):  # `_closed` and `halt` are one step for whoever takes `swap`
                first = not self.o._closed
                self.o._closed = True
                if first:
                    self.halt()
            if first:
                self._close_once()
                self.after_close()
            self.finish()
        exit_now = self._fatal_exit()
        if self.o.fatal and exit_now is not None:
            exit_now()

    def stop_each(self, companions: list) -> list[tuple[Any, str]]:
        """Each companion's stop, in order, even when an earlier one raised: (companion, name) of those that did not stop (stop() returned
        False, or raised). Companions whose stop() returns nothing are stopped and counted as stopped."""
        pending: list[tuple[Any, str]] = []
        for c in companions:
            try:
                if c.stop() is False:
                    pending.append((c, type(c).__name__))
            except Exception as e:
                pending.append((c, f"{type(c).__name__} ({type(e).__name__}: {e})"))
        return pending

    def _close_once(self) -> None:
        stuck = self.stop_each(
            list(self.o.companions)
        )  # (outside `swap`: a join never holds it)
        names = [name for _, name in stuck]
        self.still_running(names)
        with self.o.swap:
            self.before_close()
            try:
                self.close_machine()
            except Exception as e:
                jsonlog.event(
                    self.logger,
                    logging.ERROR,
                    "shutdown_close_failed",
                    f"shutdown: closing the session failed: {type(e).__name__}: {e}",
                )
            finally:
                if stuck:  # a thread still runs: the claim stays with the session until it ends, not released under it
                    jsonlog.event(
                        self.logger,
                        logging.WARNING,
                        "shutdown_still_running",
                        f"shutdown: still running after stop: {', '.join(names)}; the claim on the machine is kept until they end",
                    )
                    threading.Thread(
                        target=self.guarded(lambda: self._reap(stuck), "reap"),
                        name=f"{self.name}-reap",
                        daemon=True,
                    ).start()
                else:
                    try:
                        self.release()  # (even if the close raised)
                    finally:
                        self.dispose()

    def _reap(self, stuck: list) -> None:
        """The companions a shutdown left running, tried again until each has stopped, in their order (a shared one goes last: it closes once
        its users ended); then the release."""
        while stuck:
            time.sleep(REAP_S)
            stuck = self.stop_each([c for c, _ in stuck])
            self.still_running([name for _, name in stuck])
        with self.o.swap:
            self.release()
        self.dispose()
        jsonlog.event(
            self.logger,
            logging.INFO,
            "shutdown_reaped",
            "shutdown: the companions that ran on have stopped; the claim on the machine is let go",
        )

    # ---- what a machine's end consists of ----
    def halt(self) -> None:
        """Under `swap`, on the first end: nothing may open the machine again."""

    def still_running(self, names: list[str]) -> None:
        """The companions that did not stop (empty once they have)."""

    def before_close(self) -> None:
        """Under `swap`, before the machine is closed."""

    def close_machine(self) -> None:
        """Under `swap`: the machine told stop (never a release) and its link closed. An exception is said, not raised."""

    def release(self) -> None:
        """The claim on the machine is let go."""

    def dispose(self) -> None:
        """What outlived the session only for its companions goes."""

    def after_close(self) -> None:
        """Once, after the machine is closed."""

    def finish(self) -> None:
        """At every end, under `_closing`: writers still at work are waited for, bounded."""
