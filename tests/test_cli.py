"""The hwc console script: text and --json, exit codes."""

from __future__ import annotations

import json
import os

import pytest

from hwc import schemas, wire
from hwc.cli import main
from tests.toy_robot import FIXTURES


def run(capsys, *argv):
    code = main(list(argv))
    return code, capsys.readouterr().out


def test_check_json(capsys):
    code, out = run(capsys, "check", str(FIXTURES / "biped_lite"), "--json")
    doc = json.loads(out)
    assert code == 0 and doc["ok"] and doc["summary"]["n_joints"] == 4 and len(doc["placeholders"]) == 3


def test_check_text_lists_errors_with_fixes(capsys, tmp_path):
    (tmp_path / "hwc.json").write_text(json.dumps({"schema": "hwc.config/1", "id": "x", "scenes": {"default": "a.xml"}, "base": {"kind": "floating", "body": "b"}, "rate": {"frame_hz": 60, "ctrl_hz": 50}, "actuators": {"kind": "mj_position"}}))
    code, out = run(capsys, "check", str(tmp_path))
    assert code == 1 and '"base.kind"' in out and "fix:" in out


def test_check_json_error_shape(capsys, tmp_path):
    code, out = run(capsys, "check", str(tmp_path), "--json")
    doc = json.loads(out)
    assert code == 1 and doc["ok"] is False and doc["errors"][0]["file"].endswith("hwc.json")


def test_status(capsys, arm):
    project, robot = arm
    code, out = run(capsys, "status", str(project.root), "--json")
    doc = json.loads(out)
    assert code == 0 and doc["assets"] == "fresh" and doc["n_joints"] == 2 and len(doc["robot_hash"]) == 64
    code, out = run(capsys, "status", str(FIXTURES / "arm2"))
    assert "assets: missing" in out


def test_check_wire_files(capsys, tmp_path, biped):
    project, robot = biped
    h = wire.hello(robot, rate=project.rate, mode="stand", modes=project.modes)
    f = wire.frame(0, 0, [0, 0, 0, 0], mode="stand", p_m=[0, 0, 0.2], quat=[1, 0, 0, 0])
    (tmp_path / "h.json").write_text(json.dumps(h))
    (tmp_path / "f.json").write_text(json.dumps(f | {"q": [0]}))
    code, out = run(capsys, "check", str(project.root), "--hello", str(tmp_path / "h.json"), "--frame", str(tmp_path / "f.json"), "--json")
    doc = json.loads(out)
    assert code == 1 and [e["where"] for e in doc["errors"]] == ["frame.q"]
    (tmp_path / "f.json").write_text(json.dumps(f))
    code, _ = run(capsys, "check", str(project.root), "--hello", str(tmp_path / "h.json"), "--frame", str(tmp_path / "f.json"))
    assert code == 0


def test_wire_files_need_built_assets(capsys):
    code, out = run(capsys, "check", str(FIXTURES / "arm2"), "--frame", "nope.json")
    assert code == 1 and "hwc build" in out


@pytest.mark.parametrize("kind", schemas.KINDS)
def test_schema_prints_the_file(capsys, kind):
    code, out = run(capsys, "schema", kind)
    assert code == 0 and json.loads(out) == schemas.load(kind)


def test_unknown_schema_is_a_usage_error(capsys):
    with pytest.raises(SystemExit) as e:
        main(["schema", "config"])
    assert e.value.code == 2


def test_status_lists_placeholders_and_the_sources_newer_than_the_build(capsys, arm, biped):
    project, _ = arm
    code, out = run(capsys, "status", str(project.root), "--json")
    doc = json.loads(out)
    assert doc["assets"] == "fresh" and doc["newer_sources"] == [] and doc["placeholders"] == []
    xml = project.scenes["default"]
    xml.write_text(xml.read_text().replace('kp="20"', 'kp="30"'))
    st = project.robot_json.stat()
    os.utime(xml, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000_000))  # edited after the build
    code, out = run(capsys, "status", str(project.root), "--json")
    doc = json.loads(out)
    assert doc["assets"] == "stale" and doc["newer_sources"] == ["arm.xml"]
    code, out = run(capsys, "status", str(project.root))
    assert "newer than robot.json: arm.xml" in out
    code, out = run(capsys, "status", str(biped[0].root), "--json")
    doc = json.loads(out)
    assert {p["spec"]: p["items"] for p in doc["placeholders"]} == {"actuators": ["torque_limit", "gear_backlash"], "bus": ["node_ids"], "imu": ["mount_rotation"]}
    code, out = run(capsys, "status", str(biped[0].root))
    assert "placeholder  bus" in out
