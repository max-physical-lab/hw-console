"""hwc/ops/sh/deploy.sh, the two halves: the switch only points a symlink at what `--prepare-only` made ready. It never syncs, builds, repairs,
harvests (a test breaks the day it does), refuses at once with exit 3 and the prepare command when nothing is ready; the prepare does
the slow work and prunes without touching the release it just made or one a service runs. Toy repo and fakes: tests/deploy_toy.py."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

from tests.deploy_toy import ASSETS, GIT, SH, calls, log_phases, prepare, repo, sha12_of, switch

SLOW = ("uv sync", "make-assets", "repair-judge")  # what only a prepare may call


def releases(tmp: Path) -> list[str]:
    return sorted(p.name for p in (tmp / "deploy").glob("arm-*"))


def test_the_switch_refuses_an_unprepared_commit_at_once_and_names_the_prepare(tmp_path):
    repo(tmp_path, assets=ASSETS)
    r = switch(tmp_path)
    sha12 = sha12_of(tmp_path / "repo")
    assert r.returncode == 3, r.stdout + r.stderr
    assert "not prepared" in r.stdout and f"hwc ops deploy --prepare-only {sha12}" in r.stdout
    assert not (tmp_path / "deploy" / "sim").exists() and not (tmp_path / "deploy" / f"arm-{sha12}").exists()  # not even a worktree
    assert calls(tmp_path) == []  # nothing ran: no uv, no launchctl
    assert log_phases(tmp_path)[-1]["gate"]["code"] == "not_prepared"


def test_the_projects_own_prepare_command_is_what_the_refusal_prints(tmp_path):
    repo(tmp_path, assets=ASSETS, deploy={"prepare_hint": "jobdesk run -c 4 -- sh deploy/x.sh --prepare-only {sha12}"})
    r = switch(tmp_path)
    assert r.returncode == 3 and f"jobdesk run -c 4 -- sh deploy/x.sh --prepare-only {sha12_of(tmp_path / 'repo')}" in r.stdout, r.stdout


def test_a_worktree_without_its_environment_is_not_prepared(tmp_path):
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    for v in (tmp_path / "deploy").glob("venv-*"):
        subprocess.run(["rm", "-rf", str(v)], check=True)
    r = switch(tmp_path)
    assert r.returncode == 3 and "no environment" in r.stdout, r.stdout


def test_a_prepared_commit_switches_and_the_switch_calls_nothing_slow(tmp_path):
    repo(tmp_path, assets=ASSETS)
    p = prepare(tmp_path, "--build-assets")
    assert p.returncode == 0, p.stdout + p.stderr
    after_prepare = len(calls(tmp_path))
    assert all(any(s in c for c in calls(tmp_path)) for s in SLOW)  # (the prepare did all three)
    r = switch(tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr
    mine = calls(tmp_path)[after_prepare:]
    assert not [c for c in mine if any(s in c for s in SLOW)], mine
    assert any(c.startswith("judge ") for c in mine) and any(c.startswith("launchctl kickstart") for c in mine)
    assert all("UV_NO_SYNC=1" in c for c in mine if c.startswith("uv ")), mine  # whatever uv a project's command runs may not sync
    assert (tmp_path / "deploy" / "sim").resolve() == (tmp_path / "deploy" / f"arm-{sha12_of(tmp_path / 'repo')}").resolve()


def test_stale_assets_at_the_switch_are_exit_4_with_the_prepare_named_and_no_repair(tmp_path):
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    n = len(calls(tmp_path))
    r = switch(tmp_path, fresh_rc=1, fresh_msg="web/assets/delivery.json is stale")
    out = r.stdout + r.stderr
    assert r.returncode == 4, out
    assert "web/assets/delivery.json is stale" in out  # the judge's own words reach the reader
    assert f"--prepare-only {sha12_of(tmp_path / 'repo')}" in out and "FULL rebuild 'make-assets'" in out
    assert not [c for c in calls(tmp_path)[n:] if "repair-judge" in c or "make-assets" in c]
    assert not (tmp_path / "deploy" / "sim").exists()


def test_the_build_and_harvest_options_belong_to_the_prepare(tmp_path):
    repo(tmp_path, assets=ASSETS)
    for opt in (["--build-assets"], ["--assets-from", "/x"]):
        r = switch(tmp_path, *opt)
        assert r.returncode == 64 and "--prepare-only" in r.stderr, (opt, r.stderr)


def test_the_prepare_judges_with_the_repair_command_and_refuses_stale_assets(tmp_path):
    repo(tmp_path, assets=ASSETS)
    r = prepare(tmp_path, "--build-assets", fresh_rc=1, fresh_msg="motion_space.json  stale: rig.json")
    assert r.returncode == 4 and "motion_space.json  stale" in r.stdout + r.stderr, r.stdout + r.stderr
    assert any(c.startswith("repair-judge") for c in calls(tmp_path)) and not any(c.startswith("judge ") for c in calls(tmp_path))
    last = log_phases(tmp_path)[-1]
    assert last["phase"] == "prepare_refused" and last["gate"]["code"] == "stale_assets"


def test_the_prepare_logs_phases_a_deploy_count_skips(tmp_path):
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    phases = [p["phase"] for p in log_phases(tmp_path)]
    assert phases == ["preparing", "synced", "building", "prepared"], phases  # no `staged`/`live`: estimate tools count those


def test_a_commit_a_service_runs_is_already_prepared_and_untouched(tmp_path):
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    assert switch(tmp_path).returncode == 0
    n = len(calls(tmp_path))
    r = prepare(tmp_path, "--build-assets")
    assert r.returncode == 0 and "already prepared" in r.stdout, r.stdout + r.stderr
    assert calls(tmp_path)[n:] == []


def test_the_prepare_prunes_but_not_what_it_just_made_nor_what_runs_nor_their_environment(tmp_path):
    """Six old releases; the one being prepared is the oldest of all (a reused worktree, an old mtime) and the running one is older still."""
    repo(tmp_path, assets=ASSETS)
    r0 = tmp_path / "repo"
    assert prepare(tmp_path, "--build-assets").returncode == 0
    me = tmp_path / "deploy" / f"arm-{sha12_of(r0)}"
    live = tmp_path / "deploy" / "arm-live"
    subprocess.run(["git", "-C", str(r0), "worktree", "add", "-q", "--detach", str(live)], check=True)
    (tmp_path / "deploy" / "sim").symlink_to("arm-live")
    for i, n in enumerate("abcdef"):
        d = tmp_path / "deploy" / f"arm-{n}"
        subprocess.run(["git", "-C", str(r0), "worktree", "add", "-q", "--detach", str(d)], check=True)
        os.utime(d, (2_000_000 + i, 2_000_000 + i))
    os.utime(me, (1_000_000, 1_000_000))
    os.utime(live, (900_000, 900_000))
    r = prepare(tmp_path)  # prepared again: the worktree is reused, then the prune runs
    assert r.returncode == 0, r.stdout + r.stderr
    assert me.is_dir() and live.is_dir(), releases(tmp_path)
    assert releases(tmp_path) == sorted(["arm-live", "arm-e", "arm-f", me.name]), releases(tmp_path)  # the newest two others
    assert r.stdout.count("pruned arm-") == 4
    venv = (tmp_path / "deploy").glob("venv-*")
    assert [v for v in venv if (v / "bin" / "python").exists()], "the environment the releases name was pruned"


def test_a_healthy_switch_keeps_what_runs_one_to_go_back_to_what_is_used_and_what_was_prepared_since(tmp_path):
    r0 = repo(tmp_path, assets=ASSETS)
    deploy = tmp_path / "deploy"

    def release(name: str) -> Path:
        subprocess.run(["git", "-C", str(r0), "worktree", "add", "-q", "--detach", str(deploy / name)], check=True)
        return deploy / name

    assert prepare(tmp_path, "--build-assets").returncode == 0
    old, busy, back = release("arm-old"), release("arm-busy"), release("arm-back")
    (deploy / "sim").symlink_to("arm-back")
    (deploy / "venv-stray-pyany").mkdir()
    waiting = release("arm-waiting")
    (waiting / ".hwc-ops").mkdir()
    (waiting / ".hwc-ops" / "prepared").touch()
    later = time.time() + 60
    os.utime(waiting / ".hwc-ops" / "prepared", (later, later))
    user = subprocess.Popen(["sleep", "60"], cwd=busy)
    try:
        r = switch(tmp_path)
    finally:
        user.kill()
        user.wait()
    assert r.returncode == 0, r.stdout + r.stderr
    assert (deploy / ".previous-sim").resolve() == back.resolve()
    assert not old.exists() and not (deploy / "venv-stray-pyany").exists(), r.stdout
    assert releases(tmp_path) == sorted(["arm-back", "arm-busy", "arm-waiting", f"arm-{sha12_of(r0)}"]), r.stdout


def test_a_running_switch_is_not_raced_by_the_prune(tmp_path):
    repo(tmp_path, assets=ASSETS)
    r0 = tmp_path / "repo"
    assert prepare(tmp_path, "--build-assets").returncode == 0
    for n in "abcde":
        subprocess.run(["git", "-C", str(r0), "worktree", "add", "-q", "--detach", str(tmp_path / "deploy" / f"arm-{n}")], check=True)
    before = releases(tmp_path)
    holder = subprocess.Popen(["sh", str(SH / "lockf.sh"), "-k", str(tmp_path / "state/run/deploy.lock"), "sleep", "30"], env={**os.environ, "HWC_OPS_SH": str(SH)})
    try:
        time.sleep(0.5)  # (the holder has the switch's lock)
        r = prepare(tmp_path)
        assert r.returncode == 0, r.stdout + r.stderr
        assert releases(tmp_path) == before and "pruned" not in r.stdout
    finally:
        holder.kill()
        holder.wait()


def test_a_mac_that_is_not_the_services_host_is_refused_for_both_halves(tmp_path):
    repo(tmp_path, assets=ASSETS)
    for args, said in ((("sim", "HEAD"), "sim runs on main, this is elsewhere"), (("--prepare-only", "HEAD"), "the services run on main, this is elsewhere")):
        env = {**os.environ, "HWC_OPS_SH": str(SH), "HWC_OPS_FILE": str(tmp_path / "repo/deploy/ops.json"), "HWC_DEPLOY_LOCKED": "1", "HWC_PLAT_MACHINE": "elsewhere"}
        r = subprocess.run(["sh", str(SH / "deploy.sh"), *args], env=env, capture_output=True, text=True, timeout=30, cwd=tmp_path / "repo")
        assert r.returncode == 64 and said in r.stderr, (args, r.stderr)


def _next_release(tmp_path, **deploy) -> None:
    """A release goes live, then the next commit is there to deploy."""
    r = repo(tmp_path, assets=ASSETS, deploy={"check_cmd": "check-up"} | deploy)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    assert switch(tmp_path).returncode == 0
    (r / "next").write_text("2\n")
    for args in (("add", "next"), ("commit", "-qm", "the next commit")):
        subprocess.run([*GIT, "-C", str(r), *args], check=True)
    subprocess.run(["git", "-C", str(r), "push", "-q", "origin", "HEAD"], check=True)


def _tried(tmp_path, since: int) -> list[str]:
    return [c.split()[0] for c in calls(tmp_path)[since:] if c.startswith(("judge ", "check-up "))]


def test_the_prepare_tries_the_release_and_the_switch_takes_its_word(tmp_path):
    _next_release(tmp_path)
    n = len(calls(tmp_path))
    p = prepare(tmp_path, "--build-assets")
    assert p.returncode == 0 and _tried(tmp_path, n) == ["judge", "check-up"], p.stdout + p.stderr
    n = len(calls(tmp_path))
    r = switch(tmp_path)
    assert r.returncode == 0 and _tried(tmp_path, n) == [], r.stdout + r.stderr
    assert [p["tried"] for p in log_phases(tmp_path) if p["phase"] == "checked"] == ["switch", "prepare"]


def test_a_setting_changed_after_the_prepare_is_tried_again_by_the_switch(tmp_path):
    _next_release(tmp_path)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    (tmp_path / "state" / "env" / "sim.env").write_text("ARM_MACHINE=other\n")
    n = len(calls(tmp_path))
    r = switch(tmp_path)
    assert r.returncode == 0 and _tried(tmp_path, n) == ["judge", "check-up"], r.stdout + r.stderr


def test_a_failed_trial_passes_the_prepare_and_the_switch_keeps_the_old_release(tmp_path):
    _next_release(tmp_path)
    old = (tmp_path / "deploy" / "sim").resolve()
    p = prepare(tmp_path, "--build-assets", check_rc=1)
    assert p.returncode == 0 and "the check failed" in p.stdout, p.stdout + p.stderr
    assert [x["svc"] for x in log_phases(tmp_path) if x["phase"] == "trial_refused"] == ["sim"]
    r = switch(tmp_path, check_rc=1)
    assert r.returncode == 5 and (tmp_path / "deploy" / "sim").resolve() == old, r.stdout + r.stderr


def test_a_release_whose_build_failed_is_not_switched_to(tmp_path):
    repo(tmp_path, assets=ASSETS, deploy={"build_cmd": "false"})
    assert prepare(tmp_path, "--build-assets").returncode == 1
    r = switch(tmp_path)
    assert r.returncode == 3 and "build_cmd did not succeed" in r.stdout, r.stdout + r.stderr
    assert not (tmp_path / "deploy" / "sim").exists()


def test_a_gated_service_is_tried_by_its_switch_alone(tmp_path):
    _next_release(tmp_path, gated=["sim"], gate_cmd="true")
    n = len(calls(tmp_path))
    assert prepare(tmp_path, "--build-assets").returncode == 0
    assert _tried(tmp_path, n) == []
    r = switch(tmp_path)
    assert r.returncode == 0 and _tried(tmp_path, n) == ["judge", "check-up"], r.stdout + r.stderr


def test_a_prepare_leaves_the_environments_hwc_tools_in_the_release_and_neither_half_counts_them_as_dirt(tmp_path):
    """What runs from a release (launcher, backup) finds hwc's shell tools in it, not in another checkout's environment."""
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    release = tmp_path / "deploy" / f"arm-{sha12_of(tmp_path / 'repo')}"
    assert (release / ".hwc-ops" / "ops-lib.sh").read_bytes() == (SH / "ops-lib.sh").read_bytes()
    again = prepare(tmp_path, "--build-assets")  # (the release is staged already: the tools there are not dirt)
    assert again.returncode == 0, again.stdout + again.stderr
    r = switch(tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr


def test_a_release_prepared_before_the_tools_existed_still_switches_and_gets_them(tmp_path):
    """A rollback target (`deploy.sh real <old sha>`) predates .hwc-ops: the switch copies them from its own environment, it never refuses for them."""
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    release = tmp_path / "deploy" / f"arm-{sha12_of(tmp_path / 'repo')}"
    subprocess.run(["rm", "-rf", str(release / ".hwc-ops")], check=True)
    before = len(calls(tmp_path))
    r = switch(tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (release / ".hwc-ops" / "ops-lib.sh").read_bytes() == (SH / "ops-lib.sh").read_bytes()
    assert all("UV_NO_SYNC=1" in c for c in calls(tmp_path)[before:] if c.startswith("uv ")), calls(tmp_path)[before:]  # (copying them syncs nothing)


def test_a_service_link_into_another_projects_release_is_never_taken(tmp_path):
    repo(tmp_path, assets=ASSETS)
    assert prepare(tmp_path, "--build-assets").returncode == 0
    (tmp_path / "deploy" / "other-1234").mkdir()
    (tmp_path / "deploy" / "sim").symlink_to("other-1234")
    r = switch(tmp_path)
    assert r.returncode == 2 and "its own deploy_dir" in r.stdout, r.stdout + r.stderr
    assert os.readlink(tmp_path / "deploy" / "sim") == "other-1234"


def commit(r: Path) -> None:
    subprocess.run([*GIT, "-C", str(r), "add", "-A"], check=True)
    subprocess.run([*GIT, "-C", str(r), "commit", "-qm", "c"], check=True)


def test_the_switch_installs_the_releases_unit_checks_it_and_a_rollback_puts_the_old_one_back(tmp_path):
    r = repo(tmp_path, live=False, deploy={"check_unit": True})
    template = r / "deploy/launchd/com.example.sim.plist.in"
    template.parent.mkdir()
    entry = "import sys, pathlib; sys.exit(0 if pathlib.Path('deploy/ok').exists() else 3)"
    template.write_text('<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>ProgramArguments</key><array>'
                        f"<string>{sys.executable}</string><string>-c</string><string>{entry}</string></array>"
                        "<key>WorkingDirectory</key><string>@HOME@/deploy/@SVC@</string></dict></plist>\n")
    (r / "deploy/ok").write_text("")
    commit(r)
    dest = tmp_path / "Library/LaunchAgents/com.example.sim.plist"
    first = prepare(tmp_path), switch(tmp_path)
    assert first[1].returncode == 0, first[0].stdout + first[1].stdout + first[1].stderr
    old = dest.read_text()
    assert f"{tmp_path}/deploy/sim</string>" in old
    template.write_text(template.read_text().replace("</dict>", "<key>Nice</key><integer>0</integer></dict>"))
    commit(r)
    prepare(tmp_path)
    rolled = switch(tmp_path, answer=False)
    assert rolled.returncode == 8 and dest.read_text() == old, rolled.stdout + rolled.stderr  # (the fake serves no sha)
    (r / "deploy/ok").unlink()
    commit(r)
    prepare(tmp_path)
    refused = switch(tmp_path)
    assert refused.returncode == 5 and "cannot start" in refused.stdout and dest.read_text() == old, refused.stdout + refused.stderr


def test_a_failing_build_step_refuses_the_prepare_after_it_ran_beside_the_assets(tmp_path):
    repo(tmp_path, assets=ASSETS, deploy={"build_cmd": "echo no-daemon; false"})
    r = prepare(tmp_path, "--build-assets")
    assert r.returncode == 1 and "build_cmd failed" in r.stdout and "no-daemon" in r.stdout, r.stdout + r.stderr
    assert [p["phase"] for p in log_phases(tmp_path)][-1] == "prepare_refused"
