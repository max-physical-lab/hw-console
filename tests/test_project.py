"""hwc.json: the hand validator names the exact field and shows a fix."""

from __future__ import annotations

import copy
import json

import pytest

from hwc.project import ConfigError, load_project, validate_config
from tests.toy_robot import FIXTURES


def good():
    return json.loads((FIXTURES / "biped_lite" / "hwc.json").read_text())


def test_fixtures_load():
    for name in ("arm2", "biped_lite"):
        p = load_project(FIXTURES / name)
        assert p.id == name and p.scenes["default"].is_file()
    assert load_project(FIXTURES / "biped_lite" / "hwc.json").base == {"kind": "free", "body": "pelvis"}
    assert sorted(load_project(FIXTURES / "biped_lite").specs) == ["actuators", "bus", "imu", "mcu"]


@pytest.mark.parametrize("edit, field", [
    (lambda d: d.pop("id"), "id"),
    (lambda d: d.update(id="Bad Id"), "id"),
    (lambda d: d.update(schema="hwc.config/2"), "schema"),
    (lambda d: d.update(scenes={}), "scenes"),
    (lambda d: d.update(scenes={"stairs": "a.xml"}), "scenes.default"),
    (lambda d: d["scenes"].update(Bad="a.xml"), "scenes.Bad"),
    (lambda d: d["scenes"].update(default="../a.xml"), "scenes.default"),
    (lambda d: d["scenes"].update(default="/abs/a.xml"), "scenes.default"),
    (lambda d: d["scenes"].update(default="a.urdf"), "scenes.default"),
    (lambda d: d["base"].update(kind="floating"), "base.kind"),
    (lambda d: d["base"].pop("body"), "base.body"),
    (lambda d: d.update(joints=["ok", "Left Hip"]), "joints[1]"),
    (lambda d: d.update(joints=["a", "a"]), "joints[1]"),
    (lambda d: d.update(joints=["x" * 41]), "joints[0]"),
    (lambda d: d.update(home="home.yaml"), "home"),
    (lambda d: d["rate"].update(frame_hz=0), "rate.frame_hz"),
    (lambda d: d["rate"].pop("ctrl_hz"), "rate.ctrl_hz"),
    (lambda d: d["actuators"].update(kind="servo"), "actuators.kind"),
    (lambda d: d["actuators"].pop("spec"), "actuators.spec"),
    (lambda d: d.update(actuators={"kind": "mj_position", "spec": "x.json"}), "actuators.spec"),
    (lambda d: d["specs"].update(gps="g.json"), "specs.gps"),
    (lambda d: d.update(modes=["Stand"]), "modes"),
    (lambda d: d.update(scenarios={"a": "no_colon"}), "scenarios.a"),
    (lambda d: d.update(parity={"traj": "x"}), "parity.traj"),
    (lambda d: d.update(sceens={}), "sceens"),
])
def test_error_names_the_field(edit, field):
    d = good()
    edit(d)
    problems = validate_config(d)
    hit = [p for p in problems if p.where == field]
    assert hit, f"{field} not in {[p.where for p in problems]}"
    assert hit[0].message


def test_every_problem_but_unknown_keys_offers_a_fix():
    d = good()
    d.update(id="X", rate={"frame_hz": -1}, base={"kind": "x"})
    problems = validate_config(d)
    assert len(problems) >= 4 and all(p.fix for p in problems)


def test_typo_suggests_the_key():
    d = good()
    d["sceens"] = d.pop("scenes")
    got = {p.where: p for p in validate_config(d)}
    assert "scenes" in (got["sceens"].fix or "") and "scenes" in got

def test_not_an_object_and_bad_json(tmp_path):
    assert validate_config([])[0].message.startswith("must be an object")
    (tmp_path / "hwc.json").write_text('{"id": "x",}')
    with pytest.raises(ConfigError, match="line 1, column 11"):
        load_project(tmp_path)


def test_missing_file_shows_a_minimal_example(tmp_path):
    with pytest.raises(ConfigError) as e:
        load_project(tmp_path)
    assert "no hwc.json here" in str(e.value) and "hwc.config/1" in str(e.value)


def test_config_error_text_carries_file_and_field(tmp_path):
    d = copy.deepcopy(good())
    d["base"]["kind"] = "floating"
    (tmp_path / "hwc.json").write_text(json.dumps(d))
    with pytest.raises(ConfigError) as e:
        load_project(tmp_path)
    assert 'hwc.json: "base.kind"' in str(e.value) and "fix:" in str(e.value)
