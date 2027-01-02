"""The server of a simulated joint machine: the shared hub (ws, lease, deploy facts, hub list) and the machine's page."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from aiohttp import web

from hwc.ops import endpoints
from hwc.project import load_project
from hwc.serve import deployinfo, gzipped, hubs
from hwc.serve.access import Allow
from hwc.serve.app import make_app
from hwc.serve.control.lease import Lease, on_page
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
    get("/api/deploy", deployinfo.handler(Path(root), lambda: state_dir, extra_facts=lambda: {"machine": {"kind": "sim"}}))
    pages = web_dir or Path(root) / "web"
    get("/assets/{name:.+}", gzipped.handler(project.assets))
    three = pages / "node_modules" / "three"
    if three.is_dir():
        get("/three/{name:.+}", gzipped.handler(three))
    get("/runs/{name:.+}", gzipped.handler(state_dir / "runs", keep=4))
    add_pages(app, pages, home=home, build=None)
    return app
