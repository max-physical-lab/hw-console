"""hwc/ops/sh backup.sh's COMPLETE_TO on a toy table: each copy of the state dir says up to when it is complete, and only when it is
(hw-console#26). Fixtures: tests/backup_rig.py."""

from __future__ import annotations

import re
import shutil
import time

import pytest

from tests.backup_rig import BACKUP, mirror_rig, plan, run, steps

DAWN = "2026-01-01T00:00:00Z\n"  # the mark of an earlier run


def _mark(root) -> str:
    return (root / "COMPLETE_TO").read_text()


def test_both_copies_say_up_to_when_they_are_complete_and_the_state_dir_does_not(tmp_path):
    """hw-console#26: the time is when the run began to list, so a record closed before it is in the copy and one closed after it may not be."""
    state, dest, mirror, f = mirror_rig(tmp_path)
    before = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    for tool in ("sha256sum", "shasum"):  # the hashing, which follows the listing, takes over a second
        if real := shutil.which(tool):
            shim = tmp_path / "bin" / tool
            shim.write_text(f'#!/bin/sh\nsleep 1.1\nexec "{real}" "$@"\n')
            shim.chmod(0o755)
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n", _mark(dest)) and _mark(mirror) == _mark(dest)
    listed = [s for s in steps(state) if s["step"] == "manifest"][-1]["utc"]
    assert before <= _mark(dest).strip() < listed
    assert not (state / "COMPLETE_TO").exists() and "COMPLETE_TO" not in (dest / "MANIFEST.sha256").read_text()


@pytest.mark.parametrize("call", ["23\nrsync(1): error: {state}/records/a.raw.1: open (2) in /: No such file or directory\n", "1\nrsync(9): error: something odd\n"])
def test_a_copy_that_lacks_something_keeps_its_earlier_mark(tmp_path, call):
    """A source that vanished during the copy may have been renamed after rsync listed its folder: then it is in the copy under neither name."""
    state, dest, mirror, f = mirror_rig(tmp_path)
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0
    for root in (dest, mirror):
        (root / "COMPLETE_TO").write_text(DAWN)
    plan(tmp_path, call.format(state=state), "0\n")
    run(tmp_path, BACKUP, table_file=f)
    assert (_mark(dest), _mark(mirror)) == (DAWN, DAWN)
    plan(tmp_path, "0\n")
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0 and _mark(dest) == _mark(mirror) > DAWN


def test_a_cold_mirror_that_lacks_something_keeps_its_earlier_mark(tmp_path):
    state, dest, mirror, f = mirror_rig(tmp_path)
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0
    (mirror / "COMPLETE_TO").write_text(DAWN)
    plan(tmp_path, "0\n", "0\n", "0\n", "11\n")  # the destination copy, the content check of two roots, then the mirror's first rsync fails
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0
    assert "mirror-failed" in {s["step"] for s in steps(state)}
    assert _mark(mirror) == DAWN < _mark(dest)


def test_a_state_dir_restored_from_a_copy_does_not_hand_its_old_mark_on(tmp_path):
    state, dest, mirror, f = mirror_rig(tmp_path)
    (state / "COMPLETE_TO").write_text(DAWN)
    plan(tmp_path, "1\nrsync(9): error: something odd\n", "0\n")
    assert run(tmp_path, BACKUP, table_file=f).returncode == 1 and not (dest / "COMPLETE_TO").exists()  # a new drive, half filled
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0
    assert _mark(dest) == _mark(mirror) > DAWN and "COMPLETE_TO" not in (dest / "MANIFEST.sha256").read_text()
