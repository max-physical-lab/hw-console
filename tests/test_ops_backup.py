"""hwc/ops/sh backup.sh (#492) on a toy table: the mirror tolerates the two rsync errors that are not failures (a source that vanished while the
run went on; one transient EINTR, retried once) and fails on any other; two failed runs in a row call the alert hook; the log rotates before the
drive check; the retention runs after the mirror. Fixtures: tests/backup_rig.py."""

from __future__ import annotations

import json
import os

from hwc.ops import config
from tests.backup_rig import BACKUP, board, plan, rig, run, state_tree, steps, table


def test_a_vanished_source_is_left_out_of_the_manifest_and_the_run_is_ok(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    table(tmp_path, state, dest)
    plan(
        tmp_path,
        f"23\nrsync(4242): error: {state}/records/a.raw.1: open (2) in /: No such file or directory\n",
        "0\n",
    )
    r = run(tmp_path, BACKUP)
    assert r.returncode == 0, r.stderr
    assert (
        "1 file(s) vanished"
        in [s for s in steps(state) if s["step"] == "mirrored"][-1]["msg"]
    )
    man = (dest / "MANIFEST.sha256").read_text()
    assert "records/a.raw.1" not in man and "records/b.raw.2" in man


def test_one_transient_eintr_is_retried_once_and_the_retry_is_logged(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    table(tmp_path, state, dest)
    eintr = f"1\nrsync(9): error: {state}/records/b.raw.2: open: Interrupted system call\nrsync(9): error: unexpected end of file\n"
    plan(tmp_path, eintr, "0\n")
    r = run(tmp_path, BACKUP)
    assert r.returncode == 0, r.stderr
    assert [s["step"] for s in steps(state)].count("retry") == 1 and "failed" not in [
        s["step"] for s in steps(state)
    ]
    assert (dest / "records" / "b.raw.2").read_text() == "beta\n"


def test_an_eintr_that_comes_back_after_the_retry_fails_the_run(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    table(tmp_path, state, dest)
    eintr = f"1\nrsync(9): error: {state}/records/b.raw.2: open: Interrupted system call\nrsync(9): error: unexpected end of file\n"
    plan(tmp_path, eintr)
    r = run(tmp_path, BACKUP)
    assert r.returncode == 1 and steps(state)[-1]["step"] == "failed", r.stderr
    assert "EINTR" in steps(state)[-1]["msg"]


def test_any_other_error_line_fails_at_once(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    table(tmp_path, state, dest)
    plan(tmp_path, "1\nrsync(9): error: something new and odd\n")
    r = run(tmp_path, BACKUP)
    assert r.returncode == 1 and [s["step"] for s in steps(state)].count("retry") == 0
    assert steps(state)[-1]["step"] == "failed"


def test_two_failed_runs_in_a_row_call_the_alert_hook_and_a_good_run_breaks_the_streak(
    tmp_path,
):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    alerts = tmp_path / "alerts.txt"
    table(tmp_path, state, dest, alert=f'echo "$BACKUP_ALERT_TEXT" >> "{alerts}"')
    bad = "1\nrsync(9): error: something new and odd\n"
    plan(tmp_path, bad)
    run(tmp_path, BACKUP)
    assert not alerts.exists()  # one failure: no alert
    run(tmp_path, BACKUP)
    assert "two runs in a row" in alerts.read_text()  # the second in a row: the hook
    alerts.unlink()
    plan(tmp_path, "0\n")
    assert run(tmp_path, BACKUP).returncode == 0  # a done run breaks the streak
    plan(tmp_path, bad)
    run(tmp_path, BACKUP)
    assert not alerts.exists()  # failed after done: one, no alert


def test_log_rotation_runs_before_the_drive_check(tmp_path):
    rig(tmp_path)
    state, _ = state_tree(tmp_path)
    (state / "logs").mkdir()
    (state / "logs" / "camd.out.log").write_text("x" * 10)
    table(tmp_path, state, tmp_path / "unmounted" / "arm-state", log_max_mb=0)
    plan(tmp_path, "0\n")
    r = run(tmp_path, BACKUP)
    assert r.returncode == 3, r.stderr  # the drive's parent is not there
    assert (state / "logs" / "camd.out.log.1").read_text() == "x" * 10
    assert (state / "logs" / "camd.out.log").stat().st_size == 0
    assert {s["step"] for s in steps(state)} >= {"rotated", "skipped"}


def test_the_backup_applies_its_retention_after_the_mirror(tmp_path):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    board(state)
    table(tmp_path, state, dest)
    plan(tmp_path, "0\n")
    assert run(tmp_path, BACKUP).returncode == 0  # the mirror, no rule yet
    f = table(
        tmp_path, state, dest, retain=[{"glob": "board/*", "older_than_days": 14}]
    )
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert (
        not (state / "board" / "a.json").exists()
        and not (state / "board" / "b.json").exists()
    )  # proven, old: removed
    assert (state / "board" / "c.json").exists() and (
        dest / "board" / "a.json"
    ).exists()  # fresh kept; the drive keeps all
    assert (
        "retain" in {s["step"] for s in steps(state)}
        and steps(state)[-1]["step"] == "done"
    )


UUID = "F96BDF82-0000-0000-0000-000000000001"


def _volume(tmp_path, live_uuid: str | None):
    """A drive folder with its sentinel, and a `diskutil` shim that answers `Volume UUID: <live_uuid>` (None: a plain folder, no answer)."""
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    sentinel = tmp_path / "drive" / ".volume.json"
    sentinel.write_text(json.dumps({"volume_uuid": UUID}))
    shim = tmp_path / "bin" / "diskutil"
    shim.write_text(
        "#!/bin/sh\n" + (f"echo '   Volume UUID:               {live_uuid}'\n" if live_uuid else "exit 1\n")
    )
    shim.chmod(0o755)
    f = table(tmp_path, state, dest, volume={"sentinel": str(sentinel)})
    plan(tmp_path, "0\n")
    return state, dest, f, sentinel


def test_the_drive_must_be_the_volume_the_sentinel_names(tmp_path):
    state, dest, f, _ = _volume(tmp_path, UUID)
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0 and (dest / "records" / "a.raw.1").exists()


def test_a_folder_that_is_not_the_drive_is_never_written_to(tmp_path):
    for live in ("F96BDF82-0000-0000-0000-00000000FFFF", None):  # another volume; a plain folder holding a copied sentinel
        sub = tmp_path / str(live)
        sub.mkdir()
        state, dest, f, _ = _volume(sub, live)
        r = run(sub, BACKUP, table_file=f)
        assert r.returncode == 3 and not dest.exists(), (live, r.stdout, r.stderr)
        assert "skipped" in [s["step"] for s in steps(state)]


def test_a_missing_sentinel_is_a_skipped_run_and_the_table_checks_the_key(tmp_path):
    state, dest, f, sentinel = _volume(tmp_path, UUID)
    sentinel.unlink()
    assert run(tmp_path, BACKUP, table_file=f).returncode == 3 and not dest.exists()
    doc = json.loads(f.read_text())
    doc["backup"]["volume"] = {"sentinel": 3, "uuid": "x"}
    assert {p.where for p in config.check_ops(doc)} == {"backup.volume.sentinel", "backup.volume.uuid"}


def test_a_run_to_another_destination_can_name_no_drive(tmp_path):
    state, dest, f, sentinel = _volume(tmp_path, None)
    assert run(tmp_path, BACKUP, table_file=f).returncode == 3
    r = run(tmp_path, BACKUP, table_file=f, env={"HWC_BACKUP_VOLUME_SENTINEL": "-"})
    assert r.returncode == 0 and (dest / "records" / "a.raw.1").exists()


def _mirror_rig(tmp_path, sentinel_uuid=UUID, live_uuid=UUID):
    rig(tmp_path)
    state, dest = state_tree(tmp_path)
    mdrive = tmp_path / "cold"
    mdrive.mkdir()
    mirror = mdrive / "state"
    sentinel = mdrive / ".volume.json"
    sentinel.write_text(json.dumps({"volume_uuid": sentinel_uuid}))
    shim = tmp_path / "bin" / "diskutil"
    shim.write_text(f"#!/bin/sh\necho '   Volume UUID:               {live_uuid}'\n")
    shim.chmod(0o755)
    f = table(tmp_path, state, dest, mirror={"dest": str(mirror), "sentinel": str(sentinel)})
    plan(tmp_path, "0\n")
    return state, dest, mirror, f


def test_the_cold_mirror_gets_what_retention_moved_and_what_stayed_and_is_never_read_by_the_run(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path)
    (dest / "records").mkdir(parents=True, exist_ok=True)
    (dest / "records" / "moved.raw.9").write_text("moved earlier\n")  # on the destination only (retention put it there)
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert (mirror / "records" / "moved.raw.9").read_text() == "moved earlier\n" and (mirror / "records" / "a.raw.1").exists()
    assert [s["step"] for s in steps(state)][-2:] == ["mirror-done", "done"]


def test_a_cold_drive_that_is_missing_or_not_the_volume_never_changes_the_run_result(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path, live_uuid="F96BDF82-0000-0000-0000-00000000FFFF")
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0 and not mirror.exists() and (dest / "records" / "a.raw.1").exists()
    assert [s["step"] for s in steps(state)][-2:] == ["mirror-skipped", "done"]
    sub = tmp_path / "second"
    sub.mkdir()
    state, dest, mirror, f = _mirror_rig(sub)
    (mirror.parent / ".volume.json").unlink()
    assert run(sub, BACKUP, table_file=f).returncode == 0 and steps(state)[-2]["step"] == "mirror-skipped"


def test_a_mirror_rsync_error_is_logged_and_the_run_still_ends_ok_and_the_table_checks_the_key(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path)
    plan(tmp_path, "0\n", "0\n", "11\n")  # the destination copy, the state mirror, then the mirror's first rsync fails
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0 and "mirror-failed" in {s["step"] for s in steps(state)} and steps(state)[-1]["step"] == "done"
    doc = json.loads(f.read_text())
    doc["backup"]["mirror"] = {"sentinel": 1, "x": 2}
    assert {p.where for p in config.check_ops(doc)} == {"backup.mirror.dest", "backup.mirror.sentinel", "backup.mirror.x"}


def test_a_mirror_copy_damaged_at_the_same_size_and_mtime_is_found_by_content_on_the_next_run_and_replaced(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path)
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0
    damaged = mirror / "records" / "a.raw.1"
    st = damaged.stat()
    damaged.write_bytes(b"\0" * st.st_size)  # a zero-filled copy: rsync -t sees the same size and mtime
    os.utime(damaged, (st.st_atime, st.st_mtime))
    prev = len(set((state / "run" / "mirror-new.list").read_text().split()))  # the files the first run created: what the second run must say it read
    plan(tmp_path, "0\n")
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert damaged.read_text() == "alpha\n"
    assert any(s["step"] == "mirror-repaired" for s in steps(state)) and steps(state)[-1]["step"] == "done"
    (ver,) = [s for s in steps(state) if s["step"] == "mirror-verified"]
    assert ver["msg"].startswith(f"{prev} file(s) of the previous run ") and ver["msg"].endswith(" 0 could not be"), ver  # (it once printed the read-back's own count)


def test_a_file_retention_had_to_mend_is_also_read_by_content_on_the_cold_mirror(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path)
    board(state)
    mirror_table = json.loads(f.read_text())["backup"]["mirror"]
    assert run(tmp_path, BACKUP, table_file=f).returncode == 0  # no retention rule yet: b.json stays in the state dir
    f = table(tmp_path, state, dest, retain=[{"glob": "board/*", "older_than_days": 14}], mirror=mirror_table)
    for copy in (dest / "board" / "b.json", mirror / "board" / "b.json"):
        st = copy.stat()
        copy.write_text("XXXXXX\n")  # same size as "b.json\n", same mtime: rsync -t trusts both copies
        os.utime(copy, (st.st_atime, st.st_mtime))
    plan(tmp_path, "0\n")
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert (dest / "board" / "b.json").read_text() == "b.json\n"  # retention mended the drive's copy
    assert (mirror / "board" / "b.json").read_text() == "b.json\n"  # and the cold mirror's copy followed by content
    assert any(s["step"] == "mirror-repaired" for s in steps(state))


def test_a_copy_that_comes_out_zero_filled_is_read_back_uncached_and_mended_in_the_run_that_wrote_it(tmp_path):
    state, dest, mirror, f = _mirror_rig(tmp_path)
    (tmp_path / "plan" / "damage").write_text(f"{mirror}/records/a.raw.1\n")  # the fake rsync damages the mirror's copy right after writing it
    r = run(tmp_path, BACKUP, table_file=f)
    assert r.returncode == 0, r.stderr
    assert (mirror / "records" / "a.raw.1").read_text() == "alpha\n"
    (rb,) = [s for s in steps(state) if s["step"] == "mirror-readback"]
    assert " 1 differed and were copied again, 0 still differ (records/a.raw.1)" in rb["msg"], rb
    assert steps(state)[-1]["step"] == "done"
