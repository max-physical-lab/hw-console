"""hwc.ops.jsonlog: every line is one JSON object with ts, level and event; configure() twice leaves one handler."""

import io
import json
import logging
from datetime import datetime

import pytest

from hwc.ops import jsonlog


@pytest.fixture
def stream():
    buf = io.StringIO()
    jsonlog.configure(stream=buf, level=logging.DEBUG)
    yield buf
    root = logging.getLogger()
    for h in list(root.handlers):
        if h.name == jsonlog.HANDLER:
            root.removeHandler(h)


def _lines(buf: io.StringIO) -> list[dict]:
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def test_every_line_is_json_with_ts_level_and_event(stream):
    jsonlog.event(logging.getLogger("pkg.test"), logging.WARNING, "thing_failed", "a thing failed", why="x", n=3)
    logging.getLogger("pkg.test.plain").error("plain stdlib call, no event name")
    rows = _lines(stream)
    assert [r["event"] for r in rows] == ["thing_failed", "pkg.test.plain"]
    for r in rows:
        assert set(r) >= {"ts", "level", "event", "logger", "msg"}, r
        datetime.fromisoformat(r["ts"])  # ISO 8601 with an offset
    assert rows[0]["level"] == "WARNING" and rows[0]["fields"] == {"why": "x", "n": 3}
    assert "fields" not in rows[1]  # no structured detail: the key is absent, not empty


def test_configure_twice_leaves_one_handler(stream):
    jsonlog.configure(stream=stream)
    assert len([h for h in logging.getLogger().handlers if h.name == jsonlog.HANDLER]) == 1
    logging.getLogger("pkg.test").warning("once")
    assert len(_lines(stream)) == 1


def test_a_field_that_is_not_json_is_written_as_text(stream):
    jsonlog.event(logging.getLogger("pkg.test"), logging.INFO, "odd", "odd field", value=object())
    assert "object" in _lines(stream)[0]["fields"]["value"]


def test_an_exception_is_carried_as_text(stream):
    try:
        raise RuntimeError("boom")
    except RuntimeError:
        logging.getLogger("pkg.test").exception("failed")
    assert "RuntimeError: boom" in _lines(stream)[0]["exc"]
