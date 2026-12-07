"""hwc.ops.preflight: the runner composes a consumer's checks in its order; a crashing check is a problem, not a pass."""

import json
from pathlib import Path

from hwc.ops import preflight


def test_the_checks_run_in_order_and_all_of_them():
    def a(facts):
        facts["a"] = 1
        return ["first"]

    def b(facts):
        return [f"second saw a={facts['a']}", "third"]

    r = preflight.run([a, b], {"machine": "emu"})
    assert r == {"ok": False, "problems": ["first", "second saw a=1", "third"], "facts": {"machine": "emu", "a": 1}}


def test_no_problem_is_ok():
    assert preflight.run([lambda f: []]) == {"ok": True, "problems": [], "facts": {}}


def test_a_check_that_crashes_is_a_problem_line_and_the_rest_still_run():
    def boom(facts):
        raise RuntimeError("nope")

    r = preflight.run([boom, lambda f: ["after"]])
    assert not r["ok"] and r["problems"][0] == "boom does not run: RuntimeError: nope" and r["problems"][1] == "after"


def test_imports_names_the_module_that_does_not_import():
    assert preflight.imports("json")({}) == []
    (problem,) = preflight.imports("hwc_no_such_module")({})
    assert "hwc_no_such_module does not import: ModuleNotFoundError" in problem


def test_writable_makes_the_state_dir_and_leaves_nothing(tmp_path):
    d = tmp_path / "a" / "state"
    assert preflight.writable(lambda: d)({}) == [] and d.is_dir() and list(d.iterdir()) == []


def test_writable_names_a_dir_it_cannot_write(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    (problem,) = preflight.writable(lambda: Path(blocker) / "state")({})
    assert "is not writable" in problem and str(blocker) in problem


def test_table_reports_the_services_or_why_it_does_not_parse(tmp_path):
    facts: dict = {}
    assert preflight.table(lambda: {"services": {"sim": {}, "real": {}}})(facts) == [] and facts["services"] == ["real", "sim"]
    (missing,) = preflight.table(lambda: json.loads((tmp_path / "x.json").read_text()), "deploy/ops.json")({})
    assert missing.startswith("deploy/ops.json does not parse: ")
    (bad,) = preflight.table(lambda: {})({})
    assert "does not parse" in bad
