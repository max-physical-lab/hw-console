"""hwc/ops/sh/deploy.sh: `deploy.live_cmd` runs in the staged checkout once the new version answers. Its output is printed, a failure is said
and logged (live_cmd) and the deploy stays live; a rollback never runs it. Fakes only (uv, launchctl, curl on PATH), a toy table, a bare origin."""

from __future__ import annotations

from pathlib import Path

from tests.deploy_toy import log_phases, prepare, repo, sha12_of, switch


def deploy(tmp: Path, *, live: bool = True, answer: bool = True, live_rc: int = 0, assets: dict | None = None):
    """Prepare the toy repo's HEAD, then `hwc ops deploy sim HEAD`. Returns (the switch's result, the deployed sha12)."""
    repo(tmp, live, assets)
    p = prepare(tmp)
    assert p.returncode == 0, p.stdout + p.stderr
    return switch(tmp, answer=answer, live_rc=live_rc), sha12_of(tmp / "repo")


def test_the_live_step_runs_in_the_staged_checkout_once_the_new_version_answers(tmp_path):
    r, sha12 = deploy(tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "deploy[sim]: live step ran" in r.stdout
    ran_in = Path((tmp_path / "mark").read_text().strip())
    assert ran_in.resolve() == (tmp_path / "deploy" / f"arm-{sha12}").resolve()


def test_a_failing_live_step_is_said_and_logged_and_the_deploy_stays_live(tmp_path):
    r, sha12 = deploy(tmp_path, live_rc=3)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "live_cmd exited 3: the deploy stays live" in r.stdout
    assert (tmp_path / "deploy" / "sim").resolve() == (tmp_path / "deploy" / f"arm-{sha12}").resolve()
    assert [p["rc"] for p in log_phases(tmp_path) if p["phase"] == "live_cmd"] == [3]


def test_a_rollback_never_runs_the_live_step(tmp_path):
    r, _ = deploy(tmp_path, answer=False)
    assert r.returncode == 6, r.stdout + r.stderr  # no previous version: the failed one is stopped
    assert not (tmp_path / "mark").exists()


def test_without_live_cmd_nothing_extra_runs(tmp_path):
    r, _ = deploy(tmp_path, live=False)
    assert r.returncode == 0, r.stdout + r.stderr
    assert not (tmp_path / "mark").exists() and "live_cmd" not in (tmp_path / "state" / "deploy.log").read_text()
