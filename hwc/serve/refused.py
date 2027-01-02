"""The one refusal: a request the machine, a page's question or a command will not carry out; the message is the one the page shows.

Optional: `code` (a stable code a client branches on), `re` (the refused command's type, as a client reads a server's refusal: hwc.client),
`job` (the refused motion's id in the machine's job journal), `detail` (what the raiser has and the message leaves out, for a log). A ValueError:
a command dispatch's refusal."""

from __future__ import annotations

import math
from typing import Any, TypeGuard

JOURNAL_LATE = "journal_late"  # the job journal's disk did not take the intent in time (hwc.serve.machine.jobs)
CAL_LATE = "cal_late"  # the daemon has yet to confirm the drive zeros it was told (hwc.serve.machine.orders cal_late)
HOLD_ENDED = "hold_ended"  # the bench hold a start was sent under ended before its install (hwc.serve.control.bench)


class Reason(str):
    """Why something is refused, in words, for a check that answers with them (None: not refused); `code`: what the refusal raised on it carries."""

    code: str

    def __new__(cls, words: str, code: str) -> Reason:
        reason = super().__new__(cls, words)
        reason.code = code
        return reason


class Refused(ValueError):
    def __init__(
        self,
        message: str = "",
        *,
        code: str | None = None,
        re: str | None = None,
        job: str | None = None,
        detail: Any = None,
    ):
        super().__init__(message)
        self.message = message
        self.code = code
        self.re = re
        self.job = job
        self.detail = detail


def refused_for(what: str, why: str) -> Refused:
    """The refusal of `what` for a check's answer `why`, with its code when it has one (Reason)."""
    return Refused(f"{what}: {why}", code=why.code if isinstance(why, Reason) else None)


def is_number(x: object) -> TypeGuard[int | float]:
    """A JSON number a message may carry: int or float, finite, not a bool (what a refusal checks before reading one)."""
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def is_int(x: object) -> TypeGuard[int]:
    """A JSON integer a message may carry: an int that is not a bool."""
    return isinstance(x, int) and not isinstance(x, bool)
