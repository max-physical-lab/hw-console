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
