"""hwc/ops/sh/deploy.sh: `deploy.live_cmd` runs in the staged checkout once the new version answers. Its output is printed, a failure is said
and logged (live_cmd) and the deploy stays live; a rollback never runs it. Fakes only (uv, launchctl, curl on PATH), a toy table, a bare origin."""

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
    "services": {
        "sim": {
            "host": "main",
            "port": 8730,
            "bind": "loopback",
            "label": "com.example.sim",
        }
    },
    "launchd_prefix": "com.example",
}
# the step: records the checkout it ran in ($MARK), prints a line, exits with $LIVE_RC
LIVE = 'echo "$PWD" > "$MARK"; echo "live step ran"; exit "${LIVE_RC:-0}"\n'


def _shims(tmp: Path) -> str:
    """PATH with fake uv (sync), launchctl (the label is installed) and curl (answers $ANSWER as the sha, or nothing when it is empty)."""
    bin_ = tmp / "bin"
    bin_.mkdir(exist_ok=True)
    fakes = {
        "uv": "exit 0",
        "launchctl": "exit 0",
        "curl": 'if [ -n "$ANSWER" ]; then echo "{\\"sha\\": \\"$ANSWER\\"}"; else exit 7; fi',
    }
    for name, body in fakes.items():
        f = bin_ / name
        f.write_text(f'#!/bin/sh\necho "{name} $*" >> {tmp}/calls\n{body}\n')
        f.chmod(0o755)
    return f"{bin_}:{os.environ['PATH']}"


def _repo(tmp: Path, live: bool, assets: dict | None = None) -> Path:
    """The repo to deploy: its table (a deploy.live_cmd when `live`) and the step, committed; origin is a bare repo beside it."""
    repo = tmp / "repo"
    (repo / "deploy").mkdir(parents=True)
    table = (
        TABLE
        | ({"deploy": {"live_cmd": "sh deploy/live.sh"}} if live else {})
        | ({"assets": assets} if assets else {})
    )
    (repo / "deploy" / "ops.json").write_text(json.dumps(table))
    (repo / "deploy" / "live.sh").write_text(LIVE)
    (repo / "uv.lock").write_text(
        "version = 1\n"
    )  # the staged checkout names its shared environment by this file (deploy.sh venv_dir)
    subprocess.run([*GIT, "init", "-q", str(repo)], check=True)
    subprocess.run([*GIT, "-C", str(repo), "add", "-A"], check=True)
    subprocess.run(
        [*GIT, "-C", str(repo), "commit", "-qm", "the commit to deploy"], check=True
    )
    subprocess.run([*GIT, "init", "-q", "--bare", str(tmp / "origin.git")], check=True)
    subprocess.run(
        [*GIT, "-C", str(repo), "remote", "add", "origin", str(tmp / "origin.git")],
        check=True,
    )
    return repo


def deploy(
    tmp: Path,
    *,
    live: bool = True,
    answer: bool = True,
    live_rc: int = 0,
    assets: dict | None = None,
) -> tuple[subprocess.CompletedProcess[str], str]:
    """`hwc ops deploy sim HEAD` on the toy repo. Returns (result, the deployed sha12)."""
    repo = _repo(tmp, live, assets)
    sha12 = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--short=12", "HEAD"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    env = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}
    env |= {
        "PATH": _shims(tmp),
        "HOME": str(tmp),
        "HWC_OPS_SH": str(SH),
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t",
        "HWC_OPS_FILE": str(repo / "deploy" / "ops.json"),
        "HWC_DEPLOY_LOCKED": "1",  # (the lock is tested elsewhere: this runs the steps)
        "HWC_PLAT_MACHINE": "main",
        "HWC_REPO": str(repo),
        "HWC_DEPLOY_DIR": str(tmp / "deploy"),
        "HWC_STATE_DIR": str(tmp / "state"),
        "HWC_POLL_S": "1",
        "ANSWER": sha12 if answer else "",
        "MARK": str(tmp / "mark"),
        "LIVE_RC": str(live_rc),
    }
    r = subprocess.run(
        ["sh", str(SH / "deploy.sh"), "sim", "HEAD"],
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        cwd=repo,
    )
    return r, sha12


def log_phases(tmp: Path) -> list[dict]:
    return [
        json.loads(ln) for ln in (tmp / "state" / "deploy.log").read_text().splitlines()
    ]


def test_the_live_step_runs_in_the_staged_checkout_once_the_new_version_answers(
    tmp_path,
):
    r, sha12 = deploy(tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "deploy[sim]: live step ran" in r.stdout
    ran_in = Path((tmp_path / "mark").read_text().strip())
    assert ran_in.resolve() == (tmp_path / "deploy" / f"arm-{sha12}").resolve()


def test_a_failing_live_step_is_said_and_logged_and_the_deploy_stays_live(tmp_path):
    r, sha12 = deploy(tmp_path, live_rc=3)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "live_cmd exited 3: the deploy stays live" in r.stdout
    assert (tmp_path / "deploy" / "sim").resolve() == (
        tmp_path / "deploy" / f"arm-{sha12}"
    ).resolve()
    assert [p["rc"] for p in log_phases(tmp_path) if p["phase"] == "live_cmd"] == [3]


def test_a_rollback_never_runs_the_live_step(tmp_path):
    r, _ = deploy(tmp_path, answer=False)
    assert r.returncode == 6, (
        r.stdout + r.stderr
    )  # no previous version: the failed one is stopped
    assert not (tmp_path / "mark").exists()


def test_without_live_cmd_nothing_extra_runs(tmp_path):
    r, _ = deploy(tmp_path, live=False)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (
        not (tmp_path / "mark").exists()
        and "live_cmd" not in (tmp_path / "state" / "deploy.log").read_text()
    )


def test_a_stale_product_is_named_and_the_full_rebuild_is_not_offered_blindly(tmp_path):
    assets = {
        "dirs": ["web/assets"],
        "marker": "web/assets/rig.json",
        "fresh_cmd": "echo 'web/assets/delivery.json is stale'; exit 1",
        "build_cmd": "make all-assets",
    }
    r, _ = deploy(tmp_path, assets=assets)
    out = r.stdout + r.stderr
    assert r.returncode == 4, out
    assert (
        "web/assets/delivery.json is stale" in out
    )  # the judge's own words reach the reader
    assert (
        "FULL rebuild 'make all-assets'" in out
    )  # and --build-assets is said to be the whole set, not the cure for any stale line
