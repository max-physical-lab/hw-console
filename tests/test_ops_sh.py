"""hwc/ops/sh: the shell tools a project's wrappers exec (`hwc ops deploy|install|backup|prune|harvest|host|crash`), on a toy table
(an `arm` project: no robot words, no consumer files). The tools parse, `hwc path ops` finds them, a missing table is exit 78 and a wrong
service exit 64, plat_machine is the table's, lockf is lockf, prune keeps what it must and backup mirrors with its manifest."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import time
from pathlib import Path

import pytest

from hwc import ops

SH = ops.SH
TOOLS = sorted(p.name for p in SH.glob("*.sh"))
TABLE = {
    "schema": "hwc.ops/1",
    "project": "arm-lab",
    "slug": "arm",
    "env_prefix": "ARM",
    "hosts": {"main": {"ip": "127.0.0.1", "ssh": "me@127.0.0.1", "role": "primary"}, "laptop": {"ip": "100.64.0.3", "ssh": "me@100.64.0.3"}},
    "services": {"sim": {"host": "main", "port": 8730, "bind": "loopback", "label": "com.example.sim"}},
    "jobs": {"backup": "daily"},
    "launchd_prefix": "com.example",
}


def table(tmp: Path, **extra: object) -> Path:
    f = tmp / "deploy" / "ops.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(TABLE | extra))
    return f


def sh(args: list[str], tmp: Path, env: dict[str, str] | None = None, **kw) -> subprocess.CompletedProcess[str]:
    base = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}
    return subprocess.run(["sh", *args], capture_output=True, text=True, cwd=tmp, env=base | {"HWC_OPS_SH": str(SH)} | (env or {}), timeout=60, **kw)


@pytest.mark.parametrize("name", TOOLS)
def test_every_tool_parses(name):
    assert subprocess.run(["sh", "-n", str(SH / name)]).returncode == 0, name


def test_the_tools_are_where_the_cli_says():
    from hwc.cli import main

    assert main(["path", "ops"]) == 0 and (SH / "ops-lib.sh").is_file() and {"deploy.sh", "plat.sh", "backup.sh", "lockf.sh"} <= set(TOOLS)


@pytest.mark.parametrize("tool", ["deploy.sh", "install.sh", "backup.sh", "prune-deploys.sh", "service-host.sh"])
def test_no_table_is_exit_78_and_says_what_is_missing(tmp_path, tool):
    r = sh([str(SH / tool), "sim"], tmp_path)
    assert r.returncode == 78 and "ops table" in r.stderr, (r.returncode, r.stderr)


@pytest.mark.parametrize("tool,usage", [("deploy.sh", "usage: hwc ops deploy"), ("install.sh", "usage: hwc ops install")])
def test_an_unknown_service_is_a_usage_error(tmp_path, tool, usage):
    f = table(tmp_path)
    r = sh([str(SH / tool), "nope"], tmp_path, {"HWC_OPS_FILE": str(f), "HWC_DEPLOY_LOCKED": "1"})
    assert r.returncode == 64 and usage in r.stderr and "sim" in r.stderr, (r.returncode, r.stderr)


def plat(tmp: Path, script: str, env: dict[str, str] | None = None) -> str:
    r = sh(["-c", f'. "{SH}/plat.sh" && {script}'], tmp, env)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()


def test_plat_machine_is_the_table_host_whose_ip_this_mac_has(tmp_path):
    f = table(tmp_path)
    assert plat(tmp_path, "plat_machine", {"HWC_OPS_FILE": str(f)}) == "main"  # (every Mac has 127.0.0.1)
    assert plat(tmp_path, "plat_machine", {"HWC_OPS_FILE": str(f), "ARM_PLAT_MACHINE": "laptop"}) == "laptop"  # the project's prefix
    assert plat(tmp_path, "plat_machine", {"HWC_PLAT_MACHINE": "x", "ARM_PLAT_MACHINE": "y", "HWC_OPS_FILE": str(f)}) == "x"  # HWC_ wins


def test_plat_overrides_read_the_projects_prefix(tmp_path):
    f = table(tmp_path)
    rss = tmp_path / "rss"
    rss.write_text("4242 12345\n")
    assert plat(tmp_path, "plat_tree_rss 4242", {"HWC_OPS_FILE": str(f), "ARM_PLAT_RSS_FILE": str(rss)}) == "12345"
    assert plat(tmp_path, "plat_availgb", {"HWC_OPS_FILE": str(f), "ARM_PLAT_AVAIL_GB": "7.5"}) == "7.5"


def lockf(tmp: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return sh([str(SH / "lockf.sh"), *args], tmp)


def test_lockf_runs_the_command_and_a_held_lock_is_75(tmp_path):
    lock = tmp_path / "l.lock"
    assert lockf(tmp_path, str(lock), "true").returncode == 0
    assert lockf(tmp_path, str(lock), "sh", "-c", "exit 3").returncode == 3  # the command's status
    holder = subprocess.Popen(["sh", str(SH / "lockf.sh"), "-k", str(lock), "sleep", "30"], env={**os.environ, "HWC_OPS_SH": str(SH)},
                              start_new_session=True)
    try:
        deadline = time.monotonic() + 10
        while True:  # the holder has the lock once a second taker is refused
            r = lockf(tmp_path, "-s", "-t", "0", str(lock), "true")
            if r.returncode == 75 or time.monotonic() > deadline:
                break
            time.sleep(0.05)
        assert r.returncode == 75
    finally:
        os.killpg(holder.pid, signal.SIGKILL)  # the command too: on Linux it holds the lock as well
        holder.wait()
    assert lockf(tmp_path, "-t", "10", str(lock), "true").returncode == 0  # released


def git(cwd: Path, *a: str) -> str:
    env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    return subprocess.run(["git", "-C", str(cwd), *a], capture_output=True, text=True, check=True, env=env).stdout


def test_prune_keeps_the_running_the_legacy_and_the_newest(tmp_path):
    """Seven releases: the symlink's target, the legacy one (deploy.legacy) and the newest DEPLOY_KEEP are kept, the rest are removed."""
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-q")
    git(repo, "commit", "-q", "--allow-empty", "-m", "c")
    deploys = tmp_path / "deploys"
    deploys.mkdir()
    for i, n in enumerate("abcdefg"):
        git(repo, "worktree", "add", "-q", "--detach", str(deploys / f"arm-{n}"))
        os.utime(deploys / f"arm-{n}", (1_000_000 + i, 1_000_000 + i))
    (deploys / "sim").symlink_to("arm-b")
    f = table(tmp_path, deploy={"legacy": {"sim": "arm-a"}})
    r = sh([str(SH / "prune-deploys.sh"), str(deploys)], tmp_path, {"HWC_OPS_FILE": str(f), "ARM_DEPLOY_KEEP": "2"})
    assert r.returncode == 0, r.stderr
    kept = sorted(p.name for p in deploys.glob("arm-*"))
    assert kept == ["arm-a", "arm-b", "arm-f", "arm-g"], (kept, r.stdout)  # legacy, running, the newest two
    assert r.stdout.count("pruned") == 3


