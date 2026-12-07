"""hwc.ops: the operations toolbox every hardware project shares (atomic writes, the owner note of a single-owner device, structured
logs, the endpoint table), driven by one declarative file, `deploy/ops.json` (schema `hwc.ops/1`, hwc/ops/config.py).

Nothing here imports mujoco or aiohttp, and the modules are stdlib plus psutil: shell tools, launchd jobs and the real-machine path import
them. A project's own names (its prefix, its state directory) come from its ops.json, never from this package."""

from __future__ import annotations

from pathlib import Path

SCHEMA = "hwc.ops/1"  # the ops.json contract (hwc/ops/config.py)
FILE = Path("deploy") / "ops.json"  # where a project keeps it, relative to its root
SH = Path(__file__).parent / "sh"  # the shell tools (`hwc path ops`): plat.sh, lockf.sh, service-host.sh, deploy.sh ...; HWC_OPS_SH points here
ENV_FILE = "HWC_OPS_FILE"  # names another file (a sandbox, a worktree's copy): read before a search from the cwd
