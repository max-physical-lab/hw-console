"""A toy project for hwc/ops/sh/deploy.sh: a repo with its ops table, a bare origin, and PATH shims (uv, launchctl, curl, and the table's
judge / repair / build commands) that log every call to <tmp>/calls. `prepare()` and `switch()` run the two halves of `hwc ops deploy`."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from hwc import ops

SH = ops.SH
GIT = ("git", "-c", "user.name=t", "-c", "user.email=t@t")
TABLE = {
    "schema": "hwc.ops/1",
    "project": "arm-lab",
    "slug": "arm",
    "env_prefix": "ARM",
    "hosts": {"main": {"ip": "127.0.0.1", "ssh": "me@127.0.0.1", "role": "primary"}},
    "services": {"sim": {"host": "main", "port": 8730, "bind": "loopback", "label": "com.example.sim"}},
    "launchd_prefix": "com.example",
}
ASSETS = {
    "dirs": ["assets"],
    "marker": "assets/rig.json",
    "fresh_cmd": "judge",  # the switch's read-only judge
    "repair_cmd": "repair-judge",  # the prepare's judge: may repair
    "build_cmd": "make-assets",
    "clone_from": ["$svc"],
}
# the step: records the checkout it ran in ($MARK), prints a line, exits with $LIVE_RC
LIVE = 'echo "$PWD" > "$MARK"; echo "live step ran"; exit "${LIVE_RC:-0}"\n'
SYNC = 'mkdir -p "$UV_PROJECT_ENVIRONMENT/bin"; : > "$UV_PROJECT_ENVIRONMENT/bin/python"; chmod +x "$UV_PROJECT_ENVIRONMENT/bin/python"'


def shims(tmp: Path) -> str:
    """PATH with the fakes first: uv (`sync` makes the environment), launchctl (the label is installed), curl (answers $ANSWER as the sha, or
    nothing), judge, repair-judge (what `fresh_cmd` / `repair_cmd` name: exit $FRESH_RC with $FRESH_MSG) and make-assets (the build)."""
    bin_ = tmp / "bin"
    bin_.mkdir(exist_ok=True)
    fakes = {
        "uv": f'case "$1" in sync) {SYNC};; run) echo "{SH}";; esac',  # (`uv run hwc path ops`: the tools of the environment)
        "launchctl": f'case "$1" in bootout) : > {tmp}/out ;; bootstrap) rm -f {tmp}/out ;; print) [ ! -e {tmp}/out ] ;; esac',
        "curl": 'if [ -n "$ANSWER" ]; then echo "{\\"sha\\": \\"$ANSWER\\"}"; else exit 7; fi',
        "judge": 'echo "$FRESH_MSG" >&2; exit "${FRESH_RC:-0}"',
        "repair-judge": 'echo "$FRESH_MSG" >&2; exit "${FRESH_RC:-0}"',
        "check-up": 'exit "${CHECK_RC:-0}"',
        "make-assets": "mkdir -p assets && echo '{}' > assets/rig.json",
    }
    for name, body in fakes.items():
        f = bin_ / name
        f.write_text(f'#!/bin/sh\necho "{name} $* UV_NO_SYNC=${{UV_NO_SYNC:-}}" >> {tmp}/calls\n{body}\n')
        f.chmod(0o755)
    return f"{bin_}:{os.environ['PATH']}"


def repo(tmp: Path, live: bool = True, assets: dict | None = None, deploy: dict | None = None) -> Path:
    """The repo to deploy: its table (a deploy.live_cmd when `live`, `assets` as given, extra `deploy` keys) and the step, committed; origin is a bare repo."""
    r = tmp / "repo"
    (r / "deploy").mkdir(parents=True)
    dep = ({"live_cmd": "sh deploy/live.sh"} if live else {}) | (deploy or {})
    table = TABLE | ({"deploy": dep} if dep else {}) | ({"assets": assets} if assets else {})
    (r / "deploy" / "ops.json").write_text(json.dumps(table))
    (r / "deploy" / "live.sh").write_text(LIVE)
    (r / "uv.lock").write_text("version = 1\n")  # the staged checkout names its shared environment by this file (venv.sh)
    (r / ".gitignore").write_text("assets/\n")  # build products are ignored, as a project's are
    subprocess.run([*GIT, "init", "-q", str(r)], check=True)
    subprocess.run([*GIT, "-C", str(r), "add", "-A"], check=True)
    subprocess.run([*GIT, "-C", str(r), "commit", "-qm", "the commit to deploy"], check=True)
    subprocess.run([*GIT, "init", "-q", "--bare", str(tmp / "origin.git")], check=True)
    subprocess.run([*GIT, "-C", str(r), "remote", "add", "origin", str(tmp / "origin.git")], check=True)
    return r


def sha12_of(r: Path) -> str:
    return subprocess.run(["git", "-C", str(r), "rev-parse", "--short=12", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()


def run(tmp: Path, *args: str, answer: bool = True, live_rc: int = 0, fresh_rc: int = 0, fresh_msg: str = "", check_rc: int = 0) -> subprocess.CompletedProcess[str]:
    """`deploy.sh <args>` on the toy repo (made by `repo()` first)."""
    r = tmp / "repo"
    env = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}
    env |= {
        "PATH": shims(tmp),
        "HOME": str(tmp),
        "HWC_OPS_SH": str(SH),
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t",
        "HWC_OPS_FILE": str(r / "deploy" / "ops.json"),
        "HWC_DEPLOY_LOCKED": "1",  # (the lock is tested elsewhere: this runs the steps)
        "HWC_PLAT_MACHINE": "main",
        "HWC_REPO": str(r),
        "HWC_DEPLOY_DIR": str(tmp / "deploy"),
        "HWC_STATE_DIR": str(tmp / "state"),
        "HWC_POLL_S": "1",
        "ANSWER": sha12_of(r) if answer else "",
        "MARK": str(tmp / "mark"),
        "LIVE_RC": str(live_rc),
        "FRESH_RC": str(fresh_rc),
        "FRESH_MSG": fresh_msg,
        "CHECK_RC": str(check_rc),
    }
    return subprocess.run(["sh", str(SH / "deploy.sh"), *args], env=env, capture_output=True, text=True, timeout=120, cwd=r)


def prepare(tmp: Path, *args: str, **kw) -> subprocess.CompletedProcess[str]:
    return run(tmp, "--prepare-only", "HEAD", *args, **kw)


def switch(tmp: Path, *args: str, **kw) -> subprocess.CompletedProcess[str]:
    return run(tmp, "sim", "HEAD", *args, **kw)


def calls(tmp: Path) -> list[str]:
    f = tmp / "calls"
    return f.read_text().splitlines() if f.exists() else []


def log_phases(tmp: Path) -> list[dict]:
    return [json.loads(ln) for ln in (tmp / "state" / "deploy.log").read_text().splitlines()]
