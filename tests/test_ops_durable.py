"""hwc.ops.durable: replace_file leaves the old file or the new one, never half, and no temporary file; fullsync flushes the directory."""

import errno
import os
from pathlib import Path

import pytest

from hwc.ops import durable


def test_round_trip_replaces_the_whole_file(tmp_path):
    p = tmp_path / "state.json"
    p.write_bytes(b"old, longer than the new")
    durable.replace_file(p, b"new")
    assert p.read_bytes() == b"new"
    assert os.listdir(tmp_path) == ["state.json"]


def test_a_failed_replace_keeps_the_old_file_and_removes_the_temporary(tmp_path, monkeypatch):
    p = tmp_path / "state.json"
    p.write_bytes(b"old")

    def boom(*_):
        raise OSError("power cut")

    monkeypatch.setattr(durable.os, "replace", boom)
    with pytest.raises(OSError):
        durable.replace_file(p, b"new")
    monkeypatch.undo()
    assert p.read_bytes() == b"old" and os.listdir(tmp_path) == ["state.json"]


def test_fullsync_flushes_the_directory_after_the_rename(tmp_path, monkeypatch):
    p = tmp_path / "state.json"
    flushed = []
    monkeypatch.setattr(durable, "fsync_dir", lambda d: flushed.append(d))
    durable.replace_file(p, b"x")
    assert flushed == [tmp_path]
    durable.replace_file(p, b"y", fullsync=False)
    assert flushed == [tmp_path]


def test_exclusive_never_replaces_an_existing_target(tmp_path):
    p = tmp_path / "rec.json"
    p.write_bytes(b"first")
    with pytest.raises(FileExistsError):
        durable.replace_file(p, b"second", exclusive=True)
    assert p.read_bytes() == b"first" and os.listdir(tmp_path) == ["rec.json"]
    durable.replace_file(tmp_path / "new.json", b"x", exclusive=True)
    assert (tmp_path / "new.json").read_bytes() == b"x" and sorted(os.listdir(tmp_path)) == ["new.json", "rec.json"]


def test_an_existing_target_keeps_its_mode_and_a_new_file_is_0644(tmp_path):
    p = tmp_path / "m.json"
    p.write_bytes(b"a")
    os.chmod(p, 0o600)
    durable.replace_file(p, b"b")
    assert p.stat().st_mode & 0o777 == 0o600
    q = tmp_path / "n.json"
    durable.replace_file(q, b"c")
    assert q.stat().st_mode & 0o777 == 0o644


def test_abort_leaves_no_temporary_and_no_target(tmp_path):
    p = tmp_path / "x.bin"
    w = durable.AtomicWriter(p)
    w.f.write(b"partial")
    w.abort()
    assert os.listdir(tmp_path) == []


def test_a_refused_full_sync_falls_back_to_fsync(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(durable.fcntl, "fcntl", lambda fd, cmd: (_ for _ in ()).throw(OSError(errno.ENOTTY, "exFAT")))
    monkeypatch.setattr(durable.os, "fsync", lambda fd: calls.append(fd))
    durable.fsync_dir(tmp_path)
    assert len(calls) == 1


def test_any_other_full_sync_failure_raises_and_is_not_papered_over(tmp_path, monkeypatch):
    # The F_FULLFSYNC branch, on every platform: Linux has no such constant, so the test supplies one (the value is never sent to a real fcntl).
    monkeypatch.setattr(durable.fcntl, "F_FULLFSYNC", 51, raising=False)
    calls = []
    monkeypatch.setattr(durable.fcntl, "fcntl", lambda fd, cmd: (_ for _ in ()).throw(OSError(errno.EIO, "disk gone")))
    monkeypatch.setattr(durable.os, "fsync", lambda fd: calls.append(fd))
    with pytest.raises(OSError):
        durable.fsync_dir(tmp_path)
    assert calls == []


def test_a_failed_fsync_raises_where_fullfsync_does_not_exist(tmp_path, monkeypatch):
    """The plain-fsync branch (Linux, or a filesystem that refuses F_FULLFSYNC with ENOTSUP): an fsync failure surfaces, it is not swallowed."""
    monkeypatch.delattr(durable.fcntl, "F_FULLFSYNC", raising=False)
    monkeypatch.setattr(durable.os, "fsync", lambda fd: (_ for _ in ()).throw(OSError(errno.EIO, "disk gone")))
    with pytest.raises(OSError, match="disk gone"):
        durable.fsync_dir(tmp_path)


def test_a_failed_start_leaves_neither_the_descriptor_nor_the_temporary(tmp_path, monkeypatch):
    def no_chmod(*_):
        raise OSError("chmod refused")

    monkeypatch.setattr(durable.os, "chmod", no_chmod)
    with pytest.raises(OSError, match="chmod refused"):
        durable.AtomicWriter(tmp_path / "x.bin")
    assert os.listdir(tmp_path) == []


def test_move_all_moves_in_order_and_a_failure_puts_back_what_moved_and_removes_the_folder(tmp_path, monkeypatch):
    for n in ("a", "b", "c"):
        (tmp_path / n).write_text(n)
    files = [tmp_path / n for n in ("a", "b", "c")]
    real, calls = os.replace, []

    def flaky(src, dst):
        calls.append(Path(src).name)
        if len(calls) == 3:
            raise OSError("another volume")
        real(src, dst)

    monkeypatch.setattr(os, "replace", flaky)
    with pytest.raises(OSError, match="another volume"):
        durable.move_all(files, tmp_path / "dest")
    monkeypatch.undo()
    assert calls == ["a", "b", "c", "a", "b"] and not (tmp_path / "dest").exists() and [f.read_text() for f in files] == ["a", "b", "c"]
    durable.move_all(files, tmp_path / "t" / "dest")
    assert sorted(p.name for p in (tmp_path / "t" / "dest").iterdir()) == ["a", "b", "c"] and not any(f.exists() for f in files)
    with pytest.raises(FileExistsError):
        durable.move_all([], tmp_path / "t" / "dest")  # a folder that is there is never moved into


def test_free_name_is_the_base_or_the_first_numbered_one_not_there(tmp_path):
    base = tmp_path / "x"
    assert durable.free_name(base) == base
    base.mkdir()
    (tmp_path / "x-2").mkdir()
    assert durable.free_name(base) == tmp_path / "x-3"
