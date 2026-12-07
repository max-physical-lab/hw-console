"""hwc.ops.owner: the loser of a device names the winner; a dead owner's note is no owner; a second opener refuses; only the owner removes its
note, and only its own claim's. A sleeping child is the other live process."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from hwc.ops import owner


@pytest.fixture
def note(tmp_path: Path) -> owner.Note:
    return owner.Note("serial", "the port is", lambda: tmp_path / "run")


@pytest.fixture
def other():
    """Another live process, as the owner a note can name."""
    p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    yield p.pid
    p.kill()
    p.wait()


def _write(n: owner.Note, pid: int, label="svc real", device="/dev/x", **extra):
    n.path().parent.mkdir(parents=True, exist_ok=True)
    n.path().write_text(json.dumps({"pid": pid, "label": label, "device": device, "since": time.time(), "git": None, **extra}))


def test_the_note_lives_under_the_run_dir_read_at_each_use(tmp_path):
    where = [tmp_path / "a"]
    n = owner.Note("cam", "the camera is", lambda: where[0])
    assert n.path() == tmp_path / "a" / "cam.owner"
    where[0] = tmp_path / "b"
    assert n.path() == tmp_path / "b" / "cam.owner"


def test_a_live_owner_is_named_and_refuses(note, other):
    _write(note, other)
    assert note.read()["pid"] == other and f"pid {other}" in note.describe()
    with pytest.raises(owner.Owned, match=f"pid {other}"):
        note.claim("/dev/x", "bench")
    with pytest.raises(SystemExit, match=f"the port is owned by svc real pid {other}"):
        note.refuse_if_owned("bench", "wait")
    note.refuse_if_owned("bench", "-", device="/dev/another")  # another device: not this one's


def test_a_dead_owner_is_no_owner_and_a_claim_replaces_it(note):
    dead = subprocess.Popen([sys.executable, "-c", "pass"])
    dead.wait()
    _write(note, dead.pid)
    assert note.read() is None and note.describe() == "no owner on record"
    note.claim("/dev/y", "bench")
    assert note.read()["label"] == "bench"
    note.path().write_text("{half")
    assert note.read() is None
    with pytest.raises(owner.Unreadable):
        note.read_strict()


def test_a_reused_pid_is_dead_by_its_start_time(note):
    _write(note, os.getpid(), started=time.time() - 3600)  # this pid, but a process that started an hour before the note's own
    assert note.read() is None
    _write(note, os.getpid(), started=owner.psutil.Process().create_time())
    assert note.read() is not None


@pytest.mark.parametrize("bad", [{}, {"pid": 0}, {"pid": -3}, {"pid": True}, {"pid": "7"}, {"pid": os.getpid(), "started": "x"}, {"pid": os.getpid(), "started": float("nan")}])
def test_a_note_that_cannot_be_read_is_not_alive(bad):
    assert owner.alive(bad) is False
    assert owner.alive({"pid": os.getpid()}) is True


def test_release_only_removes_its_own_claim(note, other):
    _write(note, other)
    note.release()
    assert note.path().exists(), "another's note stays"
    note.path().unlink()
    note.claim("/dev/x", "svc")
    token = note.read()["token"]
    note.release("not-the-token")
    assert note.path().exists(), "an older claim's token does not remove a newer note"
    note.refuse_if_owned("bench", "-")  # this process's own: no refusal
    note.release(token)
    assert not note.path().exists()


def test_the_note_records_the_repo_head(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "-c", "user.email=a@b", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"], cwd=repo, check=True)
    head = subprocess.run(["git", "rev-parse", "--short=12", "HEAD"], cwd=repo, capture_output=True, text=True, check=True).stdout.strip()
    assert owner.Note("n", "t", lambda: tmp_path, repo_root=repo).draft("/dev/x", "svc")["git"] == head
    assert owner.Note("n", "t", lambda: tmp_path, repo_root=tmp_path).draft("/dev/x", "svc")["git"] is None  # not a repository


def test_a_busy_device_names_the_other_process_never_this_one(note, monkeypatch):
    _write(note, os.getpid())  # this process's own claim: says nothing of who holds the lock
    monkeypatch.setattr(owner, "lsof_seen", {})
    monkeypatch.setattr(owner, "lsof_run", lambda device: [(4242, "node")])
    assert "node pid 4242" in note.holder("/dev/x") and f"pid {os.getpid()}" not in note.holder("/dev/x")
    monkeypatch.setattr(owner, "lsof_seen", {})
    monkeypatch.setattr(owner, "lsof_run", lambda device: [])
    assert "another process (not found)" in note.holder("/dev/x")


def test_the_holder_is_the_notes_when_it_is_another_process(note, other):
    _write(note, other)
    assert f"pid {other}" in note.holder("/dev/x")


def test_lsof_names_are_parsed_without_this_process(monkeypatch):
    out = f"p{os.getpid()}\ncself\np77\ncnode\nf5\n"
    monkeypatch.setattr(owner, "lsof_seen", {})
    monkeypatch.setattr(owner.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, stdout=out))
    assert owner.lsof("/dev/x") == [(77, "node")]
