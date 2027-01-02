"""The server of a simulated joint machine: the shared hub (ws, lease, deploy facts, hub list) and the machine's page."""

from __future__ import annotations

import argparse
from collections.abc import Callable
from pathlib import Path
from typing import Any

from aiohttp import web

from hwc.ops import endpoints
from hwc.ops.config import load_ops
from hwc.project import load_project
from hwc.serve import deployinfo, gzipped, hubs
from hwc.serve.access import Allow
from hwc.serve.app import make_app
from hwc.serve.control.lease import Lease, on_page
from hwc.serve.lifecycle import serve_with_signals
from hwc.serve.machine.config import session_config
from hwc.serve.pages import add_pages
from hwc.serve.simjoint.host import SimJoints, holds, table
from hwc.serve.simjoint.motion import Joint
from hwc.serve.verbs import EMU, Verb

# a page on a loaded computer can be stuck for many seconds and answers no ping meanwhile; dropping it costs it a redial, and a
# simulated machine has nothing to make safe, so a page is given 30 s before it counts as gone
HEARTBEAT = 60.0


def make_sim_app(root: Path, *, build: Callable[..., SimJoints], joints: tuple[Joint, ...], scripts: dict[str, Any] | None = None,
                 verbs: tuple[Verb, ...] = (), ops: dict, port: int, bind: str, state_dir: Path, home: str = "control.html",
                 web_dir: Path | None = None) -> web.Application:
    """`root`: the machine's repo (hwc.json, web/, assets); `build(emit, lease)` -> its session (give it `runs=state_dir / "runs"` to record)."""
    scripts = scripts or {}
    project = load_project(root)
    rows = table(joints, scripts, verbs)
    state_dir.mkdir(parents=True, exist_ok=True)
    lease = Lease(rows.policy_for(EMU), table=rows, holds=holds(lambda: state_dir, f"{project.id.upper()}_HOLD"), hub="sim")
    config = session_config(lambda emit: build(emit, lease), lease=lease, on_page=on_page(lease))
    config.heartbeat = HEARTBEAT
    app = make_app(config, allow=Allow.parse(endpoints.allow(ops), bind, siblings=hubs.siblings(ops, port)), prewarm=True)
    get = app.router.add_get
    get("/api/hubs", hubs.handler(lambda: ops))
    service_env = f"{ops.get('env_prefix') or ops.get('slug', project.id).upper()}_SERVICE"  # what service-host.sh sets
    get("/api/deploy", deployinfo.handler(Path(root), lambda: state_dir, service_env=service_env, extra_facts=lambda: {"machine": {"kind": "sim"}}))
    pages = web_dir or Path(root) / "web"
    get("/assets/{name:.+}", gzipped.handler(project.assets))
    three = pages / "node_modules" / "three"
    if three.is_dir():
        get("/three/{name:.+}", gzipped.handler(three))
    get("/runs/{name:.+}", gzipped.handler(state_dir / "runs", keep=4))
    add_pages(app, pages, home=home, build=None)
    return app


Built = tuple[Callable[[Callable, Lease], SimJoints], tuple[Joint, ...]]  # (session(emit, lease), the driven joints)


def run_sim(root: Path, build: Callable[[Path], Built], *, verbs: tuple[Verb, ...] = (), scripts: dict[str, Any] | None = None,
            port: int, check: Callable[[], None] | None = None) -> None:
    """A machine's `python -m <its server> [--port P] [--bind IP] [--state-dir DIR] [--check]`, which hwc's service-host.sh starts
    (`services.<s>.run` of ops.json). `build(state_dir)`; `--check` builds the app, runs `check`, prints ok."""
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=port)
    p.add_argument("--bind", default="127.0.0.1")
    p.add_argument("--state-dir", type=Path, default=Path(root) / ".state")
    p.add_argument("--check", action="store_true")
    a = p.parse_args()
    state = a.state_dir.expanduser()
    session, joints = build(state)
    app = make_sim_app(root, build=session, joints=joints, verbs=verbs, scripts=scripts, ops=load_ops(Path(root) / "deploy" / "ops.json"),
                       port=a.port, bind=a.bind, state_dir=state)
    if not a.check:
        serve_with_signals(app, a.bind, a.port)
        return
    if check is not None:
        check()
    print("ok")
