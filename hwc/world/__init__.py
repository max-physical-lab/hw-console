"""The world library: scenes (floor, sky, lights, props) and procedural textures every robot project can pick from.

A project keeps its robot, its home pose and its operating needs; the world it stands in comes from here.
`hwc.world.write_scene(name, robot_xml, out_xml)`; `hwc.world.scene_names()`.
"""

from hwc.world.library import SCENES
from hwc.world.mjcf import needed_textures, scene_names, scene_xml, write_scene

__all__ = ["SCENES", "needed_textures", "scene_names", "scene_xml", "write_scene"]