def backup(tmp: Path, state: Path, dest: Path) -> subprocess.CompletedProcess[str]:
    f = table(tmp, state_dir=str(state), backup={"dest": str(dest)})
    return sh([str(SH / "backup.sh")], tmp, {"HWC_OPS_FILE": str(f)})


def test_backup_mirrors_the_state_dir_with_its_manifest_but_not_run(tmp_path):
    state, dest = tmp_path / "state", tmp_path / "drive" / "arm-state"
    (state / "logs").mkdir(parents=True)
    (state / "logs" / "a.log").write_text("hello\n")
    (state / "x.json").write_text("{}\n")
    (tmp_path / "drive").mkdir()
    r = backup(tmp_path, state, dest)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (dest / "x.json").read_text() == "{}\n" and (dest / "logs" / "a.log").exists() and not (dest / "run").exists()
    man = (state / "MANIFEST.sha256").read_text().splitlines()
    assert [ln[66:] for ln in man] == ["logs/a.log", "x.json"] and (dest / "MANIFEST.sha256").read_text().splitlines() == man
    steps = [json.loads(ln)["step"] for ln in (state / "backup.log").read_text().splitlines()]
    assert steps == ["manifest", "mirrored", "done"]


def test_backup_with_no_drive_is_exit_3_and_writes_nothing(tmp_path):
    state = tmp_path / "state"
    state.mkdir()
    r = backup(tmp_path, state, tmp_path / "unmounted" / "arm-state")
    assert r.returncode == 3 and not (tmp_path / "unmounted").exists()
    assert json.loads((state / "backup.log").read_text().splitlines()[-1])["step"] == "skipped"


