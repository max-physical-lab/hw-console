"""A simulated joint machine over hwc.serve.machine: a plant steps position-driven joints, the shared command layer
(lease, hold, Stop, queue) says who may move them. `SimJoints` is the session, `MujocoPlant` the default plant,
`rows`/`build` the verbs and the server. A machine subclasses `SimJoints` to add verbs, cues or its own set-point."""

from __future__ import annotations

from hwc.serve.simjoint.motion import Joint, Track, move_path, script_path

__all__ = ["Joint", "Track", "move_path", "script_path"]
