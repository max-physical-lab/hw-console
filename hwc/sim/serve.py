"""The server of a machine with nothing special: hwc.serve.simjoint on the scene and joints `hwc build` made."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from hwc.mj import Scene
from hwc.project import ConfigError, load_project
from hwc.schemas import Problem
from hwc.serve import WEB
from hwc.serve.lifecycle import serve_with_signals
from hwc.serve.control.lease import Lease
from hwc.serve.simjoint import Joint
from hwc.serve.simjoint.app import make_sim_app
from hwc.serve.simjoint.host import SimJoints
from hwc.serve.simjoint.plant import MujocoPlant


def joints_of(facts: dict) -> tuple[Joint, ...]:
    """The command layer's joints from <assets>/sim/machine.json."""
    return tuple(Joint(j["name"], j["lo"], j["hi"], j["vmax"], j["amax"], park=j["park"], label=j["label"]) for j in facts["joints"])


def serve(root: Path, *, port: int | None, bind: str | None, state_dir: Path | None, check: bool) -> None:
    """Port, bind and state directory default to ops.json's `sim` service."""
    project = load_project(root)
    made, ops_file = project.assets / "sim" / "machine.json", project.root / "deploy" / "ops.json"
    if not made.is_file() or not project.robot_json.is_file():
        raise ConfigError(str(made), [Problem("assets", "the machine is not built", f"hwc build {project.root}")])
    facts = json.loads(made.read_text())
    ops = json.loads(ops_file.read_text()) if ops_file.is_file() else {}
    service = ops.get("services", {}).get("sim", {})
    port = port or service.get("port", 8790)
    bind = bind or "127.0.0.1"
    state = (state_dir or Path(ops.get("state_dir", f"~/{project.id}-state")) / service.get("state_subdir", "sim")).expanduser()
    joints = joints_of(facts)

    def build(emit: Callable[[dict], None], lease: Lease) -> SimJoints:
        scene = Scene(project)
        return SimJoints(emit, lease, robot=json.loads(project.robot_json.read_text()), joints=joints,
                         plant=MujocoPlant(scene, [j.name for j in joints]), rate=project.rate, runs=state / "runs",
                         hello={"note": facts["note"]} if facts["note"] else None)

    own: Any = project.root / "web"
    app = make_sim_app(project.root, build=build, joints=joints, ops=ops, port=port, bind=bind, state_dir=state,
                       web_dir=own if (own / "control.html").is_file() else WEB / "operator" / "machine")
    if not check:
        serve_with_signals(app, bind, port)
