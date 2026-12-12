"""hwc/ops/sh/venv.sh (#497) on a toy git repo and real uv (no dependencies, so no index): the releases with the same uv.lock and the same
.python-version share one environment (<deploys>/venv-<key>), a changed lock gets its own; a release syncs into it and keeps no .venv of its
own; prune-deploys.sh keeps the environment a live release names, and removes one no remaining release names."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from hwc import ops

SH = ops.SH
UV = shutil.which("uv") or "uv"
ID = ["-c", "user.name=t", "-c", "user.email=t@example.com"]


def git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(repo), *ID, *args], check=True, capture_output=True, text=True).stdout.strip()


def uv_lock(repo: Path) -> None:
    subprocess.run([UV, "lock", "-q"], cwd=repo, check=True, capture_output=True, timeout=120)


def make_repo(tmp: Path) -> Path:
    repo = tmp / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    (repo / "pyproject.toml").write_text('[project]\nname = "toy"\nversion = "0.1"\nrequires-python = ">=3.10"\n')
    uv_lock(repo)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "one")
    return repo


def release(repo: Path, deploys: Path, name: str, ref: str) -> Path:
    d = deploys / name
    git(repo, "worktree", "add", "-q", "--detach", str(d), ref)
    return d


def sh_venv(fn: str, *args: str, cwd: Path | None = None) -> str:
    """Calls a venv.sh function (after plat.sh, as the tools source them) and returns its output."""
    r = subprocess.run(
        ["sh", "-c", f'. "$1/plat.sh"; . "$1/venv.sh"; shift; {fn} "$@"', "sh", str(SH), *args],
        capture_output=True, text=True, cwd=cwd, timeout=60, env=os.environ | {"HWC_OPS_SH": str(SH)},
    )  # fmt: skip
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()


def test_releases_with_the_same_lock_and_python_share_one_environment(tmp_path):
    repo = make_repo(tmp_path)
    deploys = tmp_path / "deploy"
    deploys.mkdir()
    a = release(repo, deploys, "toy-aaa", "HEAD")
    (repo / "README.md").write_text("docs only\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "two")
    b = release(repo, deploys, "toy-bbb", "HEAD")  # the same uv.lock
    (repo / "pyproject.toml").write_text('[project]\nname = "toy"\nversion = "0.2"\nrequires-python = ">=3.10"\n')
    uv_lock(repo)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "three")
    c = release(repo, deploys, "toy-ccc", "HEAD")  # a different uv.lock
    key_a = sh_venv("venv_dir", str(a), str(deploys))
    assert key_a == sh_venv("venv_dir", str(b), str(deploys))
    assert key_a.startswith(str(deploys / "venv-")) and key_a != sh_venv("venv_dir", str(c), str(deploys))


def test_the_python_version_is_part_of_the_key(tmp_path):
    repo = make_repo(tmp_path)
    plain = tmp_path / "plain"
    pinned = tmp_path / "pinned"
    for d in (plain, pinned):
        d.mkdir()
        shutil.copy(repo / "uv.lock", d / "uv.lock")
    (pinned / ".python-version").write_text("3.13\n")
    assert sh_venv("venv_key", str(plain)).endswith("-pyany")
    assert sh_venv("venv_key", str(pinned)).endswith("-py3_13")
    assert sh_venv("venv_key", str(plain)) != sh_venv("venv_key", str(pinned))


def test_a_release_without_python_version_makes_no_noise(tmp_path):
    """hw-console#12: `tr < missing 2>/dev/null` lets the shell's own 'No such file' through (the redirect is applied after the input's)."""
    repo = make_repo(tmp_path)
    plain = tmp_path / "plain"
    plain.mkdir()
    shutil.copy(repo / "uv.lock", plain / "uv.lock")
    r = subprocess.run(
        ["sh", "-c", '. "$1/plat.sh"; . "$1/venv.sh"; venv_key "$2"', "sh", str(SH), str(plain)],
        capture_output=True, text=True, timeout=60, env=os.environ | {"HWC_OPS_SH": str(SH)},
    )  # fmt: skip
    assert r.returncode == 0 and r.stdout.endswith("-pyany") and r.stderr == ""


