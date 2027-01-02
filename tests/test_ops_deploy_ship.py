"""`hwc ops deploy` with deploy.ship on a systemd host: pack here, send over a fake ssh, switch there with a fake systemctl. The host is a directory
(HWC_HOST_ROOT); a unit's state is a file; the health probe reads the commit each unit was started on."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from hwc import ops

GIT = ("git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false")
API, CAM = "api.service", "camera.service"
SYSTEMCTL = """#!/bin/sh
echo "systemctl $*" >> "$BENCH/calls"
verb=$1; shift
case $verb in
  is-active) [ "$1" != --quiet ] || { [ -e "$BENCH/units/$2" ]; exit; }
             if [ -e "$BENCH/units/$1" ]; then echo active; else echo inactive; fi ;;
  is-enabled) [ -e "$BENCH/enabled/$2" ] ;;
  enable) mkdir -p "$BENCH/enabled"; for u; do : > "$BENCH/enabled/$u"; done ;;
  disable) for u; do rm -f "$BENCH/enabled/$u"; done ;;
  stop) for u; do rm -f "$BENCH/units/$u"; done ;;
  start|restart) for u; do d="$BENCH/deploy/current"; [ "$u" != twin.service ] || d="$BENCH/mac-deploy/twin"
             if [ -e "$d/BROKEN" ]; then echo broken; else cat "$d/COMMIT"; fi > "$BENCH/units/$u"; done ;;
