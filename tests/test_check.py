"""hwc check on the toys, and on toys broken one way at a time."""

from __future__ import annotations

import json
import re
import shutil

from hwc.check import check_project
from hwc.project import load_project
from tests.toy_robot import copy_fixture, toy


def broken(tmp_path, name, *, config=None, files=None):
    """Copy a fixture, apply regex edits to files {name: (pattern, repl)} and key edits to hwc.json, load it."""
    root = copy_fixture(name, tmp_path / name)
    for f, (pat, repl) in (files or {}).items():
        text = (root / f).read_text()
        assert re.search(pat, text), f"{pat} not in {f}"
        (root / f).write_text(re.sub(pat, repl, text))
    if config:
        doc = json.loads((root / "hwc.json").read_text())
        doc.update(config)
        (root / "hwc.json").write_text(json.dumps(doc))
    return check_project(load_project(root))


def fields(r):
    return [p.where for p in r.errors]


def test_toys_pass(arm, biped):
    for project, _ in (arm, biped):
        r = check_project(project)
        assert r.ok and r.summary["assets"] == "fresh", [p.text() for p in r.errors]
    assert r.summary["joints"] == ["left_hip", "left_knee", "right_hip", "right_knee"]
    assert r.summary["scenes"]["step"]["props"] == ["step"]
    assert r.summary["home_margin_min"] == 0.6  # rad to the nearest joint limit (knee 0.6 of [0, 2], hip -0.3 of [-1, 1])


def test_placeholders_are_reported_not_errors(biped):
    r = check_project(biped[0])
    got = {p["spec"]: p["items"] for p in r.placeholders}
    assert got == {"bus": ["node_ids"], "imu": ["mount_rotation"], "actuators": ["torque_limit", "gear_backlash"]}
    assert r.ok and "mcu" not in got


def test_stale_assets_warn(biped):
    project, _ = biped
    (project.root / "home.json").write_text((project.root / "home.json").read_text().replace("0.6", "0.7"))
    r = check_project(project)
    assert r.summary["assets"] == "stale" and r.warnings[-1].where == "assets"


def test_invalid_robot_json_is_an_error(tmp_path):
    project, _ = toy("arm2", tmp_path)
    doc = json.loads(project.robot_json.read_text())
    doc["kin"]["bodies"][1]["parent"] = 5
    project.robot_json.write_text(json.dumps(doc))
    r = check_project(project)
    assert r.summary["assets"] == "invalid" and "robot.json:kin.bodies[1].parent" in fields(r)


def test_mj_position_needs_actuators(tmp_path):
    r = broken(tmp_path, "arm2", files={"arm.xml": (r'<position name="elbow"[^>]*/>', "")})
    assert fields(r) == ["actuators: joint elbow"]
    r = broken(tmp_path / "b", "arm2", files={"arm.xml": (r'<position name="elbow"', '<position name="elbow_motor"')})
    assert "named exactly like its joint" in r.errors[0].message


def test_scenes_must_share_the_robot(tmp_path):
    r = broken(tmp_path, "biped_lite", files={"biped_step.xml": (r'name="left_knee"', 'name="left_ankle"')})
    assert "scenes.step" in fields(r) and "joints" in r.errors[0].message


def test_free_base_needs_one_freejoint(tmp_path):
    r = broken(tmp_path, "biped_lite", files={"biped.xml": (r'<freejoint name="root"/>', "")})
    assert "base" in fields(r)
    r = broken(tmp_path / "b", "arm2", config={"base": {"kind": "free", "body": "base"}})
    assert "base" in fields(r)


def test_wrong_base_body(tmp_path):
    r = broken(tmp_path, "biped_lite", config={"base": {"kind": "free", "body": "torso"}})
    assert fields(r)[0] == "base.body" and "pelvis" in r.errors[0].message


def test_unnamed_or_badly_named_joint(tmp_path):
    r = broken(tmp_path, "biped_lite", files={"biped.xml": (r'name="left_hip"', 'name="Left Hip"')})
    assert any("[a-z0-9_]+" in p.message for p in r.errors)


def test_explicit_joint_list(tmp_path):
    r = broken(tmp_path, "biped_lite", config={"joints": ["left_hip", "left_knee", "right_hip", "nope"]})
    assert "joints[3]" in fields(r) and "joints" in fields(r)


def test_home_file_errors(tmp_path):
    cases = {
        '"left_knee": 0.6': '"left_knee": 2.5',
        '"rad"': '"deg"',
        '"quat": \\[1.0, 0.0, 0.0, 0.0\\]': '"quat": [2.0, 0.0, 0.0, 0.0]',
        '"right_knee": 0.6': '"right_knee_x": 0.6',
    }
    for i, (pat, repl) in enumerate(cases.items()):
        r = broken(tmp_path / str(i), "biped_lite", files={"home.json": (pat, repl)})
        assert not r.ok and all(p.where.startswith("home.json") for p in r.errors), [p.text() for p in r.errors]
    r = broken(tmp_path / "gone", "biped_lite", config={"home": "nothere.json"})
    assert fields(r) == ["home"]


def test_missing_spec_and_bad_placeholders(tmp_path):
    r = broken(tmp_path, "biped_lite", config={"specs": {"bus": "specs/nope.json"}})
    assert "specs.bus" in fields(r)
    r = broken(tmp_path / "b", "biped_lite", files={"specs/bus.json": (r'\["node_ids"\]', '"node_ids"')})
    assert "specs/bus.json.placeholders" in fields(r)


def test_mesh_edit_changes_the_source_hash(tmp_path):
    root = copy_fixture("arm2", tmp_path / "a")
    from hwc.source import source_hash
    h = source_hash(load_project(root))
    (root / "meshes" / "cube.obj").write_text((root / "meshes" / "cube.obj").read_text() + "# touched\n")
    assert source_hash(load_project(root)) != h
    shutil.rmtree(root / "meshes")
    assert source_hash(load_project(root)) != h  # a missing mesh is a different state, not a crash


def test_bad_mjcf_is_one_clear_error(tmp_path):
    r = broken(tmp_path, "arm2", files={"arm.xml": (r"<worldbody>", "<worldbodyy>")})
    assert fields(r)[0] == "scenes.default" and "cannot compile" in r.errors[0].message


def test_home_file_may_carry_a_source_note_but_only_a_string(tmp_path):
    root = copy_fixture("biped_lite", tmp_path / "biped_lite")
    home = json.loads((root / "home.json").read_text())
    (root / "home.json").write_text(json.dumps(home | {"source": "bench, 2026-10-01"}))
    assert check_project(load_project(root)).ok
    (root / "home.json").write_text(json.dumps(home | {"source": 3}))
    assert [p.where for p in check_project(load_project(root)).errors] == ["home.json.source"]