def test_plat_functions_leave_a_callers_short_variables_alone(tmp_path):
    """plat.sh is sourced into the caller's shell: its functions may not clobber `_f`, `_v`, `_m` (lane-mem.sh's foot_snap keeps its file in `_f`
    across a plat_footprint call; the clobbered path silently dropped every footprint reading)."""
    f = table(tmp_path)
    call = "; ".join(("plat_availgb", "plat_swapping", "plat_swapused", "plat_machine", "plat_footprint", "plat_tree_rss $$"))
    out = plat(tmp_path, f'_f=F _v=V _m=M; {{ {call}; }} >/dev/null 2>&1; echo "$_f$_v$_m"', {"HWC_OPS_FILE": str(f)})
    assert out == "FVM"


def test_a_remote_runs_pushes_get_the_keepalive_its_ssh_calls_have(tmp_path):
    """git's ssh takes none of ssh_'s options: a push over a connection that died without a word never returned."""
    f = table(tmp_path)
    script = f'tool=t; . "{SH}/remote-lib.sh"; printf %s "$GIT_SSH_COMMAND"'
    env = {"HWC_OPS_FILE": str(f), "GIT_SSH_COMMAND": ""}
    r = sh(["-c", script], tmp_path, env)
    assert r.returncode == 0 and "ServerAliveInterval=30" in r.stdout and "ServerAliveCountMax=6" in r.stdout, r.stderr
    assert sh(["-c", script], tmp_path, env | {"GIT_SSH_COMMAND": "my-ssh"}).stdout == "my-ssh"  # a caller's own is kept


def test_a_remote_runs_pushes_go_over_the_connection_its_ssh_calls_opened(tmp_path):
    """Without it every push of a run is a new handshake with the far machine."""
    f = table(tmp_path)
    script = f'tool=t; . "{SH}/remote-lib.sh"; ssh() {{ printf "%s " "$@"; }}; ssh_ host true; echo; printf %s "$GIT_SSH_COMMAND"'
    r = sh(["-c", script], tmp_path, {"HWC_OPS_FILE": str(f), "GIT_SSH_COMMAND": ""})
    calls, git = r.stdout.split("\n", 1)
    path = next(w for w in calls.split() if w.startswith("ControlPath="))
    assert path in git.replace("'", ""), r.stdout + r.stderr
    assert "ControlMaster=no" in git  # git never leaves a master of its own behind, holding a push's output open


def test_each_remote_run_has_a_connection_of_its_own(tmp_path):
    """One master for all the runs to a host shared sshd's MaxSessions (10) between them: the sessions past it were refused (hw-console#16)."""
    f = table(tmp_path)
    script = f'tool=t; . "{SH}/remote-lib.sh"; ssh() {{ printf "%s " "$@"; }}; ssh_ host true'
    env = {"HWC_OPS_FILE": str(f), "GIT_SSH_COMMAND": ""}
    paths = [next(w for w in sh(["-c", script], tmp_path, env).stdout.split() if w.startswith("ControlPath=")) for _ in range(2)]
    assert paths[0] != paths[1] and all(len(p.split("=", 1)[1].replace("%C", "x" * 40)) < 90 for p in paths), paths


def test_a_cleanup_with_no_ref_to_delete_is_not_a_failure(tmp_path):
    """GNU xargs runs its command once on empty input, so `git update-ref -d` ran with no argument on every Linux node (hw-console#15)."""
    bin = tmp_path / "bin"
    bin.mkdir()
    (bin / "xargs").write_text(  # GNU's: with no input the command runs once without arguments, unless -r
        '#!/bin/sh\nr=0\nwhile [ "${1#-}" != "$1" ]; do [ "$1" = -r ] && r=1; shift; done\n'
        'read -r l || { [ "$r" = 1 ] && exit 0; exec "$@"; }\nexec "$@" "$l"\n'
    )
    (bin / "git").write_text('#!/bin/sh\ncase "$1" in for-each-ref) exit 0 ;; update-ref) [ "$#" -gt 2 ] || exit 129 ;; esac\n')
    for b in bin.iterdir():
        b.chmod(0o755)
    f = table(tmp_path, checkout_rel="co")
    (tmp_path / "co").mkdir()
    script = f'tool=t; . "{SH}/remote-lib.sh"; sh -c "$_cleanup_sh" sh /nonexistent id-1 "$repo"'
    r = sh(["-c", script], tmp_path, {"HWC_OPS_FILE": str(f), "HOME": str(tmp_path), "PATH": f"{bin}:{os.environ['PATH']}"})
    assert r.returncode == 0, r.stdout + r.stderr
