"""The scene library: SCENES[name] is plain data (floor, sky, materials, textures, props, lights); see hwc.world.mjcf for the fields."""

from __future__ import annotations

from . import course, desk, garden, maze, pitch, studio

SCENES: dict[str, dict] = {"studio": studio.SCENE, "desk": desk.SCENE, "garden": garden.SCENE, "pitch": pitch.SCENE, "course": course.SCENE, "maze": maze.SCENE}
