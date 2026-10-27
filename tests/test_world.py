# pyright: reportAttributeAccessIssue=false
"""The world library: every scene compiles with a robot included, textures are deterministic, unknown names say what exists."""

from __future__ import annotations

import hashlib

import mujoco
import pytest

from hwc import world
from hwc.world import textures


@pytest.mark.parametrize("name", world.scene_names())
def test_scene_compiles_and_has_a_floor(tmp_path, name):
    (tmp_path / "bot.xml").write_text('<mujoco><worldbody><body name="b" pos="0 0 1"><freejoint/><geom size="0.05"/></body></worldbody></mujoco>')
    out = world.write_scene(name, "bot.xml", tmp_path / "scene.xml")
    model = mujoco.MjModel.from_xml_path(str(out))
    assert mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, "floor") >= 0
    assert {p.stem for p in (tmp_path / "tex").glob("*.png")} == world.needed_textures(name)


def test_textures_are_deterministic_and_independent(tmp_path):
    textures.write(["oak", "studio"], tmp_path / "a")
    textures.write(["studio"], tmp_path / "b")
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    assert digest(tmp_path / "a" / "studio.png") == digest(tmp_path / "b" / "studio.png")


def test_unknown_names_say_what_exists():
    with pytest.raises(KeyError, match="studio"):
        world.scene_xml("nope", "bot.xml")
    with pytest.raises(KeyError, match="oak"):
        textures.write(["nope"], __import__("pathlib").Path("/nonexistent"))


def test_a_project_can_set_the_floor_friction_and_a_prop_can_be_a_free_body(tmp_path):
    (tmp_path / "bot.xml").write_text('<mujoco><worldbody><body name="b" pos="0 0 1"><freejoint/><geom size="0.05"/></body></worldbody></mujoco>')
    out = world.write_scene("studio", "bot.xml", tmp_path / "scene.xml", friction="1 0.005 0.0001")
    model = mujoco.MjModel.from_xml_path(str(out))
    floor = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, "floor")
    assert list(model.geom_friction[floor]) == [1, 0.005, 0.0001]
    ball = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_BODY, "ball")
    assert ball >= 0 and model.body_mass[ball] > 0 and model.nq == 14  # two free joints: the robot's and the ball's


def test_world_cli_lists_and_writes(tmp_path, capsys):
    from hwc.cli import main

    assert main(["world", "list"]) == 0
    assert "pitch" in capsys.readouterr().out
    (tmp_path / "bot.xml").write_text('<mujoco><worldbody><body name="b" pos="0 0 1"><freejoint/><geom size="0.05"/></body></worldbody></mujoco>')
    assert main(["world", "write", "pitch", "bot.xml", str(tmp_path / "s.xml")]) == 0
    assert mujoco.MjModel.from_xml_path(str(tmp_path / "s.xml")).ngeom >= 9
    assert main(["world", "write", "nope", "bot.xml", str(tmp_path / "x.xml")]) == 1