esac
"""
# healthy when the unit runs the expected commit (a release carrying BROKEN starts its units on none)
PROBE = """u="$BENCH/units/api.service"; [ -e "$u" ] || u="$BENCH/units/twin.service"; got=$(cut -c1-12 "$u" 2>/dev/null) && { [ -z "$1" ] || [ "$got" = "$1" ]; } && echo "{\\"sha\\": \\"$got\\"}"
"""
GATE = """[ ! -e "$BENCH/powered" ] || { echo '{"ok": false, "code": "powered"}'; exit 2; }
"""


class Bench:
    def __init__(self, tmp: Path) -> None:
        self.tmp, self.repo, self.deploy, self.host = tmp, tmp / "repo", tmp / "deploy", tmp / "host"
        for d in (tmp / "bin", tmp / "pi", tmp / "units", self.host, self.repo / "deploy", self.repo / "src"):
            d.mkdir(parents=True)
        fakes = {"systemctl": SYSTEMCTL, "ssh": '#!/bin/sh\nfor last; do :; done\nPATH="$BENCH/pi:$PATH" exec sh -c "$last"\n', "sudo": '#!/bin/sh\nshift\nexec "$@"\n'}
        for name, text in fakes.items():
            (tmp / "bin" / name).write_text(text)
            (tmp / "bin" / name).chmod(0o755)
        # the target's sh is the Pi's: dash, which exports no `VAR=x eval` assignment (macOS's sh does)
        (tmp / "pi" / "sh").symlink_to(shutil.which("dash") or "/bin/sh")
        table = {
            "schema": "hwc.ops/1", "project": "toy", "slug": "toy", "state_dir": str(tmp / "state"), "deploy_dir": str(self.deploy),
            "hosts": {"pi": {"ip": "127.0.0.1", "ssh": "me@pi", "role": "primary", "supervisor": "systemd", "sudo": True}},
            "services": {"robot": {"host": "pi", "port": 8765, "bind": "loopback", "label": API, "optional_units": [CAM], "link": "current"}},
            "deploy": {"ship": {"paths": ["src", "deploy"], "pack_cmd": "sh deploy/pack.sh"}, "gated": ["robot"], "gate_cmd": "sh deploy/gate.sh",
                       "probe_cmd": "sh deploy/probe.sh", "files_cmd": "sh deploy/files.sh", "reboot": ["boot/"]},
        }  # fmt: skip
        self.write("deploy/ops.json", json.dumps(table))
        self.write("src/app", "app\n")
        self.write("deploy/gate.sh", GATE)
        self.write("deploy/probe.sh", PROBE)
        self.write("deploy/pack.sh", "echo packed > packed\n")
        self.write("deploy/files.sh", 'mkdir -p "$OUT/etc/systemd/system" "$OUT/boot"\ncp deploy/*.service "$OUT/etc/systemd/system/"\ncp deploy/boot.txt "$OUT/boot/" 2>/dev/null || true\n')
        self.write(f"deploy/{API}", "[Install]\nv1\n")
        subprocess.run([*GIT, "init", "-q", "-b", "main", str(self.repo)], check=True)
        subprocess.run([*GIT, "init", "-q", "--bare", str(tmp / "origin.git")], check=True)
        self.git("remote", "add", "origin", str(tmp / "origin.git"))
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "TOY_"))} | {
            "PATH": f"{tmp / 'bin'}:{os.environ['PATH']}", "BENCH": str(tmp), "HWC_HOST_ROOT": str(self.host), "HWC_OPS_SH": str(ops.SH),
            "HWC_OPS_FILE": str(self.repo / "deploy/ops.json"), "HWC_POLL_S": "1",
            "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t",
        }  # fmt: skip

    def write(self, path: str, text: str) -> None:
        (self.repo / path).write_text(text)

    def git(self, *words: str) -> str:
        return subprocess.run([*GIT, "-C", str(self.repo), *words], check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, merged: bool = True) -> str:
        self.git("add", "-A")
        self.git("commit", "-qm", "c", "--allow-empty")
        if merged:
            self.git("push", "-q", "origin", "main")
        return self.git("rev-parse", "--short=12", "HEAD")

    def run(self, *args: str) -> subprocess.CompletedProcess[str]:
        (self.tmp / "calls").write_text("")
        return subprocess.run(["sh", str(ops.SH / "deploy.sh"), *args], env=self.env, cwd=self.repo, capture_output=True, text=True, timeout=120)

    def ship(self, sha: str) -> subprocess.CompletedProcess[str]:
        r = self.run("--prepare-only", sha)
        assert r.returncode == 0 and "needs jq" not in r.stdout + r.stderr, r.stdout + r.stderr
        return self.run("robot", sha)

    def installed(self) -> dict[str, str]:
        return {str(p.relative_to(self.host)): p.read_text() for p in self.host.rglob("*") if p.is_file()}

    def linked(self) -> str:
        return os.readlink(self.deploy / "current")


@pytest.fixture
def bench(tmp_path):
    return Bench(tmp_path)


def test_a_first_deploy_switches_installs_and_a_second_restarts_nothing(bench):
    sha = bench.commit()
    r = bench.ship(sha)
    assert r.returncode == 0, r.stdout + r.stderr
    assert bench.linked() == f"toy-{sha}" and (bench.deploy / "current/packed").exists()
    assert bench.installed() == {f"etc/systemd/system/{API}": "[Install]\nv1\n"}
    assert f"enable {API}" in (bench.tmp / "calls").read_text() and "tagged deploy/" in r.stdout
    seen = bench.run("status")
    assert seen.returncode == 0 and sha in seen.stdout, seen.stdout + seen.stderr
    other = bench.commit()
    assert bench.run("status").returncode == 1 and bench.run("status", sha).returncode == 0 and bench.run("status", other).returncode == 1
    again = bench.run("robot", sha)
    assert "nothing restarted" in again.stdout and "stop" not in (bench.tmp / "calls").read_text()


def test_a_release_with_no_unit_of_its_own_gets_the_default_one_from_its_supervisor(bench):
    table = json.loads((bench.repo / "deploy/ops.json").read_text())
    del table["deploy"]["files_cmd"]
    bench.write("deploy/ops.json", json.dumps(table))
    (bench.host / "etc/systemd/system").mkdir(parents=True)
    r = bench.ship(bench.commit())
    assert r.returncode == 0, r.stdout + r.stderr
    unit = bench.installed()[f"etc/systemd/system/{API}"]
    assert "service-host.sh robot" in unit and "LimitRTPRIO=90" in unit and "User=" in unit and "@" not in unit.replace("@.", "")
    assert f"enable {API}" in (bench.tmp / "calls").read_text() and f"restart {API}" in (bench.tmp / "calls").read_text()


def test_a_release_that_does_not_come_up_is_rolled_back_with_its_host_files(bench):
    first = bench.commit()
    assert bench.ship(first).returncode == 0
    (bench.tmp / "units" / CAM).write_text("on")
    before = bench.installed()
    bench.write(f"deploy/{API}", "[Install]\nv2\n")
    bench.write("deploy/boot.txt", "new")
    bench.write("deploy/pack.sh", "touch BROKEN\n")
    r = bench.ship(bench.commit())
    assert r.returncode == 6, r.stdout + r.stderr
    assert bench.linked() == f"toy-{first}" and bench.installed() == before
    assert (bench.tmp / "units" / API).read_text().startswith(first) and (bench.tmp / "units" / CAM).exists()


def test_a_dropped_host_file_is_removed_and_a_changed_one_asks_for_a_reboot(bench):
    bench.write("deploy/boot.txt", "v1")
    r = bench.ship(bench.commit())
    assert "REBOOT NEEDED for boot/boot.txt" in r.stdout, r.stdout + r.stderr
    (bench.repo / "deploy/boot.txt").unlink()
    assert bench.ship(bench.commit()).returncode == 0
    assert "boot/boot.txt" not in bench.installed()


def test_a_unit_a_release_no_longer_ships_is_stopped_and_disabled_and_comes_back_on_a_rollback(bench):
    old = "old.service"
    bench.write(f"deploy/{old}", "[Install]\n")
    assert bench.ship(bench.commit()).returncode == 0
    (bench.tmp / "units" / old).write_text("on")  # (the table never named it: only its shipped file did)
    (bench.repo / f"deploy/{old}").unlink()
    bench.write("deploy/pack.sh", "touch BROKEN\n")
    r = bench.ship(bench.commit())
    assert r.returncode == 6, r.stdout + r.stderr
    assert (bench.tmp / "units" / old).exists() and (bench.tmp / "enabled" / old).exists()
    bench.write("deploy/pack.sh", "echo packed > packed\n")
    r = bench.ship(bench.commit())
    assert r.returncode == 0, r.stdout + r.stderr
    assert not (bench.tmp / "units" / old).exists() and not (bench.tmp / "enabled" / old).exists()
    assert f"etc/systemd/system/{old}" not in bench.installed()


def test_a_second_host_gets_its_own_pack_under_its_own_directories(bench):
    table = json.loads((bench.repo / "deploy/ops.json").read_text())
    table["hosts"]["mac"] = {"ip": "127.0.0.2", "ssh": "me@mac", "supervisor": "systemd",
                             "deploy_dir": str(bench.tmp / "mac-deploy"), "state_dir": str(bench.tmp / "mac-state")}
    table["services"]["twin"] = {"host": "mac", "port": 8766, "bind": "loopback", "label": "twin.service", "link": "twin"}
    bench.write("deploy/ops.json", json.dumps(table))
    bench.write("deploy/pack.sh", 'echo "$SHIP_HOST" > packed\n')
    sha = bench.commit()
    assert bench.run("--prepare-only", sha, "--host", "nowhere").returncode == 64
    r = bench.run("--prepare-only", sha, "--host", "mac")
    assert r.returncode == 0, r.stdout + r.stderr
    assert not bench.deploy.exists(), "a host that was not named was reached"
    r = bench.run("--prepare-only", sha)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (bench.deploy / f"toy-{sha}/packed").read_text() == "pi\n"
    assert (bench.tmp / "mac-deploy" / f"toy-{sha}/packed").read_text() == "mac\n"
    r = bench.run("twin", sha)
    assert r.returncode == 0, r.stdout + r.stderr
    assert os.readlink(bench.tmp / "mac-deploy/twin") == f"toy-{sha}", r.stdout + r.stderr
    assert not (bench.deploy / "current").exists()


def test_a_home_relative_deploy_dir_is_under_the_hosts_home_not_this_ones(bench):
    table = json.loads((bench.repo / "deploy/ops.json").read_text())
    table["deploy_dir"] = "~/deploy"
    bench.write("deploy/ops.json", json.dumps(table))
    remote_home = bench.tmp / "remote-home"
    remote_home.mkdir()
    (bench.tmp / "bin/ssh").write_text(f'#!/bin/sh\nfor last; do :; done\nHOME="{remote_home}" PATH="$BENCH/pi:$PATH" exec sh -c "$last"\n')
    sha = bench.commit()
    r = bench.run("--prepare-only", sha)
    assert r.returncode == 0, r.stdout + r.stderr
    assert (remote_home / f"deploy/toy-{sha}/COMMIT").exists()


def test_the_gate_refuses_a_switch_and_nothing_changes(bench):
    sha = bench.commit()
    assert bench.run("--prepare-only", sha).returncode == 0
    (bench.tmp / "powered").write_text("")
    r = bench.run("robot", sha)
    assert r.returncode == 2 and "powered" in r.stdout, r.stdout + r.stderr
    assert not (bench.deploy / "current").exists() and bench.installed() == {} and "stop" not in (bench.tmp / "calls").read_text()


def test_what_is_refused_before_anything_is_sent_or_switched(bench):
    merged = bench.commit()
    r = bench.run("robot", merged)
    assert r.returncode == 3 and "not prepared" in r.stdout
    local = bench.commit(merged=False)
    assert bench.run("--prepare-only", local).returncode == 2 and not bench.deploy.exists()
    assert bench.run("--prepare-only", merged).returncode == 0
    (bench.deploy / f"toy-{merged}/packed").write_text("altered")
    assert bench.run("robot", merged).returncode == 7


def test_only_the_files_a_host_lacks_cross_and_the_release_is_whole(bench):
    bench.write("src/run.sh", "#!/bin/sh\n")
    (bench.repo / "src/run.sh").chmod(0o755)
    (bench.repo / "src/alias").symlink_to("app")
    first = bench.commit()
    assert bench.ship(first).returncode == 0
    bench.write("src/app", "app 2\n")
    sha = bench.commit()
    r = bench.run("--prepare-only", sha)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "sending 3 of " in r.stderr, r.stderr  # the app, COMMIT and release.sha256
    release = bench.deploy / f"toy-{sha}"
    assert (release / "src/app").read_text() == "app 2\n" and os.access(release / "src/run.sh", os.X_OK)
    assert os.readlink(release / "src/alias") == "app" and not (release / ".ship").exists()


def test_a_host_with_sync_gets_its_environment_from_the_lock(bench):
    table = json.loads((bench.repo / "deploy/ops.json").read_text())
    table["hosts"]["pi"]["sync"] = "--only-group pi"
    table["deploy"]["ship"]["paths"] += ["uv.lock"]
    table["deploy"]["build_cmd"] = "test -e .venv && echo built > built"
    bench.write("deploy/ops.json", json.dumps(table))
    bench.write("uv.lock", "lock\n")
    (bench.tmp / "bin/uv").write_text('#!/bin/sh\necho "$*" >> "$BENCH/uv-calls"\nmkdir -p "$UV_PROJECT_ENVIRONMENT"\n')
    (bench.tmp / "bin/uv").chmod(0o755)
    sha = bench.commit()
    r = bench.run("--prepare-only", sha)
    assert r.returncode == 0, r.stdout + r.stderr
    venv = (bench.deploy / f"toy-{sha}/.venv").resolve()
    assert venv.is_dir() and venv.name.startswith("venv-") and "--only-group pi" in (bench.tmp / "uv-calls").read_text()
    assert (bench.deploy / f"toy-{sha}/built").read_text() == "built\n"


def test_a_shipped_prepare_tries_the_running_service_and_the_switch_takes_its_mark(bench):
    table = json.loads((bench.repo / "deploy/ops.json").read_text())
    table["deploy"] |= {"gated": [], "check_cmd": "true"}
    bench.write("deploy/ops.json", json.dumps(table))
    assert bench.ship(bench.commit()).returncode == 0
    r = bench.ship(bench.commit())
    assert r.returncode == 0 and "jq: error" not in r.stderr, r.stdout + r.stderr
    log = [json.loads(ln) for ln in (bench.tmp / "state/deploy.log").read_text().splitlines()]
    assert [x["tried"] for x in log if x["phase"] == "checked"] == ["switch", "prepare"]
