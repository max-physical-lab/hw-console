"""hwc/ops/sh/service-host.sh's liveness probe against the service's address: a service that stops answering while the machine has its address is
stopped (status 70, a crash), one whose address is gone (an expired tailnet login) runs on. The shims on PATH: uv is the service, curl its probe,
ifconfig the machine's addresses."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import time
from pathlib import Path

import pytest

from hwc import ops

IP = "100.64.0.9"
TABLE = {
    "schema": "hwc.ops/1",
    "project": "arm-lab",
    "slug": "arm",
    "env_prefix": "ARM",
    "hosts": {"main": {"ip": IP, "ssh": f"me@{IP}", "role": "primary"}},
    "services": {
        "sim": {
            "host": "main",
            "port": 8730,
            "bind": "tailnet",
            "label": "com.example.sim",
            "probe": "/up",
        }
    },
    "launchd_prefix": "com.example",
}


def service(tmp: Path, sample: str = "") -> subprocess.Popen[str]:
    """The wrapper on a toy project. `<tmp>/ip` there: the machine has the address. `<tmp>/up` there: the service answers."""
    for d in ("deploy/hooks", "state/env", "bin"):
        (tmp / d).mkdir(parents=True, exist_ok=True)
    (tmp / "deploy/ops.json").write_text(json.dumps(TABLE))
    (tmp / "deploy/hooks/launch.sh").write_text("module=toy\nset --\n")
    (tmp / "state/env/sim.env").write_text(
        "ARM_WAIT_S=1\nARM_PROBE_S=1\nARM_PROBE_FAILS=2\nARM_STOP_GRACE_S=1\n"
    )
    bodies = {
        "uv": "trap 'exit 143' TERM; sleep 60 & wait",
        "ifconfig": f"[ ! -e {tmp}/ip ] || echo 'inet {IP} netmask 0xffffffff'",
        "curl": f"[ -e {tmp}/ip ] && [ -e {tmp}/up ]",
        "gh": "exit 1",
        # sample(1): $4 is the file of `sample <pid> 1 -file <file>`
        "sample": sample or 'echo "stacks of $1" > "$4"',
    }
    for name, body in bodies.items():
        f = tmp / "bin" / name
        f.write_text(f"#!/bin/sh\n{body}\n")
        f.chmod(0o755)
    (tmp / "ip").touch()
    (tmp / "up").touch()
    env = {k: v for k, v in os.environ.items() if not k.startswith(("HWC_", "ARM_"))}
    env |= {
        "PATH": f"{tmp}/bin:{env['PATH']}",
        "HWC_OPS_FILE": str(tmp / "deploy/ops.json"),
        "ARM_STATE_DIR": str(tmp / "state"),
        "CRASH_REPO": "none/none",
    }
    # (a file, not a pipe: a `sleep` the shim leaves behind would hold a pipe open)
    with (tmp / "err").open("w") as err:
        return subprocess.Popen(
            ["sh", str(ops.SH / "service-host.sh"), "sim"],
            cwd=tmp,
            env=env,
            stdout=err,
            stderr=err,
            text=True,
        )


def wait_for(tmp: Path, p: subprocess.Popen[str], text: str) -> None:
    end = time.monotonic() + 30
    while text not in (tmp / "err").read_text():
        assert p.poll() is None and time.monotonic() < end, (
            p.returncode,
            (tmp / "err").read_text(),
        )
        time.sleep(0.05)


def test_a_service_runs_on_while_its_address_is_gone_and_is_judged_again_once_it_is_back(
    tmp_path,
):
    p = service(tmp_path)
    try:
        time.sleep(4)  # (it has answered: the probe is armed)
        (tmp_path / "ip").unlink()
        wait_for(tmp_path, p, f"{IP} is gone from this machine")
        time.sleep(5)  # (more than PROBE_FAILS misses)
        assert p.poll() is None, (tmp_path / "err").read_text()
        (tmp_path / "up").unlink()
        (
            tmp_path / "ip"
        ).touch()  # the address is back and the service does not answer: that is a wedge
        assert p.wait(timeout=20) == 70
        assert "has not answered /up for 2 s" in (tmp_path / "err").read_text()
    finally:
        if p.poll() is None:
            p.send_signal(signal.SIGTERM)
            p.wait(timeout=20)


@pytest.mark.parametrize("sample", ["", "exec sleep 60", "exit 1"], ids=["taken", "hangs", "fails"])
def test_a_silent_service_is_pictured_and_stopped_whatever_the_picture_does(tmp_path, sample):
    logs = tmp_path / "state/logs"
    logs.mkdir(parents=True)
    for i in range(6):
        (logs / f"sim-silent-old{i}.txt").write_text("old\n")
        os.utime(logs / f"sim-silent-old{i}.txt", (1000 + i, 1000 + i))
    p = service(tmp_path, sample)
    try:
        time.sleep(4)  # (it has answered: the probe is armed)
        (tmp_path / "up").unlink()
        assert p.wait(timeout=30) == 70
    finally:
        if p.poll() is None:
            p.send_signal(signal.SIGTERM)
            p.wait(timeout=20)
    run = (tmp_path / "state/crashes/sim.run").read_text()
    assert "probe_missed=2" in run
    report = next((tmp_path / "state/crashes").glob("report-*.md")).read_text()
    assert "did not answer its probe for # s: stopped by the wrapper" in report
    assert "Last ERROR line of this run:\n```\n(none)\n" in report
    if not sample:
        shot = Path(run.split("picture=")[1].split()[0])
        assert shot.read_text().startswith("stacks of ") and shot.name in report
        assert len(list(logs.glob("sim-silent-*.txt"))) == 5
