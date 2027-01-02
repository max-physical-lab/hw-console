"""hwc.ops.deploygate: may a service be (re)started now? The owner is refused with its drives known on; a power state that is not known (no
answer, a failed launchd query, an answer without `energized`) passes only for a machine declared to hold its pose when released
(`power.release_holds_pose`), under its own code; a person overrides only with a reason."""

import json
import subprocess

import pytest

from hwc.cli import main as hwc_main
from hwc.ops import deploygate as gate
from hwc.ops.deploygate import NOT_LOADED, PID, QUERY_FAILED, verdict
from hwc.serve.deployinfo import energized

OPS = {
    "hosts": {"main": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2"}},
    "services": {
        "dev": {"host": "local", "port": 8710, "bind": "loopback"},
        "sim": {"host": "main", "port": 8730, "bind": "tailnet", "label": "com.example.sim"},
        "real": {"host": "main", "port": 8731, "bind": "tailnet", "label": "com.example.real"},
        "cam": {"host": "main", "port": 8751, "bind": "loopback", "label": "com.example.cam"},
    },
    "power": {"release_holds_pose": True},
}
FALLS = {k: v for k, v in OPS.items() if k != "power"}  # nothing declared: a machine that may fall when its motors are released
OFF6, ON6 = ["off"] * 6, ["on"] * 6
NONE = (NOT_LOADED, None)


def info(state, drives):  # the hub's answer: its power, and the one predicate it serves
    return {"power": {"state": state, "drives": drives}, "energized": energized(state, drives)}


def _cam(inf, svc, label):  # a consumer's own rule
    return (False, "camera_in_use", "stop it") if inf and inf.get("camera_in_use") else (True, "ok", "free")


def v(inf, svc, force=None, label=None):
    return verdict(inf, svc, force, label, OPS, {"cam": _cam})


@pytest.mark.parametrize(
    ("svc", "inf", "label", "ok", "code"),
    [
        ("sim", None, None, True, "ok"),
        ("sim", info("on", ON6), (PID, 12), True, "ok"),
        ("real", None, NONE, True, "no_owner"),
        ("real", None, (PID, 4242), True, "owner_unreachable"),
        ("real", None, (QUERY_FAILED, None), True, "query_failed"),
        ("real", None, None, True, "query_failed"),  # not asked: the same as a failed query
        ("real", info("off", OFF6), (PID, 4242), True, "ok"),
        ("real", info("fault", OFF6), NONE, True, "ok"),
        ("real", info("fault", ["off"] * 5 + ["on"]), NONE, False, "drives_on"),
        ("real", info("on", ON6), NONE, False, "drives_on"),
        ("real", info("enabling", OFF6), NONE, False, "drives_on"),
        ("real", info("fault", ["off", "tripped"] + ["off"] * 4), NONE, False, "drives_on"),
        ("real", {"power": {"state": "off", "drives": OFF6}}, NONE, True, "unknown_power"),  # no `energized`: not known, passes
        ("real", {}, NONE, True, "unknown_power"),
        ("cam", None, None, True, "ok"),
        ("cam", {"camera_in_use": True}, None, False, "camera_in_use"),
        ("dev", None, None, False, "unknown_service"),  # no label: not deployable
        ("nope", None, None, False, "unknown_service"),
    ],
)
def test_verdict_table(svc, inf, label, ok, code):
    assert v(inf, svc, None, label)[:2] == (ok, code)


UNKNOWN = [
    (None, (PID, 4242), "owner_unreachable"),
    (None, (QUERY_FAILED, None), "query_failed"),
    (None, None, "query_failed"),
    ({"power": {"state": "off", "drives": OFF6}}, NONE, "unknown_power"),
    ({}, NONE, "unknown_power"),
]


@pytest.mark.parametrize(("inf", "label", "code"), UNKNOWN)
@pytest.mark.parametrize("power", [None, {}, {"safe": ["off"]}, {"release_holds_pose": False}, {"release_holds_pose": "true"}, {"release_holds_pose": 1}])
def test_a_machine_not_declared_to_hold_its_pose_is_not_restarted_while_its_state_is_unknown(power, inf, label, code):
    """hw-console#25: only a literal true in the table says that a released machine stays where it is; an arm falls."""
    ops = FALLS if power is None else FALLS | {"power": power}
    ok, got, msg = verdict(inf, "real", None, label, ops)
    assert (ok, got) == (False, code) and "power.release_holds_pose" in msg and "--force-human" in msg
    assert verdict(inf, "real", "the arm rests on its stand", label, ops)[:2] == (True, f"forced:{code}")


@pytest.mark.parametrize(
    ("svc", "inf", "label", "ok", "code"),
    [
        ("sim", None, None, True, "ok"),
        ("real", None, NONE, True, "no_owner"),  # nothing drives it: a start releases nothing
        ("real", info("off", OFF6), NONE, True, "ok"),  # already released
        ("real", info("on", ON6), NONE, False, "drives_on"),
        ("cam", None, (PID, 1), True, "ok"),  # another service's own rule
    ],
)
def test_a_machine_that_may_fall_is_judged_as_any_other_when_its_state_is_known(svc, inf, label, ok, code):
    assert verdict(inf, svc, None, label, FALLS, {"cam": _cam})[:2] == (ok, code)


def claimed(idle, ttl=120.0, who="bench", state="off", drives=OFF6):  # drives off, but a client drove it `idle` s ago (#14)
    return {**info(state, drives), "claim": {"who": who, "idle_s": idle, "ttl_s": ttl}}


@pytest.mark.parametrize(
    ("claim", "ok", "code"),
    [
        ({"who": "bench", "idle_s": 30, "ttl_s": 120}, False, "claimed"),  # a multi-step flow between its commands
        ({"idle_s": 0, "ttl_s": 120}, False, "claimed"),  # no name: still held
        ({"who": "bench", "idle_s": 120, "ttl_s": 120}, True, "ok"),  # lapsed: exactly at the window
        ({"who": "bench", "idle_s": 600, "ttl_s": 120}, True, "ok"),
        ({"who": "bench", "idle_s": "5", "ttl_s": 120}, True, "ok"),  # malformed: not known counts as free
        ({"who": "bench", "idle_s": True, "ttl_s": 120}, True, "ok"),
        ({"who": "bench"}, True, "ok"),
        ("bench", True, "ok"),
        (None, True, "ok"),
    ],
)
def test_a_machine_with_its_drives_off_is_held_for_the_claim_window(claim, ok, code):
    assert v({**info("off", OFF6), "claim": claim}, "real", None, NONE)[:2] == (ok, code)


def test_the_claim_names_who_and_how_long_and_a_person_overrides_it():
    ok, code, msg = v(claimed(30, who="bench"), "real", None, NONE)
    assert not ok and code == "claimed" and "bench" in msg and "30 s" in msg and "90 s more" in msg and "--force-human" in msg
    assert v(claimed(30), "real", "the bench is done, said so in chat", NONE)[:2] == (True, "forced:claimed")
    assert v(claimed(30), "sim", None, NONE)[:2] == (True, "ok")  # the simulated machine has no one to interrupt
    assert v({**info("on", ON6), "claim": {"who": "b", "idle_s": 1, "ttl_s": 9}}, "real", None, NONE)[:2] == (False, "drives_on")  # the drives come first
    assert v({"claim": {"who": "b", "idle_s": 1, "ttl_s": 9}}, "real", None, NONE)[:2] == (False, "claimed")  # power not known, claim known: held


def test_a_labelled_service_without_a_rule_is_refused_not_a_keyerror():
    assert verdict(None, "cam", None, None, OPS)[:2] == (False, "no_rule")  # no extra rule given: the built-ins do not cover it


def test_force_human_needs_a_reason_and_is_logged_under_forced():
    ok, code, msg = v(info("on", ON6), "real", "at the bench: drives verified off by hand")
    assert ok and code == "forced:drives_on" and "at the bench" in msg
    assert v(info("on", ON6), "real", "   ")[:2] == (False, "drives_on")
    assert v(info("off", OFF6), "real", "x")[1] == "ok"  # nothing to override: not logged as forced


def _launchctl(monkeypatch, rc=0, out="", err="", raises=None):
    def run(*a, **k):
        if raises:
            raise raises
        return subprocess.CompletedProcess(a, rc, out, err)

    monkeypatch.setattr(gate.subprocess, "run", run)
    return gate.label_state("com.example.real")


def test_label_state_running_pid(monkeypatch):
    assert _launchctl(monkeypatch, 0, "com.example.real = {\n\tactive count = 1\n\tpid = 5150\n\tstate = running\n}") == (PID, 5150)


def test_label_state_not_loaded_only_on_launchctls_own_rc_and_text(monkeypatch):
    assert _launchctl(monkeypatch, 113, "", 'Could not find service "com.example.real" in domain for uid: 501') == NONE


@pytest.mark.parametrize(
    "kw",
    [
        dict(rc=0, out="com.example.real = {\n\tstate = not running\n}"),  # loaded, no pid line: not a known state
        dict(rc=113, err="something else"),  # the rc alone is not enough
        dict(rc=1, err="Could not find service"),  # the text alone is not enough
        dict(rc=3, err=""),
        dict(raises=subprocess.TimeoutExpired("launchctl", 10)),
        dict(raises=OSError("no launchctl")),
    ],
)
def test_label_state_anything_else_is_a_failed_query(monkeypatch, kw):
    assert _launchctl(monkeypatch, **kw) == (QUERY_FAILED, None)


@pytest.mark.parametrize(
    "rc,out,want",
    [
        (0, "LoadState=loaded\nActiveState=active\nMainPID=5150\n", (PID, 5150)),
        (0, "LoadState=loaded\nActiveState=inactive\nMainPID=0\n", NONE),
        (0, "LoadState=loaded\nActiveState=failed\nMainPID=0\n", NONE),
        (0, "LoadState=not-found\nActiveState=inactive\nMainPID=0\n", NONE),
        (0, "LoadState=loaded\nActiveState=activating\nMainPID=0\n", (QUERY_FAILED, None)),
        (1, "", (QUERY_FAILED, None)),
    ],
)
def test_a_systemd_unit_is_asked_of_systemd(monkeypatch, rc, out, want):
    asked = []

    def run(argv, **k):
        asked.append(argv[0])
        return subprocess.CompletedProcess(argv, rc, out, "")

    monkeypatch.setattr(gate.subprocess, "run", run)
    assert gate.label_state("example-real.service") == want and asked == ["systemctl"]


def test_main_asks_the_owner_then_launchd_and_prints_one_json_line(monkeypatch, capsys):
    monkeypatch.setattr(gate, "fetch", lambda url, timeout=3.0: None)
    for label, code in (((PID, 777), "owner_unreachable"), ((QUERY_FAILED, None), "query_failed"), (NONE, "no_owner")):
        monkeypatch.setattr(gate, "label_state", lambda label, got=label: got)
        assert gate.main(["real"], OPS) == gate.OK
        assert json.loads(capsys.readouterr().out) == {"svc": "real", "ok": True, "code": code, "msg": gate.verdict(None, "real", None, label, OPS)[2]}


def test_main_asks_the_table_for_the_owners_address_and_label(monkeypatch):
    seen = {}
    monkeypatch.setattr(gate, "fetch", lambda url, timeout=3.0: seen.setdefault("url", url) and None)
    monkeypatch.setattr(gate, "label_state", lambda label: seen.setdefault("label", label) and NONE)
    assert gate.main(["cam"], OPS, {"cam": _cam}) == gate.OK  # a non-sim service asks the owner
    assert seen == {"url": "http://100.64.0.2:8731", "label": "com.example.real"}
    seen.clear()
    assert gate.main(["sim"], OPS) == gate.OK and seen == {}  # the simulated one asks nobody


def test_only_drives_known_on_refuse_and_a_reason_overrides(monkeypatch, capsys):
    monkeypatch.setattr(gate, "fetch", lambda url, timeout=3.0: info("on", ON6))
    assert gate.main(["real"], OPS) == gate.REFUSED
    assert gate.main(["real", "--url", "http://x:1", "--force-human", "at the machine"], OPS) == gate.OK
    assert "forced:drives_on" in capsys.readouterr().out


def test_a_table_without_the_owner_refuses_by_name(monkeypatch, capsys):
    ops = {"hosts": OPS["hosts"], "services": {"cam": OPS["services"]["cam"]}}
    assert gate.main(["cam"], ops, {"cam": _cam}) == gate.REFUSED
    assert json.loads(capsys.readouterr().out)["code"] == "no_owner_service"


def test_a_name_outside_the_table_is_refused_by_argparse():
    with pytest.raises(SystemExit) as e:
        gate.main(["bogus"], OPS)
    assert e.value.code == gate.REFUSED


def test_hwc_ops_gate_is_the_cli(tmp_path, monkeypatch, capsys):
    (tmp_path / "deploy").mkdir()
    f = tmp_path / "deploy" / "ops.json"
    f.write_text(json.dumps({"schema": "hwc.ops/1", "project": "arm", "slug": "arm", "hosts": OPS["hosts"], "services": {k: v for k, v in OPS["services"].items() if k != "dev"}}))
    monkeypatch.setattr(gate, "fetch", lambda url, timeout=3.0: info("on", ON6))
    assert hwc_main(["ops", "--file", str(f), "gate", "sim"]) == 0
    assert hwc_main(["ops", "--file", str(f), "gate", "real"]) == 2 and '"drives_on"' in capsys.readouterr().out
    assert hwc_main(["ops", "--file", str(f), "gate", "real", "--force-human", "at the bench"]) == 0
    assert hwc_main(["ops", "--file", str(f), "gate", "cam"]) == 2  # no built-in rule for it
    monkeypatch.setattr(gate, "fetch", lambda url, timeout=3.0: None)
    monkeypatch.setattr(gate, "label_state", lambda label: (PID, 7))
    assert hwc_main(["ops", "--file", str(f), "gate", "real"]) == 2 and '"owner_unreachable"' in capsys.readouterr().out  # not declared: it may fall
    f.write_text(json.dumps(json.loads(f.read_text()) | {"power": {"release_holds_pose": True}}))
    assert hwc_main(["ops", "--file", str(f), "gate", "real"]) == 0


def test_extra_rules_add_rules_and_never_replace_a_built_in_one():
    """hw-console#8: a consumer's rule for its other services joins the built-ins; one that names `sim` or `real` is refused, loudly."""
    ok = (True, "ok", "fine")
    assert verdict(None, "cam", None, None, OPS, {"cam": lambda *_: ok}) == ok
    with pytest.raises(ValueError, match=r"built-in rules.*real"):
        verdict(None, "real", None, None, OPS, {"real": lambda *_: ok})
