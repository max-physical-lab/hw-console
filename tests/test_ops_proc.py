"""hwc.ops.proc: a job's process group is killed whole, and a group that is gone is not alive."""

import subprocess
import sys

from hwc.ops import proc


def _job() -> subprocess.Popen[bytes]:
    """A job as the runners start one: its own session, a child of its own (the group has two processes)."""
    code = "import subprocess, sys, time; subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)']); time.sleep(60)"
    return subprocess.Popen([sys.executable, "-c", code], start_new_session=True)


def test_kill_group_ends_the_leader_and_its_children():
    p = _job()
    assert proc.group_alive(p.pid)
    proc.kill_group(p.pid, p, grace=5)
    assert not proc.group_alive(p.pid) and p.returncode is not None


def test_a_gone_group_is_not_alive_and_killing_it_is_quiet():
    p = subprocess.Popen([sys.executable, "-c", "pass"], start_new_session=True)
    p.wait()
    assert not proc.group_alive(p.pid)
    proc.kill_group(p.pid)  # nothing to kill: no error


def test_leader_start_names_a_process_and_is_empty_when_gone():
    p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    try:
        assert proc.leader_start(p.pid) != ""
    finally:
        p.kill()
        p.wait()
    assert proc.leader_start(p.pid) == ""
