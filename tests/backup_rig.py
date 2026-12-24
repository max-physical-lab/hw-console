"""Fixtures of hwc/ops/sh backup.sh and retain.sh (#492) on a toy table: a fake rsync (the real one copies; its plan file for this call gives
the exit code and the error lines), a state tree, the table writer, and the manifest helpers the retention tests share."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from pathlib import Path

from hwc import ops

SH = ops.SH
BACKUP = SH / "backup.sh"
RETAIN = SH / "retain.sh"
REAL_RSYNC = shutil.which("rsync") or "/usr/bin/rsync"
DAY = 86400
MB = 1048576
UUID = "F96BDF82-0000-0000-0000-000000000001"

FAKE = """#!/bin/sh
d=$FAKE_DIR
n=$(cat "$d/count" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$d/count"
PATH=$FAKE_SAFE_PATH "$FAKE_REAL" "$@" 2>/dev/null  # (stdout passes on: backup.sh reads --out-format; openrsync runs `rsync --server` through PATH: the shim's own dir is not in it)
if [ -s "$d/damage" ]; then : > "$d/damage.left"  # test hook: the paths listed in damage get a zero-filled tail (same size, same mtime) once they exist
  while IFS= read -r p; do
    if [ -f "$p" ]; then sz=$(wc -c < "$p"); touch -r "$p" "$p.ref"; head -c "$sz" /dev/zero > "$p"; touch -r "$p.ref" "$p"; rm -f "$p.ref"; else echo "$p" >> "$d/damage.left"; fi
  done < "$d/damage"; mv "$d/damage.left" "$d/damage"
fi
f="$d/$n"; [ -e "$f" ] || f="$d/last"
head -n 1 "$f" > "$d/rc"; tail -n +2 "$f" >&2
exit "$(cat "$d/rc")"
"""


def table(
    tmp: Path,
    state: Path,
    dest: Path,
    retain: list | None = None,
    alert: str | None = None,
    **backup,
) -> Path:
    b: dict = {"dest": str(dest), **backup}
    if retain is not None:
        b["retain"] = retain
    if alert is not None:
        b["alert_cmd"] = alert
    f = tmp / "deploy" / "ops.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    doc = {
        "schema": "hwc.ops/1", "project": "arm-lab", "slug": "arm", "env_prefix": "ARM", "launchd_prefix": "com.example",
        "hosts": {"main": {"ip": "127.0.0.1", "ssh": "me@127.0.0.1", "role": "primary"}},
        "services": {"sim": {"host": "main", "port": 8730, "bind": "loopback", "label": "com.example.sim"}},
        "jobs": {"backup": "daily"}, "state_dir": str(state), "backup": b,
    }  # fmt: skip
    f.write_text(json.dumps(doc))
    return f


def rig(tmp: Path) -> Path:
    """The fake rsync's directory: bin/rsync on PATH, plans beside it (plan/ is where each call's file is read from)."""
    bindir = tmp / "bin"
    bindir.mkdir()
    (bindir / "rsync").write_text(FAKE)
    (bindir / "rsync").chmod(0o755)
    (tmp / "plan").mkdir()
    return tmp


def plan(tmp: Path, *calls: str) -> None:
    """The calls' plans in order; the last one repeats. Resets the call count."""
    d = tmp / "plan"
    for old in d.iterdir():
        old.unlink()
    for i, c in enumerate(calls, 1):
        (d / str(i)).write_text(c)
    (d / "last").write_text(calls[-1])


def run(
    tmp: Path,
    script: Path,
    args: tuple = (),
    env: dict | None = None,
    table_file: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    base = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}
    extra = {"HWC_OPS_SH": str(SH), "PATH": f"{tmp / 'bin'}:{os.environ['PATH']}", "FAKE_DIR": str(tmp / "plan"), "FAKE_REAL": REAL_RSYNC, "FAKE_SAFE_PATH": os.environ["PATH"],
             "HWC_OPS_FILE": str(table_file or tmp / "deploy" / "ops.json"), "HWC_BACKUP_RETRY_S": "0"}  # fmt: skip
    return subprocess.run(
        ["sh", str(script), *args],
        capture_output=True,
        text=True,
        cwd=tmp,
        env=base | extra | (env or {}),
        timeout=120,
    )


def state_tree(tmp: Path) -> tuple[Path, Path]:
    state, dest = tmp / "state", tmp / "drive" / "arm-state"
    (state / "records").mkdir(parents=True)
    (state / "records" / "a.raw.1").write_text("alpha\n")
    (state / "records" / "b.raw.2").write_text("beta\n")
    (state / "run").mkdir()
    (state / "run" / "owner.pid").write_text("1\n")  # run/ is never mirrored
    (tmp / "drive").mkdir()
    return state, dest


def steps(state: Path) -> list[dict]:
    f = state / "backup.log"
    return [json.loads(ln) for ln in f.read_text().splitlines()] if f.exists() else []


def mirror_and_tamper(tmp: Path, state: Path, dest: Path, retain: list) -> Path:
    """A mirror with no retention rule, then the drive's copy of b changed: b is no longer proven, a and c still are. Returns the table with `retain`."""
    table(tmp, state, dest)
    plan(tmp, "0\n")
    assert run(tmp, BACKUP).returncode == 0
    (dest / "board").mkdir(exist_ok=True)
    (dest / "board" / "b.json").write_text("tampered\n")
    return table(tmp, state, dest, retain=retain)


def board(state: Path) -> None:
    """board/a.json and b.json are 30 days old, c.json is fresh."""
    (state / "board").mkdir()
    for name in ("a.json", "b.json", "c.json"):
        (state / "board" / name).write_text(name + "\n")
    for name in ("a.json", "b.json"):
        os.utime(
            state / "board" / name, (time.time() - 30 * DAY, time.time() - 30 * DAY)
        )


def mirror_rig(tmp_path: Path, sentinel_uuid: str = UUID, live_uuid: str = UUID) -> tuple[Path, Path, Path, Path]:
    """A state dir, its destination and a cold mirror on another drive: (state, dest, mirror, table)."""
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
