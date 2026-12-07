"""hwc.serve.lifecycle: the exit-status contract. The first stop signal ends the server and sets its status (128 + N); one during the close is
only logged; a fatal session exits 75 for the supervisor to restart."""

import io
import json
import logging
import signal
import subprocess
import sys

import pytest
from aiohttp import web
from aiohttp.web_runner import GracefulExit

from hwc.ops import jsonlog
from hwc.serve import lifecycle


@pytest.fixture
def lines():
    buf = io.StringIO()
    jsonlog.configure(stream=buf)
    yield lambda: [json.loads(x) for x in buf.getvalue().splitlines()]
    root = logging.getLogger()
    for h in list(root.handlers):
        if h.name == jsonlog.HANDLER:
            root.removeHandler(h)


def test_the_first_stop_signal_raises_and_a_second_is_only_logged(lines):
    got: list[signal.Signals] = []
    with pytest.raises(GracefulExit):
        lifecycle.on_signal(signal.SIGTERM, got)
    lifecycle.on_signal(signal.SIGINT, got)  # during the close: no raise
    assert got == [signal.SIGTERM, signal.SIGINT]
    first, second = (r["fields"] for r in lines() if r["event"] == "signal_received")
    assert first == {"signal": "SIGTERM", "number": 15, "first": True} and second["first"] is False and second["signal"] == "SIGINT"


def test_serve_runs_the_app_with_no_access_log_and_its_own_signal_handling(monkeypatch):
    seen: dict = {}

    def run_app(app, **kw):
        seen.update(kw)
        kw["loop"].close()

    monkeypatch.setattr("hwc.serve.app.run_app", run_app)
    lifecycle.serve_with_signals(web.Application(), "127.0.0.1", 0)
    assert seen["access_log"] is None and seen["handle_signals"] is False and seen["host"] == "127.0.0.1" and seen["port"] == 0
    assert seen["loop"] is not None  # a loop this process owns: its stop-signal handlers are installed from startup


def test_the_exit_status_is_128_plus_the_first_signal(monkeypatch):
    got = [signal.SIGHUP, signal.SIGTERM]
    monkeypatch.setattr("hwc.serve.app.run_app", lambda app, **kw: kw["loop"].close())
    with pytest.raises(SystemExit) as e:
        lifecycle.serve_with_signals(web.Application(), "127.0.0.1", 0, received=got)
    assert e.value.code == 128 + int(signal.SIGHUP)


def test_the_stop_signals_are_the_three_that_end_a_service():
    assert set(lifecycle.STOP_SIGNALS) == {signal.SIGTERM, signal.SIGINT, signal.SIGHUP}


def test_a_fatal_exit_is_75_for_the_supervisor():
    r = subprocess.run([sys.executable, "-c", "from hwc.serve.lifecycle import fatal_exit; fatal_exit(0)"])
    assert r.returncode == lifecycle.FATAL_CODE == 75


APP = """
import sys
from hwc.ops import jsonlog
from hwc.serve import lifecycle
from hwc.serve.app import Config, make_app

async def ready(app):
    print("ready", flush=True)  # the server is up and its stop-signal handlers are installed

jsonlog.configure(stream=sys.stderr)
app = make_app(Config(build=lambda emit: None))  # no page connects: no session is built
app.on_startup.append(ready)
lifecycle.serve_with_signals(app, "127.0.0.1", 0)
"""


@pytest.mark.parametrize("sig", [signal.SIGTERM, signal.SIGINT, signal.SIGHUP])
def test_a_real_aiohttp_server_exits_128_plus_the_stop_signal(sig):
    """The whole path with nothing patched: run_app on the loop serve_with_signals owns, the signal from outside, the exit status."""
    p = subprocess.Popen([sys.executable, "-c", APP], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert p.stdout is not None and p.stdout.readline().strip() == "ready"
        p.send_signal(sig)
        _, err = p.communicate(timeout=30)
    finally:
        if p.poll() is None:
            p.kill()
            p.communicate()
    assert p.returncode == lifecycle.SIGNAL_EXIT + int(sig), err
    events = [json.loads(x) for x in err.splitlines() if x.startswith("{")]
    (rec,) = [r for r in events if r["event"] == "signal_received"]
    assert rec["fields"]["signal"] == sig.name and rec["fields"]["first"] is True
