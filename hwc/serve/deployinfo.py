"""GET /api/deploy: what this server is. Which service (HWC_SERVICE, or the consumer's own variable; `dev` for a hand-started one), which
commit, which checkout, where its state lives, how long it has run, and, when the consumer reports it, the drives' power with the one
predicate that says whether the machine may hold power (`energized`). A deploy script polls `sha` to know the new server answers; the
deploy gate (hwc/ops/deploygate.py) reads `energized` before a real restart; the pages show the hubs' `sha` side by side.

`git` is `git describe --always --dirty --abbrev=12` (the string runs carry); it may be a tag path, so `sha` (its 12 hex digits) and `dirty`
are parsed out of it: compare `sha` with `git rev-parse --short=12`. The facts are worked out once, on the first request, off the event
loop (git and the consumer's own readers cost a second or two); a test that makes apps never asks. The consumer's facts (its machine,
calibration, assets) come from `extra_facts`; its power from `live_status`. Nothing here imports a simulator."""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

from aiohttp import web

SCHEMA = "hwc.deploy/1"
SERVICE_ENV = "HWC_SERVICE"  # the supervisor's unit sets it (sim | real | ...); a hand-started server is `dev`
DRIVING = ("on", "tripped", "clearing")  # the default words of a drive that may hold power (a tripped drive counts as running); a consumer's own: `driving=`
SAFE = ("off", "fault")  # the default words of a session state that holds none; a consumer's own: `safe=`
DESCRIBE = re.compile(r"(?:g)?([0-9a-f]{12})(-dirty)?$")
Facts = Callable[[], Mapping[str, Any]]
LiveStatus = Callable[[], Mapping[str, Any] | None]


def git_describe(root: Path) -> str | None:
    """`git describe --always --dirty --abbrev=12` of the checkout at `root`; None when git does not answer."""
    try:
        out = subprocess.run(["git", "-C", str(root), "describe", "--always", "--dirty", "--abbrev=12"], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() or None


def parse_describe(text: str | None) -> tuple[str | None, bool]:
    """A describe string -> (the commit's 12 hex digits, dirty); (None, False) without one."""
    m = DESCRIBE.search(text or "")
    return (m.group(1), m.group(2) is not None) if m else (None, False)


def energized(state: str | None, drives: Any, driving: Sequence[str] = DRIVING, safe: Sequence[str] = SAFE) -> bool:
    """Whether the machine may hold power: the one predicate, served as `energized` and read by the deploy gate and the lane watchdog.
    Unknown counts as energized (the safe direction): any state but one of `safe`, or any drive in a `driving` state. The words are the
    consumer's (its session's own state names: `power` in its ops table, power_words()); the defaults are DRIVING and SAFE."""
    return any(d in driving for d in drives) or state not in safe


def power_words(ops: Mapping[str, Any]) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """(driving, safe) of an ops table: its `power.driving` and `power.safe` word lists, each defaulting to DRIVING / SAFE."""
    power: Mapping[str, Any] = ops.get("power") or {}
    driving: Sequence[str] = power.get("driving") or DRIVING
    safe: Sequence[str] = power.get("safe") or SAFE
    return tuple(driving), tuple(safe)


def facts(
    root: Path,
    state_dir: Callable[[], Path],
    *,
    schema: str = SCHEMA,
    service_env: str = SERVICE_ENV,
    git: Callable[[], str | None] | None = None,
    extra: Facts | None = None,
    started: float | None = None,
) -> dict[str, Any]:
    """Everything that does not change while the server runs."""
    described = git() if git is not None else git_describe(root)
    sha, dirty = parse_describe(described)
    out: dict[str, Any] = {
        "schema": schema,
        "service": os.environ.get(service_env, "dev"),
        "pid": os.getpid(),
        "started": time.time() if started is None else started,
        "git": described,
        "sha": sha,
        "dirty": dirty,
        "cwd": str(root),
        "state_dir": str(state_dir()),
    }
    out.update(extra() if extra is not None else {})
    return out


def handler(
    root: Path,
    state_dir: Callable[[], Path],
    *,
    schema: str = SCHEMA,
    service_env: str = SERVICE_ENV,
    git: Callable[[], str | None] | None = None,
    extra_facts: Facts | None = None,
    live_status: LiveStatus | None = None,
    driving: Sequence[str] = DRIVING,
    safe: Sequence[str] = SAFE,
) -> Callable[[web.Request], Awaitable[web.Response]]:
    """The GET /api/deploy handler (register it inside the access guard, as every route). `root`: the checkout; `state_dir`: read on the
    first request (the environment may change before it); `git`: a describe string reader (default: `git describe` at `root`);
    `extra_facts`: the consumer's fixed facts, merged in; `live_status`: {state, drives} of the live machine, or None (no session yet,
    or a simulated machine): `power` and `energized` are served only when it answers. `driving`, `safe`: the consumer's state words (energized)."""
    started = time.time()
    cached: list[dict[str, Any]] = []

    def build() -> dict[str, Any]:
        return facts(root, state_dir, schema=schema, service_env=service_env, git=git, extra=extra_facts, started=started)

    async def serve(_request: web.Request) -> web.Response:
        if not cached:  # git and the consumer's readers block: off the loop that sends the frames
            cached.append(await asyncio.get_running_loop().run_in_executor(None, build))
        out: dict[str, Any] = {**cached[0], "uptime_s": round(time.time() - started, 1)}
        if live_status is not None and (power := live_status()) is not None:
            out["power"] = dict(power)
            out["energized"] = energized(power.get("state"), power.get("drives") or (), driving, safe)  # absent when the power is not known
        return web.json_response(out)

    return serve