def test_two_releases_sync_into_one_environment_and_neither_keeps_a_venv_of_its_own(tmp_path):
    repo = make_repo(tmp_path)
    deploys = tmp_path / "deploy"
    deploys.mkdir()
    a = release(repo, deploys, "toy-aaa", "HEAD")
    (repo / "README.md").write_text("docs only\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "two")
    b = release(repo, deploys, "toy-bbb", "HEAD")
    venv = sh_venv("venv_dir", str(a), str(deploys))
    for d in (a, b):  # what deploy.sh does: UV_PROJECT_ENVIRONMENT exported, then uv sync --frozen in the release
        r = subprocess.run([UV, "sync", "--frozen", "-q"], cwd=d, env=os.environ | {"UV_PROJECT_ENVIRONMENT": venv}, capture_output=True, text=True, timeout=300)
        assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in deploys.glob("venv-*")) == [Path(venv).name]
    assert (Path(venv) / "bin" / "python").exists()
    assert not (a / ".venv").exists() and not (b / ".venv").exists()


def test_prune_keeps_the_environment_a_live_release_names_and_removes_an_unnamed_one(tmp_path):
    repo = make_repo(tmp_path)
    deploys = tmp_path / "deploy"
    deploys.mkdir()
    a = release(repo, deploys, "toy-aaa", "HEAD")  # live
    (repo / "README.md").write_text("docs only\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "two")
    release(repo, deploys, "toy-bbb", "HEAD")  # same lock, not live: removed (its environment is the live one's, kept)
    (repo / "pyproject.toml").write_text('[project]\nname = "toy"\nversion = "0.2"\nrequires-python = ">=3.10"\n')
    uv_lock(repo)
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "three")
    c = release(repo, deploys, "toy-ccc", "HEAD")  # not live, another lock: removed, its environment with it
    os.symlink(a, deploys / "sim")  # the live service's link
    live_venv = Path(sh_venv("venv_dir", str(a), str(deploys)))
    gone_venv = Path(sh_venv("venv_dir", str(c), str(deploys)))
    live_venv.mkdir()
    gone_venv.mkdir()
    table = tmp_path / "ops.json"
    table.write_text(json.dumps({"schema": "hwc.ops/1", "project": "toy", "slug": "toy", "env_prefix": "TOY", "hosts": {"main": {"ip": "127.0.0.1", "ssh": "me@127.0.0.1"}}, "services": {"sim": {"host": "main", "port": 8730, "bind": "loopback"}}}))  # fmt: skip
    env = os.environ | {"HWC_OPS_FILE": str(table), "HWC_OPS_SH": str(SH), "HWC_DEPLOY_KEEP": "0"}
    r = subprocess.run(["sh", str(SH / "prune-deploys.sh"), str(deploys)], env=env, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    assert a.exists() and not (deploys / "toy-bbb").exists() and not c.exists()
    assert live_venv.exists() and not gone_venv.exists()
    assert f"pruned {gone_venv.name}" in r.stdout and live_venv.name not in r.stdout


def test_prune_keeps_the_live_environment_while_several_releases_remain(tmp_path):
    """venv_dir ends its line: prune's list of the environments the remaining releases name is one line each (grep -x), so with two or more
    releases left in place (DEPLOY_KEEP 3, the default) the live one's environment is not lost in one long line and deleted under the service."""
    repo = make_repo(tmp_path)
    deploys = tmp_path / "deploy"
    deploys.mkdir()
    a = release(repo, deploys, "toy-aaa", "HEAD")
    release(repo, deploys, "toy-bbb", "HEAD")
    os.symlink(a, deploys / "sim")
    live_venv = Path(sh_venv("venv_dir", str(a), str(deploys)))
    live_venv.mkdir()
    table = tmp_path / "ops.json"
    table.write_text(json.dumps({"schema": "hwc.ops/1", "project": "toy", "slug": "toy", "env_prefix": "TOY", "hosts": {"main": {"ip": "127.0.0.1", "ssh": "me@127.0.0.1"}}, "services": {"sim": {"host": "main", "port": 8730, "bind": "loopback"}}}))  # fmt: skip
    env = os.environ | {"HWC_OPS_FILE": str(table), "HWC_OPS_SH": str(SH)}
    r = subprocess.run(["sh", str(SH / "prune-deploys.sh"), str(deploys)], env=env, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    assert (deploys / "toy-bbb").exists() and live_venv.exists() and "pruned" not in r.stdout
