"""The preflight runner: "would this checkout serve?", answered without a device or a session. A consumer's `--check` composes the checks
it needs, in the order it wants the problems read, and runs them; the deploy runs it in the staged directory before the symlink moves, so a
broken build never replaces a working one.

A check is `fn(facts) -> [problem]`: it may add to `facts` (what was looked at) and returns one line per problem, none when it passes.
A check that crashes is a problem line, not a pass. The building blocks every project has: `imports` (the session's code imports),
`writable` (the state dir takes a file), `table` (the ops table parses). The project's own (its rig, its calibration, its assets) are its own functions."""

from __future__ import annotations

import importlib
import os
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

Facts = dict[str, Any]
Check = Callable[[Facts], list[str]]


def run(checks: Iterable[Check], facts: Facts | None = None) -> dict[str, Any]:
    """{"ok", "problems": [str], "facts": {...}}: ok when there is no problem. The checks run in order, all of them."""
    seen: Facts = {} if facts is None else facts
    problems: list[str] = []
    for check in checks:
        try:
            problems += check(seen)
        except Exception as e:  # noqa: BLE001 a check that crashes is the answer, not an escape
            problems.append(f"{getattr(check, '__name__', 'a check')} does not run: {type(e).__name__}: {e}")
    return {"ok": not problems, "problems": problems, "facts": seen}


def imports(module: str) -> Check:
    """The session's code imports (`module`, e.g. the real-machine session): any failure to import is the answer."""

    def check(facts: Facts) -> list[str]:
        try:
            importlib.import_module(module)
        except Exception as e:  # noqa: BLE001 any import failure is the answer
            return [f"{module} does not import: {type(e).__name__}: {e}"]
        return []

    return check


def writable(state_dir: Callable[[], Path]) -> Check:
    """The state dir exists (made if need be) and takes a file. `state_dir` is called when the check runs."""

    def check(facts: Facts) -> list[str]:
        d = state_dir()
        probe = d / f".check-{os.getpid()}"
        try:
            d.mkdir(parents=True, exist_ok=True)
            probe.write_text("")
            probe.unlink()
        except OSError as e:
            return [f"the state dir {d} is not writable: {e}"]
        return []

    return check


def table(load: Callable[[], Mapping[str, Any]], name: str = "deploy/ops.json") -> Check:
    """The ops table parses (`load()` reads and validates it): the services it names are a fact, a failure a problem."""

    def check(facts: Facts) -> list[str]:
        try:
            facts["services"] = sorted(load()["services"])
        except (OSError, ValueError, KeyError) as e:
            return [f"{name} does not parse: {e}"]
        return []

    return check
