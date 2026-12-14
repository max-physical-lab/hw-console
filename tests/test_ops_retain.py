"""hwc/ops/sh retain.sh (#492) on a toy table: the dry run names what each rule would remove and why the rest stays, and removes nothing; the apply
removes only what the drive proves; keep_newest and cap rules; an entry changed within 24 h is never removed; a missing drive is exit 3; the
rules of backup.retain are checked one rule each. Fixtures: tests/backup_rig.py."""

from __future__ import annotations

import hashlib
import json
import os
import time

from hwc.ops import config
from tests.backup_rig import (
    BACKUP,
    DAY,
    RETAIN,
    board,
    mirror_and_tamper,
    plan,
    rig,
    run,
    state_tree,
    steps,
    table,
)


def test_retention_dry_run_names_what_the_drive_proves_and_removes_nothing(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    board(state)
    f = mirror_and_tamper(
        tmp_path, state, dest, [{"glob": "board/*", "older_than_days": 14}]
    )
    r = run(tmp_path, RETAIN, ("--dry-run", str(state), str(dest)), table_file=f)
    assert r.returncode == 0, r.stderr
    assert (
        "REMOVE rule1  board/a.json" in r.stdout
        and "not proven on the drive" in r.stdout
        and "e.g. board/b.json" in r.stdout
    )
    assert "not older than 14 days" in r.stdout and "nothing removed" in r.stdout
    assert all((state / "board" / n).exists() for n in ("a.json", "b.json", "c.json"))


def test_retention_apply_removes_only_the_proven_and_logs_it(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    board(state)
    f = mirror_and_tamper(
        tmp_path, state, dest, [{"glob": "board/*", "older_than_days": 14}]
    )
    r = run(
        tmp_path, RETAIN, (str(state), str(dest)), table_file=f
    )  # no flag: a dry run as well
    assert r.returncode == 0 and (state / "board" / "a.json").exists()
    r = run(tmp_path, RETAIN, ("--apply", str(state), str(dest)), table_file=f)
    assert r.returncode == 0, r.stderr
    assert not (state / "board" / "a.json").exists()  # proven and old: removed
    assert (state / "board" / "b.json").exists() and (
        state / "board" / "c.json"
    ).exists()  # not proven, fresh: kept
    assert (dest / "board" / "a.json").exists()  # the drive keeps every copy
    assert [s for s in steps(state) if s["step"] == "retain"][-1]["msg"].startswith(
        "removed 1 entr"
    )


def test_a_bad_drive_copy_is_copied_again_and_kept_beside_it(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    board(state)
    f = mirror_and_tamper(
        tmp_path, state, dest, [{"glob": "board/*", "older_than_days": 14}]
    )
    run(tmp_path, RETAIN, ("--dry-run", str(state), str(dest)), table_file=f)
    assert (
        dest / "board" / "b.json"
    ).read_text() == "tampered\n"  # a dry run writes nothing
    r = run(tmp_path, RETAIN, ("--apply", str(state), str(dest)), table_file=f)
    assert r.returncode == 0, r.stderr
    assert (state / "board" / "b.json").exists()  # not removed by the run that mends it
    assert (dest / "board" / "b.json").read_text() == "b.json\n"
    (bad,) = (dest / "board").glob("b.json.corrupt-*")
    assert bad.read_text() == "tampered\n"
    assert [s for s in steps(state) if s["step"] == "repair"]
    assert (state / "run" / "mirror-recheck.list").read_text().split() == ["board/b.json"]  # the cold mirror reads it by content too
    run(tmp_path, RETAIN, ("--apply", str(state), str(dest)), table_file=f)
    assert not (state / "board" / "b.json").exists()


def test_keep_newest_and_the_24_hour_guard(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    (state / "runs").mkdir()
    for name in ("r1", "r2", "r3"):
        (state / "runs" / name).write_text(name + "\n")
    os.utime(state / "runs" / "r1", (time.time() - 30 * DAY, time.time() - 30 * DAY))
    os.utime(
        state / "runs" / "r2", (time.time() - 20 * DAY, time.time() - 20 * DAY)
    )  # r3 stays fresh
    table(tmp_path, state, dest)
    plan(tmp_path, "0\n")
    assert (
        run(tmp_path, BACKUP).returncode == 0
    )  # the mirror of the three (no retention rule yet)
    f = table(tmp_path, state, dest, retain=[{"glob": "runs/*", "keep_newest": 1}])
    r = run(tmp_path, RETAIN, ("--dry-run", str(state), str(dest)), table_file=f)
    assert (
        "REMOVE rule1  runs/r1" in r.stdout
        and "REMOVE rule1  runs/r2" in r.stdout
        and "e.g. runs/r3" in r.stdout
    )
    f = table(tmp_path, state, dest, retain=[{"glob": "runs/*", "keep_newest": 0}])
    r = run(tmp_path, RETAIN, ("--dry-run", str(state), str(dest)), table_file=f)
    assert (
        "REMOVE rule1  runs/r1" in r.stdout
        and "changed within 24 h" in r.stdout
        and "e.g. runs/r3" in r.stdout
    )  # r3: never removed


def test_the_cap_removes_the_oldest_until_the_total_is_within_it(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    (state / "raw").mkdir()
    for name, age in (("x1", 30), ("x2", 20)):
        (state / "raw" / name).write_bytes(
            b"0" * 614400
        )  # 600 KiB each: 1.17 MiB, over a 1 MiB cap
        os.utime(
            state / "raw" / name, (time.time() - age * DAY, time.time() - age * DAY)
        )
    table(tmp_path, state, dest)
    plan(tmp_path, "0\n")
    assert run(tmp_path, BACKUP).returncode == 0
    f = table(tmp_path, state, dest, retain=[{"glob": "raw/*", "cap_mb": 1}])
    r = run(tmp_path, RETAIN, ("--dry-run", str(state), str(dest)), table_file=f)
    assert "REMOVE rule1  raw/x1" in r.stdout and "within the 1 MiB cap" in r.stdout
    r = run(tmp_path, RETAIN, ("--apply", str(state), str(dest)), table_file=f)
    assert r.returncode == 0, r.stderr
    assert not (state / "raw" / "x1").exists() and (state / "raw" / "x2").exists()


def test_retention_with_no_drive_directory_is_exit_3_and_removes_nothing(tmp_path):
    rig(tmp_path)
    state, _ = state_tree(tmp_path)
    (state / "board").mkdir()
    (state / "board" / "a.json").write_text("a\n")
    os.utime(
        state / "board" / "a.json", (time.time() - 30 * DAY, time.time() - 30 * DAY)
    )
    (state / "MANIFEST.sha256").write_text("")
    f = table(
        tmp_path,
        state,
        tmp_path / "gone",
        retain=[{"glob": "board/*", "older_than_days": 14}],
    )
    r = run(
        tmp_path, RETAIN, ("--apply", str(state), str(tmp_path / "gone")), table_file=f
    )
    assert r.returncode == 3 and (state / "board" / "a.json").exists()


def test_the_retention_rules_are_checked_for_one_rule_each(tmp_path):
    def probs(rules: object) -> dict[str, str]:
        doc = json.loads(table(tmp_path, tmp_path, tmp_path, retain=rules).read_text())  # type: ignore[arg-type]
        return {p.where: p.message for p in config.check_ops(doc)}

    assert probs([{"glob": "board/*", "older_than_days": 14}]) == {}
    assert (
        probs(
            [{"glob": "runs/*", "keep_newest": 50}, {"glob": "raw/*", "cap_mb": 2048}]
        )
        == {}
    )
    assert (
        "exactly one"
        in probs([{"glob": "x", "older_than_days": 1, "cap_mb": 2}])["backup.retain[0]"]
    )
    assert "exactly one" in probs([{"glob": "x"}])["backup.retain[0]"]
    assert (
        "required key is missing"
        in probs([{"older_than_days": 1}])["backup.retain[0].glob"]
    )
    assert probs("board/*")["backup.retain"]


def test_archive_globs_are_one_more_rule_and_the_ledger_keeps_the_hash(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    old = time.time() - 30 * DAY
    for n in ("a.raw.1", "b.raw.2"):
        os.utime(state / "records" / n, (old, old))
    f = table(tmp_path, state, dest, archive={"globs": ["records/*.raw.*"], "local_h": 1})
    plan(tmp_path, "0\n")
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert not (state / "records" / "a.raw.1").exists()  # proven on the drive: gone from here
    assert (dest / "records" / "a.raw.1").read_text() == "alpha\n"  # the drive keeps it
    ledger = (state / "RETAINED.sha256").read_text()  # no archive.index: the default ledger
    assert ledger == (dest / "RETAINED.sha256").read_text()  # the mirror's copy is current
    assert {ln.split("  ", 1)[1] for ln in ledger.splitlines()} == {"records/a.raw.1", "records/b.raw.2"}
    assert hashlib.sha256(b"alpha\n").hexdigest() in ledger


def test_a_ledger_that_cannot_be_written_stops_the_removal(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    old = time.time() - 30 * DAY
    os.utime(state / "records" / "a.raw.1", (old, old))
    f = table(tmp_path, state, dest, archive={"globs": ["records/a.raw.1"], "local_h": 1, "index": "ledger/RETAINED.sha256"})
    plan(tmp_path, "0\n")
    (state / "ledger").write_text("a file where the ledger's directory should be\n")
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode != 0 and (state / "records" / "a.raw.1").exists()  # no ledger line, no removal
