"""Reads answered off the command thread (`Policy.observe`), so a command that holds that thread (a recording, a certification) delays no
reader. A page's read still waits behind that page's own unfinished command: it never answers ahead of what the page wrote.

The live session is a hwc.serve.control.machine.Machine."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor

WORKERS = 4
PENDING = 32  # reads running or waiting, all pages together: past it a read is refused, not queued without bound
_POOL = ThreadPoolExecutor(max_workers=WORKERS, thread_name_prefix="control-read")
_slots = threading.BoundedSemaphore(PENDING)
_LOCK = threading.Lock()
_MARKS = "queued_by_page"  # on each live: {page: its newest queued command not yet run}


def offload(live, msg: dict, page) -> bool:
    """True: `msg` is a read, and is on the read pool or refused because the pool is behind; False: it goes to the queue as every command does."""
    key = live.policy.key(msg)
    with _LOCK:
        last = vars(live).setdefault(_MARKS, {})
        if key not in live.policy.observe or page in last:
            if (
                key not in live.policy.urgent
            ):  # (an urgent one runs ahead of the queue: noted, its end would clear the mark of what it passed)
                last[page] = msg
            return False
    if not _slots.acquire(blocking=False):
        live._out(live.lease.table.refusal(msg, f"the host is behind ({PENDING} reads waiting): dropped", page))
        return True
    try:
        _POOL.submit(live.run_command, page, msg).add_done_callback(lambda _: _slots.release())
    except BaseException:
        _slots.release()
        raise
    return True


def ran(live, page, msg: dict) -> None:
    """`msg` has run: the page's reads go to the pool again if it was the newest of the page's commands."""
    with _LOCK:
        if (last := vars(live).get(_MARKS)) is not None and last.get(page) is msg:
            del last[page]
