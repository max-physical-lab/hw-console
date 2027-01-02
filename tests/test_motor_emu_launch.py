"""hwc.motor.emu.launch: the ready handshake of a hub's emulated board."""

from __future__ import annotations

import sys

import pytest

from hwc.motor.clock import Clock, shared_clock
from hwc.motor.emu import launch


def _stand_in(monkeypatch, script: str) -> None:
    real = launch.subprocess.Popen
    monkeypatch.setattr(launch.subprocess, "Popen", lambda command, **kw: real([sys.executable, "-u", "-c", script], **kw))


def test_the_board_is_ready_once_it_said_its_device_and_calibration(monkeypatch, tmp_path):
    _stand_in(monkeypatch, "import sys; print('EMU_DEVICE=/dev/x'); print('EMU_CALIB={\"turns\": [1]}'); sys.stdin.read()")
    board = launch.launch(tmp_path, Clock(path=shared_clock()))
    assert (board.device, board.calib) == ("/dev/x", {"turns": [1]})
    board.proc.stdin.close()
    assert board.proc.wait(30) == 0


def test_a_board_that_dies_before_it_is_ready_says_so(monkeypatch, tmp_path):
    _stand_in(monkeypatch, "raise SystemExit(3)")
    with pytest.raises(RuntimeError, match="exit 3"):
        launch.launch(tmp_path, Clock(path=shared_clock()))
