"""hwc.ops config and endpoints: the hwc.ops/1 contract (every problem names where, what and a fix), where the file is found, and the
questions over it (url, port, bind, ssh, state, table), asked as functions and as `hwc ops`."""

import copy
import json
import os
import subprocess
from pathlib import Path

import pytest

from hwc.cli import main
from hwc.ops import SH, config, endpoints, ops_cli
from hwc.project import ConfigError
from hwc.serve import hubs

OPS = {
    "schema": "hwc.ops/1",
    "project": "arm-lab",
    "slug": "arm",
    "hosts": {"main": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2", "role": "primary", "lane_slots_cap": 4}, "laptop": {"ip": "100.64.0.3", "ssh": "me@100.64.0.3"}},
    "services": {
        "dev": {"host": "local", "port": 8710, "bind": "loopback"},
        "sim": {"host": "main", "port": 8730, "bind": "tailnet", "label": "com.example.sim", "page": "/control.html"},
        "real": {"host": "main", "port": 8731, "bind": "tailnet", "label": "com.example.real", "not_ahead_of": "sim"},
        "cam": {"host": "main", "port": 8751, "bind": "loopback", "probe": "/status"},
    },
    "jobs": {"backup": "daily"},
    "allow": {"laptop": "100.64.0.3"},
}
LEGACY = {"schema": "old.endpoints/1", "hosts": OPS["hosts"], "services": OPS["services"], "allow": OPS["allow"]}


def problems(**change) -> dict[str, str]:
    doc = copy.deepcopy(OPS) | change
    return {p.where: p.message for p in config.check_ops(doc)}


def test_the_example_is_well_formed():
    assert config.check_ops(OPS) == []


@pytest.mark.parametrize(
    "change,where,text",
    [
        ({"schema": "hwc.ops/2"}, "schema", "expected 'hwc.ops/1'"),
        ({"project": 7}, "project", "expected str"),
        ({"slug": "Bad Slug"}, "slug", "not a slug"),
        ({"env_prefix": "arm"}, "env_prefix", "not a prefix"),
        ({"typo_key": 1}, "typo_key", "unknown key"),
        ({"compute": []}, "compute", "expected dict"),
        ({"hosts": {}}, "hosts", "non-empty"),
        ({"hosts": {"a": {"ip": "not-an-ip", "ssh": "x"}}}, "hosts.a.ip", "not an IP"),
        ({"hosts": {"a": {"ip": "100.64.0.9"}}}, "hosts.a.ssh", "required key is missing"),
        ({"hosts": {"a": {"ip": "100.64.0.9", "ssh": "x", "lane_slots_cap": True}}}, "hosts.a.lane_slots_cap", "expected int"),
        ({"allow": {"phone": "nope"}}, "allow.phone", "not an IP"),
    ],
)
def test_each_problem_names_where_and_what(change, where, text):
    got = problems(**change)
    assert where in got and text in got[where], got


def test_service_rules():
    svc = copy.deepcopy(OPS["services"])
    svc["dup"] = {"host": "main", "port": 8730, "bind": "loopback"}
    svc["far"] = {"host": "nowhere", "port": 8800, "bind": "loopback"}
    svc["lan"] = {"host": "local", "port": 8801, "bind": "tailnet"}
    svc["odd"] = {"host": "main", "port": 8802, "bind": "public"}
    svc["huge"] = {"host": "main", "port": 70000, "bind": "loopback"}
    svc["ahead"] = {"host": "main", "port": 8803, "bind": "loopback", "not_ahead_of": "ghost"}
    got = problems(services=svc)
    assert "also 'sim'" in got["services.dup.port"] and "not a host" in got["services.far.host"]
    assert "no tailnet ip" in got["services.lan"] and "expected one of loopback, tailnet" in got["services.odd.bind"]
    assert "not a port" in got["services.huge.port"] and "not a service" in got["services.ahead.not_ahead_of"]


def test_a_missing_required_key_is_named():
    doc = copy.deepcopy(OPS)
    del doc["slug"], doc["services"]
    assert {p.where for p in config.check_ops(doc)} == {"slug", "services"}


def test_an_older_schema_is_read_only_when_accepted_and_only_as_objects():
    old = ("old.endpoints/1",)
    assert [p.where for p in config.check_ops(LEGACY)] == ["schema"]
    assert config.check_ops(LEGACY, accept=old) == []  # no project, no slug needed
    odd = copy.deepcopy(LEGACY) | {"extra": 1}
    odd["services"]["dev"]["future"] = True
    odd["services"]["dev2"] = {"port": 8710}  # (nothing more is asked of that table: its reader asks for what it uses)
    assert config.check_ops(odd, accept=old) == []
    assert [p.where for p in config.check_ops(LEGACY | {"services": [], "jobs": 3}, accept=old)] == ["services", "jobs"]


def _project(tmp_path: Path, doc=OPS) -> Path:
    (tmp_path / "deploy").mkdir(parents=True)
    (tmp_path / "deploy" / "ops.json").write_text(json.dumps(doc))
    return tmp_path


def test_find_ops_prefers_the_argument_then_the_variable_then_the_walk_up(tmp_path, monkeypatch):
    _project(tmp_path / "proj")
    deep = tmp_path / "proj" / "a" / "b"
    deep.mkdir(parents=True)
    monkeypatch.delenv(config.ENV_FILE, raising=False)
    assert config.find_ops(deep) == tmp_path / "proj" / "deploy" / "ops.json"
    assert config.find_root(deep) == tmp_path / "proj"
    other = tmp_path / "sandbox.json"
    monkeypatch.setenv(config.ENV_FILE, str(other))
    assert config.find_ops(deep) == other and config.find_root(deep) == tmp_path  # a file outside a deploy/: its own directory is the root
    assert config.find_ops(deep, ops_file=tmp_path / "x" / "deploy" / "ops.json") == tmp_path / "x" / "deploy" / "ops.json"
    assert config.find_root(ops_file=tmp_path / "x" / "deploy" / "ops.json") == tmp_path / "x"


def test_no_file_anywhere_says_what_was_tried(tmp_path, monkeypatch):
    monkeypatch.delenv(config.ENV_FILE, raising=False)
    with pytest.raises(FileNotFoundError, match="HWC_OPS_FILE"):
        config.find_ops(tmp_path)


def test_load_ops_raises_every_problem(tmp_path):
    root = _project(tmp_path, {"schema": "hwc.ops/1", "project": 1})
    with pytest.raises(ConfigError) as e:
        config.load_ops(root / "deploy" / "ops.json")
    assert {"project", "slug", "hosts", "services"} <= {p.where for p in e.value.problems}
    (root / "deploy" / "ops.json").write_text("{nope")
    with pytest.raises(ConfigError, match="not valid JSON"):
        config.load_ops(root / "deploy" / "ops.json")
    with pytest.raises(ConfigError, match="cannot read"):
        config.load_ops(root / "deploy" / "absent.json")


def test_urls_follow_bind():
    assert endpoints.url(OPS, "sim") == "http://100.64.0.2:8730"
    assert endpoints.bind_addr(OPS, "cam") == "127.0.0.1" and endpoints.url(OPS, "dev") == "http://127.0.0.1:8710"
    assert endpoints.ssh(OPS, "main") == "me@100.64.0.2" and endpoints.port(OPS, "real") == 8731
    with pytest.raises(KeyError, match="have: dev, sim, real, cam"):
        endpoints.port(OPS, "nope")
    with pytest.raises(KeyError, match="have: main, laptop"):
        endpoints.ssh(OPS, "nope")


def test_a_local_tailnet_service_cannot_bind():
    doc = copy.deepcopy(OPS)
    doc["services"]["bad"] = {"host": "local", "port": 9999, "bind": "tailnet"}
    with pytest.raises(ValueError, match="no tailnet ip"):
        endpoints.bind_addr(doc, "bad")


def test_deployable_is_the_services_with_a_label():
    assert endpoints.deployable(OPS) == ("sim", "real")
    doc = copy.deepcopy(OPS)
    doc["services"]["dev"]["label"] = False
    doc["services"]["cam"]["label"] = ""  # (a shell tool's jq: only null and false are false)
    assert endpoints.deployable(doc) == ("sim", "real", "cam")


def test_state_dir_is_the_variable_else_the_output_dir_under_the_root(tmp_path):
    env: dict[str, str] = {}
    assert endpoints.state_dir(OPS, tmp_path, env=env) == tmp_path / "design" / "out"
    assert endpoints.state_dir(OPS | {"output_dir": "out/state"}, tmp_path, env=env) == tmp_path / "out" / "state"
    env["ARM_STATE_DIR"] = "~/arm-state"  # the project's own prefix (the slug upper-cased)
    assert endpoints.state_dir(OPS, tmp_path, env=env) == Path.home() / "arm-state"
    env["HWC_STATE_DIR"] = str(tmp_path / "x")
    assert endpoints.state_dir(OPS, tmp_path, env=env) == Path.home() / "arm-state"  # the project's variable only: the shell tools read the same one
    env["ARM_STATE_DIR"] = "rel/state"
    with pytest.raises(ValueError, match="ARM_STATE_DIR='rel/state' is not an absolute path"):
        endpoints.state_dir(OPS, tmp_path, env=env)


def test_the_prefix_is_a_parameter_for_a_table_that_has_none(tmp_path):
    assert endpoints.state_dir(LEGACY, tmp_path, "SP2", env={"SP2_STATE_DIR": str(tmp_path / "s")}) == tmp_path / "s"
    assert endpoints.state_dir(LEGACY, tmp_path, env={"SP2_STATE_DIR": "/elsewhere"}) == tmp_path / "design" / "out"  # no prefix: no such variable


def test_run_answers_like_a_shell_tool_wants(tmp_path, capsys):
    assert ops_cli.run(["url", "sim"], OPS, tmp_path) == 0 and capsys.readouterr().out.strip() == "http://100.64.0.2:8730"
    assert ops_cli.run(["port", "nope"], OPS, tmp_path) == 2 and "nope" in capsys.readouterr().err
    assert ops_cli.run(["table"], OPS, tmp_path) == 0 and "cam" in capsys.readouterr().out
    assert ops_cli.run(["state"], OPS, tmp_path) == 0 and capsys.readouterr().out.strip() == str(tmp_path / "design" / "out")
    assert ops_cli.run(["bogus"], OPS, tmp_path) == 2 and "hwc ops" in capsys.readouterr().err
    assert ops_cli.run(["bogus"], OPS, tmp_path, usage="python -m core.paths url sim | state") == 2 and "python -m core.paths" in capsys.readouterr().err  # the entry's own usage
    assert ops_cli.run(["gate", "real"], OPS, tmp_path) == 2 and "hwc ops" in capsys.readouterr().err  # the gate is the hwc command's: an entry has no rules of its own here
    monkey = {"ARM_STATE_DIR": "/elsewhere"}
    assert endpoints.state_dir({}, tmp_path, "ARM", env=monkey) == Path("/elsewhere") and endpoints.state_dir({}, tmp_path, "ARM", env={}) == tmp_path / "design" / "out"  # `state` needs no table


def test_hwc_ops_cli(tmp_path, capsys, monkeypatch):
    root = _project(tmp_path)
    f = str(root / "deploy" / "ops.json")
    monkeypatch.delenv("ARM_STATE_DIR", raising=False)
    assert main(["ops", "--file", f, "url", "real"]) == 0 and capsys.readouterr().out.strip() == "http://100.64.0.2:8731"
    assert main(["ops", "--file", f, "state"]) == 0 and capsys.readouterr().out.strip() == str(root / "design" / "out")
    assert main(["ops", "check", f]) == 0 and "OK" in capsys.readouterr().out
    assert main(["ops", "--file", f, "check", "--json"]) == 0 and json.loads(capsys.readouterr().out)["ok"] is True
    assert main(["ops", "--file", str(root / "nope.json"), "port", "dev"]) == 2


def test_hwc_ops_check_reports_problems_with_a_fix(tmp_path, capsys):
    root = _project(tmp_path, OPS | {"slug": "Bad"})
    assert main(["ops", "check", str(root / "deploy" / "ops.json")]) == 1
    out = capsys.readouterr().out
    assert '"slug"' in out and "fix:" in out and "FAILED" in out


def test_a_host_without_ip_takes_it_from_ssh_config():
    assert "hosts.a.ip" not in problems(hosts={"a": {"ssh": "me@192.0.2.7"}})
    assert endpoints.host_ip({"ssh": "me@192.0.2.7"}) == "192.0.2.7"  # what `ssh -G` says for a literal address needs no config file
    with pytest.raises(ValueError, match="no address for 'no-such-alias'"):
        endpoints.host_ip({"ssh": "no-such-alias"})


def test_an_unresolvable_host_fails_only_who_needs_it(tmp_path):
    ops = {"project": "arm", "slug": "arm", "services": {"sim": {"host": "near", "port": 8730, "bind": "tailnet", "page": "/control.html"},
                                          "far": {"host": "runner", "port": 8731, "bind": "tailnet", "page": "/control.html"}},
           "hosts": {"near": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2"}, "runner": {"ssh": "no-such-alias"}}}  # fmt: skip
    assert [r["name"] for r in hubs.table(ops)] == ["sim"] and hubs.siblings(ops, 8730) == []
    assert endpoints.url(ops, "sim") == "http://100.64.0.2:8730" and "(no address)" in endpoints.table(ops)
    with pytest.raises(ValueError, match="no address for 'no-such-alias'"):
        endpoints.url(ops, "far")
    table = tmp_path / "ops.json"
    table.write_text(json.dumps(ops))
    (tmp_path / "lab.json").unlink(missing_ok=True)
    sh = f'. "{SH}/ops-lib.sh"; . "{SH}/lab.sh"; ops_url sim; ops_url far || echo refused; lab_register "{table}"'
    env = os.environ | {"HWC_OPS_FILE": str(table), "HWC_LAB_FILE": str(tmp_path / "lab.json")}
    out = subprocess.run(["/bin/sh", "-c", sh], env=env, capture_output=True, text=True, check=True).stdout.split()
    assert out == ["http://100.64.0.2:8730", "refused"]
    assert [h["name"] for h in json.loads((tmp_path / "lab.json").read_text())["machines"][0]["hubs"]] == ["sim"]
