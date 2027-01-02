"""`hwc build` end to end: the toys and the feature zoo build, check, stay deterministic and fail loudly."""

from __future__ import annotations

import json

import pytest

from hwc import fkgate
from hwc.check import check_project
from hwc.cli import main
from hwc.project import load_project
from hwc.robot import robot_hash, validate_robot
from tests.builder import built, edit
from tests.toy_robot import copy_fixture

FIXTURES = ["arm2", "biped_lite", "zoo"]


@pytest.mark.parametrize("name", FIXTURES)
def test_build_check_and_fk_gate(tmp_path, name):
    project, r = built(name, tmp_path, verify=True)
    assert r.ok, [p.text() for p in r.errors]
    gate = r.summary["fk_gate"]
    assert gate["ok"] and gate["max_vertex_err_m"] < fkgate.TOL_M and gate["max_pose_err_m"] < fkgate.TOL_M, gate
    robot = json.loads(project.robot_json.read_text())
    assert validate_robot(robot) == []
    rep = check_project(project)
    assert rep.ok and rep.summary["assets"] == "fresh" and rep.warnings == [], [p.text() for p in rep.errors + rep.warnings]
    prov = json.loads((project.assets / "provenance.json").read_text())
    assert prov["robot_hash"] == robot_hash(robot) and prov["source_hash"] == robot["source_hash"] and prov["hwc"] and set(prov["files"]) == {"robot.json", "model.glb", "catalog.json", "model_display.glb", "model_preview.glb"}


def test_missing_warning_clears_and_stale_returns(tmp_path):
    root = copy_fixture("arm2", tmp_path / "arm2")
    project = load_project(root)
    r = check_project(project)
    assert r.summary["assets"] == "missing" and r.warnings[0].where == "assets" and "hwc build" in (r.warnings[0].fix or "")
    from hwc.build import build

    assert build(project).ok
    assert check_project(project).warnings == []
    edit(root, "arm.xml", 'pos="0 0 0.2"', 'pos="0 0 0.25"')
    assert check_project(project).summary["assets"] == "stale"


@pytest.mark.parametrize("name", FIXTURES)
def test_build_is_deterministic(tmp_path, name):
    a, _ = built(name, tmp_path / "a")
    b, _ = built(name, tmp_path / "elsewhere" / "b")
    from hwc.build import build

    first = {f: (a.assets / f).read_bytes() for f in ("robot.json", "model.glb", "catalog.json", "provenance.json", "model_display.glb", "model_preview.glb")}
    assert build(a).ok  # rebuilt in place
    for f, data in first.items():
        assert (a.assets / f).read_bytes() == data, f"{f} changed on rebuild"
        assert (b.assets / f).read_bytes() == data, f"{f} differs between two checkouts"


def test_fk_gate_fails_on_wrong_kinematics(tmp_path):
    """Negative controls: the gate is only worth something if it notices a flipped axis and a shifted qpos0."""
    project, _ = built("zoo", tmp_path)
    good = project.robot_json.read_text()
    assert fkgate.run(project)["ok"]
    robot = json.loads(good)
    robot["kin"]["bodies"][2]["joint"]["dir"] = [-x for x in robot["kin"]["bodies"][2]["joint"]["dir"]]
    project.robot_json.write_text(json.dumps(robot))
    flipped = fkgate.run(project)
    assert not flipped["ok"] and flipped["max_vertex_err_m"] > 1e-3
    robot = json.loads(good)
    robot["joints"][4]["qpos0"] += 0.01  # 0.01 rad on the last hinge
    project.robot_json.write_text(json.dumps(robot))
    assert fkgate.run(project)["max_vertex_err_m"] > 1e-6


def test_project_errors_stop_the_build_before_anything_is_written(tmp_path):
    root = copy_fixture("arm2", tmp_path / "arm2")
    edit(root, "arm.xml", r'<position name="elbow"[^>]*/>', "")
    project = load_project(root)
    from hwc.build import build

    r = build(project)
    assert not r.ok and r.errors[0].where == "actuators: joint elbow" and not project.assets.exists()


def test_broken_assets_do_not_block_a_rebuild(tmp_path):
    project, _ = built("arm2", tmp_path)
    project.robot_json.write_text("{ not json")
    from hwc.build import build

    assert build(project).ok and check_project(project).summary["assets"] == "fresh"


def test_robot_must_be_identical_across_scenes(tmp_path):
    root = copy_fixture("zoo", tmp_path / "zoo")
    text = (root / "zoo_robot.xml").read_text().replace('size="0.08 0.05 0.04"', 'size="0.09 0.05 0.04"')
    (root / "zoo_robot_big.xml").write_text(text)
    edit(root, "zoo_yard.xml", "zoo_robot.xml", "zoo_robot_big.xml")
    from hwc.build import build

    r = build(load_project(root))
    assert not r.ok and r.errors[0].where == "scenes.yard" and "root-0" in r.errors[0].message and "differs from scene 'default'" in r.errors[0].message


def test_two_wire_joints_in_one_body_are_refused_with_a_fix(tmp_path):
    root = copy_fixture("zoo", tmp_path / "zoo")
    edit(root, "zoo_robot.xml", r'(<body name="twist"[^>]*>)', r'\1<joint name="extra" axis="0 1 0"/>')
    edit(root, "home.json", r'"tail_pitch"', '"extra": 0.0, "tail_pitch"')
    from hwc.build import build

    r = build(load_project(root))
    assert not r.ok and "carries 2 wire joints" in r.errors[0].message and "own <body" in (r.errors[0].fix or "")


def test_part_ids_must_survive_gltf_loader(tmp_path):
    root = copy_fixture("zoo", tmp_path / "zoo")
    edit(root, "zoo_robot.xml", 'name="forearm"', 'name="fore.arm"')
    from hwc.build import build

    r = build(load_project(root))
    assert not r.ok and "fore.arm-0" in r.errors[0].message and "[A-Za-z0-9_#-]" in r.errors[0].message


def test_a_robot_without_visible_geoms_is_an_error(tmp_path):
    root = copy_fixture("arm2", tmp_path / "arm2")
    edit(root, "arm.xml", r"<geom ", '<geom group="3" ')
    from hwc.build import build

    r = build(load_project(root))
    assert not r.ok and "no visible geoms" in r.errors[0].message


def test_cli_build_json_and_exit_codes(tmp_path, capsys):
    root = copy_fixture("biped_lite", tmp_path / "biped_lite")
    assert main(["build", str(root), "--json"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["ok"] and out["summary"]["fk_gate"]["ok"] and out["summary"]["n_joints"] == 4
    assert main(["build", str(root), "--no-verify"]) == 0
    assert "skipped" in capsys.readouterr().out
    assert main(["check", str(root)]) == 0
    capsys.readouterr()
    edit(root, "biped.xml", r"<freejoint[^>]*/>", "")
    assert main(["build", str(root)]) == 1
    assert "freejoint" in capsys.readouterr().out


@pytest.mark.parametrize("name", FIXTURES)
def test_catalog_names_are_unique_across_scenes(tmp_path, name):
    """The viewer addresses parts by name: a scene's own version of a shared name (id `scene#…`) must not repeat another's."""
    project, r = built(name, tmp_path, verify=False)
    names = [p["name"] for p in json.loads((project.assets / "catalog.json").read_text())["parts"].values()]
    assert len(names) == len(set(names)), sorted(n for n in names if names.count(n) > 1)
