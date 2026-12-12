"""hwc.serve.deployinfo: GET /api/deploy says what this server is; the one energized predicate; the facts are read once, off the loop."""

import asyncio
import os
import subprocess
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from hwc.serve import deployinfo


def _get(handler, path="/api/deploy"):
    async def go():
        app = web.Application()
        app.router.add_get(path, handler)
        async with TestClient(TestServer(app)) as c:
            r = await c.get(path)
            return r.status, await r.json()

    return asyncio.run(go())


@pytest.mark.parametrize(
    ("text", "sha", "dirty"),
    [
        ("archive/round1/main-742-g3ba6e4174bd5", "3ba6e4174bd5", False),
        ("archive/round1/main-742-g3ba6e4174bd5-dirty", "3ba6e4174bd5", True),
        ("3ba6e4174bd5", "3ba6e4174bd5", False),
        ("3ba6e4174bd5-dirty", "3ba6e4174bd5", True),
        (None, None, False),
        ("v1", None, False),
    ],
)
def test_sha_and_dirty_are_parsed_from_describe(text, sha, dirty):
    assert deployinfo.parse_describe(text) == (sha, dirty)


@pytest.mark.parametrize(
    ("state", "drives", "expected"),
    [
        ("off", ["off"] * 6, False),
        ("fault", ["off"] * 6, False),  # a fault with every drive off holds no power
        ("fault", ["off", "tripped", "off"], True),  # a tripped drive counts as running
        ("on", ["off"] * 6, True),  # the state wins over the drives
        ("stopped", ["off"] * 6, True),
        ("off", ["off", "on"], True),  # a drive on wins over the state
        ("clearing", [], True),
        ("booting", ["off"], True),  # not known to be off: energized
        (None, [], True),
    ],
)
def test_the_one_energized_predicate(state, drives, expected):
    assert deployinfo.energized(state, drives) is expected


def test_the_handler_says_what_this_server_is(monkeypatch, tmp_path):
    monkeypatch.setenv("HWC_SERVICE", "sim")
    status, d = _get(deployinfo.handler(tmp_path, lambda: tmp_path / "state", git=lambda: "v1-3-g3ba6e4174bd5-dirty"))
    assert status == 200
    assert d["schema"] == "hwc.deploy/1" and d["service"] == "sim" and d["pid"] == os.getpid()
    assert (d["sha"], d["dirty"], d["git"]) == ("3ba6e4174bd5", True, "v1-3-g3ba6e4174bd5-dirty")
    assert d["cwd"] == str(tmp_path) and d["state_dir"] == str(tmp_path / "state") and d["uptime_s"] >= 0
    assert "power" not in d and "energized" not in d  # no live machine reported


def test_a_hand_started_server_is_dev_and_the_names_are_the_consumers(monkeypatch, tmp_path):
    monkeypatch.delenv("ARM_SERVICE", raising=False)
    h = deployinfo.handler(tmp_path, lambda: tmp_path, schema="arm.deploy/1", service_env="ARM_SERVICE", git=lambda: None)
    _, d = _get(h)
    assert d["schema"] == "arm.deploy/1" and d["service"] == "dev" and d["sha"] is None and d["dirty"] is False


def test_the_consumers_facts_are_merged_and_read_once(tmp_path):
    calls = []

    def extra():
        calls.append(1)
        return {"machine": {"kind": "emu"}, "calibration": None}

    async def go():
        app = web.Application()
        app.router.add_get("/api/deploy", deployinfo.handler(tmp_path, lambda: tmp_path, git=lambda: None, extra_facts=extra))
        async with TestClient(TestServer(app)) as c:
            return [await (await c.get("/api/deploy")).json() for _ in range(2)]

    a, b = asyncio.run(go())
    assert a["machine"] == {"kind": "emu"} and a["calibration"] is None and a["started"] == b["started"] and len(calls) == 1


def test_power_and_energized_are_served_together_from_the_live_status(tmp_path):
    live: list[dict[str, object] | None] = [None]
    h = deployinfo.handler(tmp_path, lambda: tmp_path, git=lambda: None, live_status=lambda: live[0])
    assert "power" not in _get(h)[1]  # no session yet: the power is not known, so not said
    live[0] = {"state": "off", "drives": ["off", "off"]}
    d = _get(h)[1]
    assert d["power"] == {"state": "off", "drives": ["off", "off"]} and d["energized"] is False
    live[0] = {"state": "off", "drives": ["off", "on"]}
    assert _get(h)[1]["energized"] is True


def test_the_claim_is_served_only_while_the_consumer_reports_one(tmp_path):
    claim: list[dict[str, object] | None] = [None]
    h = deployinfo.handler(tmp_path, lambda: tmp_path, git=lambda: None, claim_status=lambda: claim[0])
    assert "claim" not in _get(h)[1]
    claim[0] = {"who": "bench", "idle_s": 3.0, "ttl_s": 120.0}
    assert _get(h)[1]["claim"] == {"who": "bench", "idle_s": 3.0, "ttl_s": 120.0}


def test_git_describe_reads_the_checkout_at_root(tmp_path):
    assert deployinfo.git_describe(tmp_path / "missing") is None
    repo = tmp_path / "r"
    repo.mkdir()
    env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    for cmd in (["init", "-q"], ["commit", "-q", "--allow-empty", "-m", "x"]):
        subprocess.run(["git", "-C", str(repo), *cmd], check=True, env=env)
    sha, dirty = deployinfo.parse_describe(deployinfo.git_describe(Path(repo)))
    assert sha is not None and len(sha) == 12 and dirty is False
    (repo / "f").write_text("x")
    subprocess.run(["git", "-C", str(repo), "add", "f"], check=True)
    assert deployinfo.parse_describe(deployinfo.git_describe(repo)) == (sha, True)


def test_the_describe_parse_has_one_owner():
    """A consumer's own /status (a camera daemon that never serves /api/deploy) imports the parse without aiohttp: hwc.ops.describe owns it,
    deployinfo only re-exports it, so a deploy that compares the two servers' shas compares one spelling."""
    from hwc.ops import describe

    assert deployinfo.parse_describe is describe.parse_describe and deployinfo.git_describe is describe.git_describe
    assert describe.parse_describe("v1-3-g0123456789ab-dirty") == ("0123456789ab", True)
    assert describe.parse_describe("0123456789ab") == ("0123456789ab", False)
    assert describe.parse_describe("v1.0") == (None, False)


def test_a_consumer_names_its_own_state_words(monkeypatch, tmp_path):
    """hw-console#8: another project's session says "standing"/"torque_on", not Stewart's words: they come from its ops table's `power`
    (power_words), and a state it never listed is still energized (the safe direction)."""
    ops = {"power": {"driving": ["torque_on", "holding"], "safe": ["idle", "limp"]}}
    driving, safe = deployinfo.power_words(ops)
    assert (driving, safe) == (("torque_on", "holding"), ("idle", "limp"))
    assert deployinfo.power_words({}) == (deployinfo.DRIVING, deployinfo.SAFE)
    assert deployinfo.energized("idle", ["idle", "limp"], driving, safe) is False
    assert deployinfo.energized("limp", ["holding"], driving, safe) is True
    assert deployinfo.energized("standing", [], driving, safe) is True  # unknown word: energized
    assert deployinfo.energized("off", [], driving, safe) is True  # the defaults' words mean nothing to this project
