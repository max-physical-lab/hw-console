"""The emulator's pty: the file-descriptor transport the board link is served on (the board side only)."""

from __future__ import annotations

import os
import select
import time

from hwc.motor.linkvocab import LinkClosed

WRITE_TIMEOUT = 0.005  # s a write may wait for the pipe (the emulator's pty, and anything not the real port): the tick is 1.25 ms, a CDC write
# is ~0.1 ms there. The real port is the daemon's. Real-port writes (32 link records, 3,625 writes over 2 ms): p50 2.8,
# p90 6.2, p99 16.6 ms; 516 over 5 ms and 1 over 80 ms (max 170 ms): a 5 ms budget would refuse latency, not a dead link. The 5 ms itself has no
# derivation: pty write times are unmeasured.


def write_within(fd: int, data, budget: float, name: str) -> None:
    """All of `data` to `fd`, LinkClosed ("write stuck") once the fd has taken none of what is left for `budget` s. The deadline is judged only
    by asking the fd: after any wait past it (this thread not run: a process stall, #342) the fd is still asked once with no wait, so bytes it
    takes then are a late write, not a dead link. A fd that says ready and then would block (a pty under load) is asked again until the deadline."""
    view = memoryview(data)
    deadline = time.monotonic() + budget
    try:
        while view:
            _, ready, _ = select.select([], [fd], [], max(deadline - time.monotonic(), 0.0))
            if not ready:
                raise LinkClosed(
                    f"{name}: write stuck ({len(view)} of {len(data)} bytes not taken in {1e3 * budget:.0f} ms)"
                )
            try:
                view = view[os.write(fd, view) :]
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise LinkClosed(
                        f"{name}: write stuck ({len(view)} of {len(data)} bytes would block past {1e3 * budget:.0f} ms)"
                    ) from None
    except LinkClosed:
        raise
    except (
        OSError,
        ValueError,
        TypeError,
    ) as e:  # (TypeError: a fd of None; ValueError: a negative one)
        raise LinkClosed(f"{name}: {e}") from e


class FdTransport:
    """A raw file descriptor (a pty's master or slave, a socket's fd): select for the read, a full write.
    `drop_when_full` (a non-blocking fd): a write that does not all go is LinkClosed at once instead of waiting
    (the emulator's uplink: a G474 does not wait for a PC that does not read)."""

    def __init__(
        self,
        fd: int,
        own: bool = True,
        drop_when_full: bool = False,
        write_timeout: float = WRITE_TIMEOUT,
    ):
        self.fd = fd
        self.own = own
        self.drop = drop_when_full
        self.write_timeout = write_timeout

    def read(self, timeout: float) -> bytes:
        try:
            ready, _, _ = select.select([self.fd], [], [], max(timeout, 0.0))
            if not ready:
                return b""
            data = os.read(self.fd, 4096)
        except BlockingIOError:
            return b""  # (readable by select, and nothing there by the time of the read: a pty does this; not a closed pipe)
        except (OSError, ValueError) as e:
            raise LinkClosed(f"fd {self.fd}: {e}") from e
        if not data:
            raise LinkClosed(f"fd {self.fd}: end of file")
        return data

    def write_some(self, data) -> int:
        """As much of `data` as the fd takes now (a non-blocking fd: 0 when full); LinkClosed on an error. The caller keeps the rest."""
        try:
            return os.write(self.fd, data)
        except BlockingIOError:
            return 0
        except (OSError, ValueError) as e:
            raise LinkClosed(f"fd {self.fd}: {e}") from e

    def write(self, data: bytes) -> None:
        """All of `data`, within `write_timeout`: a write that would block (EAGAIN, a full pipe) is waited for until then and is
        LinkClosed ("stuck") after it; with `drop_when_full` a write that does not all go is LinkClosed at once."""
        view = memoryview(data)
        try:
            if self.drop:
                try:
                    done = os.write(self.fd, view)
                except BlockingIOError:
                    done = 0
                if done != len(view):
                    raise LinkClosed(f"fd {self.fd}: full")
                return
            write_within(self.fd, data, self.write_timeout, f"fd {self.fd}")
        except LinkClosed:
            raise
        except (OSError, ValueError) as e:
            raise LinkClosed(f"fd {self.fd}: {e}") from e

    def close(self) -> None:
        if self.own:
            try:
                os.close(self.fd)
            except OSError:
                pass
