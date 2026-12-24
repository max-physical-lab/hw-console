"""hwc/ops/sh backup.sh step 1 on a toy table: MANIFEST.sha256 has the hash of every file of the state dir, whatever its mtime and its name
(hw-console#20). The files hashed by a run are those newer than the manifest and those it has no line for. Fixtures: tests/backup_rig.py."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

from tests.backup_rig import BACKUP, DAY, plan, rig, run, state_tree, steps, table

ODD = ["with  two spaces.json", " lead and trail ", "-n", "new\nline.json", "back\\slash", "back\\nslash", "tab\there", "ünï.json"]


@pytest.fixture
def ran(tmp_path):
    """A state dir with one good run behind it; `again()` runs once more and returns how many files it hashed besides backup.log (each run
    writes it, so each hashes it)."""
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    table(tmp_path, state, dest)
    plan(tmp_path, "0\n")

    def again() -> int:
        log = (state / "backup.log").exists()
        r = run(tmp_path, BACKUP)
        assert r.returncode == 0, r.stdout + r.stderr
        return int([s for s in steps(state) if s["step"] == "manifest"][-1]["msg"].split()[0]) - log

    assert again() == 2
    return state, dest, again


def old(f: Path, text: str) -> Path:
    """A file put into the state dir with its old mtime kept (cp -p, rsync -t)."""
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text)
    then = time.time() - 30 * DAY
    os.utime(f, (then, then))
    return f


def shim(tmp: Path, tool: str, body: str) -> None:
    (tmp / "bin" / tool).write_text(f"#!/bin/sh\n{body}\n")
    (tmp / "bin" / tool).chmod(0o755)


def lines(state: Path) -> dict[str, str]:
    """The manifest as path -> hash (backup.log left out), read as sha256sum reads it: a line that starts with a backslash has \\\\ and \\n in its path."""
    out = {}
    for ln in (state / "MANIFEST.sha256").read_text().splitlines():
        esc = ln.startswith("\\")
        h, path = ln[esc : 64 + esc], ln[66 + esc :]
        path = re.sub(r"\\(.)", lambda m: {"n": "\n", "\\": "\\"}[m[1]], path) if esc else path
        assert ln[64 + esc : 66 + esc] == "  " and path not in out, ln
        out[path] = h
    out.pop("backup.log", None)
    return out


def verified(state: Path) -> int:
    """How many files the manifest names: every one of the state dir (but run/ and what is not covered), each with the hash of its bytes."""
    want = {str(f.relative_to(state)): hashlib.sha256(f.read_bytes()).hexdigest() for f in state.rglob("*") if f.is_file()}
    want = {k: h for k, h in want.items() if not k.startswith("run/") and k not in ("backup.log", "MANIFEST.sha256")}
    assert lines(state) == want
    return len(want)


def test_a_file_older_than_the_manifest_and_not_in_it_is_hashed_once(ran):
    state, dest, again = ran
    old(state / "raw-keep" / "kept.raw", "kept\n")
    assert again() == 1 and lines(state)["raw-keep/kept.raw"] == hashlib.sha256(b"kept\n").hexdigest()
    assert (dest / "MANIFEST.sha256").read_bytes() == (state / "MANIFEST.sha256").read_bytes()
    assert again() == 0 and verified(state) == 3


def test_retention_lets_go_of_a_file_that_had_no_line(ran, tmp_path):
    state, dest, again = ran
    kept = old(state / "raw-keep" / "kept.raw", "kept\n")
    table(tmp_path, state, dest, retain=[{"glob": "raw-keep/*", "older_than_days": 14}])
    assert again() == 1 and not kept.exists() and (dest / "raw-keep" / "kept.raw").read_text() == "kept\n"
    assert "raw-keep/kept.raw" in (state / "RETAINED.sha256").read_text()


def test_every_name_a_file_can_have_gets_one_line_that_shasum_reads(ran):
    state, _, again = ran
    for name in ODD:
        old(state / name, name)
        old(state / "d\nir" / name, name)
    assert again() == 2 * len(ODD)
    assert again() == 0 and verified(state) == 2 + 2 * len(ODD)
    if sys.platform == "linux":  # (shasum: the sha256sum of Ubuntu 26.04, uutils, does not read the escapes GNU's writes; not tried on macOS)
        r = subprocess.run(["shasum", "-a", "256", "--check", "--strict", "MANIFEST.sha256"], cwd=state, capture_output=True, text=True)
        assert r.stdout.count(": OK") == 2 + 2 * len(ODD) and "improperly" not in r.stderr, r.stderr
    (state / "new\nline.json").write_text("changed")
    (state / "back\\slash").unlink()
    assert again() == 1 and verified(state) == 1 + 2 * len(ODD)


def test_a_file_changed_while_the_run_hashes_is_hashed_again_by_the_next(ran, tmp_path):
    """The manifest is as new as the start of its listing, not its end: what changed in between is newer than it."""
    state, _, again = ran
    late, new = state / "records" / "a.raw.1", state / "records" / "late.raw"
    for tool in ("sha256sum", "shasum"):  # the hasher, which changes a file it has just hashed (and adds another) once
        if real := shutil.which(tool):
            shim(tmp_path, tool, f'"{real}" "$@" || exit\n[ -e "{new}" ] || {{ sleep 0.05; echo grown >> "{late}"; echo new > "{new}"; sleep 0.05; }}')
    late.write_text("alpha 2\n")
    assert again() == 1 and new.exists()
    assert again() == 2 and verified(state) == 3


def test_a_file_changed_during_a_copy_that_lost_a_source_is_hashed_again_by_the_next(ran, tmp_path):
    """The lines of vanished sources leave the manifest after the copy: it does not become newer than what changed during it."""
    state, _, again = ran
    (tmp_path / "plan" / "1").write_text(f"23\nrsync(1): error: {state}/records/b.raw.2: open (2) in /: No such file or directory\n")
    (tmp_path / "plan" / "count").unlink()
    fake = tmp_path / "bin" / "rsync"
    fake.write_text(fake.read_text().replace("#!/bin/sh\n", f'#!/bin/sh\n[ -e "$FAKE_DIR/count" ] || {{ rm "{state}/records/b.raw.2"; sleep 0.05; echo grown >> "{state}/records/a.raw.1"; }}\n', 1))
    assert again() == 0 and "b.raw.2" not in (state / "MANIFEST.sha256").read_text()
    assert again() == 1 and verified(state) == 1


def test_an_interrupted_run_leaves_the_manifest_as_it_was_and_the_next_one_completes_it(ran, tmp_path):
    state, _, again = ran
    before = (state / "MANIFEST.sha256").read_bytes()
    old(state / "raw-keep" / "a", "a")
    old(state / "raw-keep" / "b", "b")
    (state / "records" / "a.raw.1").write_text("changed\n")
    for tool in ("sha256sum", "shasum"):  # the second file hashed kills the run, as a reboot would
        shim(tmp_path, tool, f'if [ -e "{tmp_path}/one" ]; then kill -9 0; fi\n: > "{tmp_path}/one"\necho {"0" * 64}')
    p = subprocess.run(["sh", str(BACKUP)], cwd=tmp_path, capture_output=True, start_new_session=True, env={
        **{k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}, "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}", "HWC_OPS_FILE": str(tmp_path / "deploy" / "ops.json")})  # fmt: skip
    assert p.returncode < 0 and (tmp_path / "one").exists()
    assert (state / "MANIFEST.sha256").read_bytes() == before
    for tool in ("sha256sum", "shasum"):
        (tmp_path / "bin" / tool).unlink()
    assert again() == 3 and verified(state) == 4


def test_a_line_of_no_file_goes_a_double_one_is_one_and_a_torn_one_is_made_anew(ran):
    state, _, again = ran
    man = state / "MANIFEST.sha256"
    st, two = man.stat(), man.read_text().splitlines()
    man.write_text(f"{two[0]}\n{two[0]}\n{two[1][20:]}\n{'0' * 64}  gone.raw\n")
    os.utime(man, (st.st_atime, st.st_mtime))
    assert again() == 1 and verified(state) == 2


def test_a_run_starts_a_process_for_what_it_hashes_not_for_what_the_manifest_has(ran, tmp_path):
    """100 000 files are 100 000 lines: a grep for each was minutes (hw-console#20)."""
    state, _, again = ran
    (state / "many").mkdir()
    for i in range(500):
        (state / "many" / str(i)).touch()
    assert again() == 500
    old(state / "raw-keep" / "a", "a")
    calls = tmp_path / "calls"
    for tool in ("grep", "sha256sum", "shasum"):
        if real := shutil.which(tool):
            shim(tmp_path, tool, f'echo {tool} >> "{calls}"\nexec "{real}" "$@"')
    assert again() == 1 and verified(state) == 503
    assert len(calls.read_text().splitlines()) < 10
