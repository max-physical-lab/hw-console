"""A session's build, told step by step (hwc.serve.warming tells the pages waiting for their hello).

The build says which steps it will take (`plan`: a restore reads a snapshot after building, a cold boot does not) and marks
each as it starts (`step`); only the thread a teller is set on reports (the server's build, in its executor): a session
rebuilding itself later tells no one. A step a build skips is skipped: the next one says where it is. The step names are the
consumer's; it may pass `known` (its vocabulary) to have a typo refused."""

from __future__ import annotations

import threading
from collections.abc import Collection
from contextlib import contextmanager

_here = threading.local()


def plan(steps: tuple[str, ...], known: Collection[str] | None = None) -> None:
    """The steps this build takes from here, in order (each one of `known`, if given)."""
    if known is not None and (bad := [s for s in steps if s not in known]):
        raise ValueError(f"build steps {bad}: each one of {tuple(known)}")
    if (teller := getattr(_here, "teller", None)) is not None:
        teller.plan(tuple(steps))


def step(name: str, known: Collection[str] | None = None) -> None:
    """The build starts step `name` (one of `known`, if given), told if this thread has a teller."""
    if known is not None and name not in known:
        raise ValueError(f"build step {name!r}: one of {tuple(known)}")
    if (teller := getattr(_here, "teller", None)) is not None:
        teller.step(name)


@contextmanager
def told(teller):
    """Within it, this thread's build plans and steps go to teller.plan(steps) and teller.step(name)."""
    _here.teller = teller
    try:
        yield
    finally:
        _here.teller = None
