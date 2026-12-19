"""The smallest `hwc.serve.app.Session`: a toy robot's MuJoCo scene (hwc.mj) on a thread, speaking hwc/1.

It is the reference for a consumer's session and the fixture of tests/test_serve_app.py: a gate that parks the thread while no
page watches or the user paused, an inbox (the HWC policy) drained between steps, frames at `frame_hz`, a fresh hello to the
page that asked for another scene. Joint targets are applied as positions (a puppet: no actuators), enough to see them move."""

# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mj.py)
from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

import mujoco

from hwc import wire
from hwc.mj import Scene
from hwc.project import Project
from hwc.serve.gate import Gate
from hwc.serve.inbox import Inbox, refusal

MAX_K = 4.0


class ToySession:
    def __init__(self, project: Project, robot: dict, emit: Callable[[dict], None]):
        self.project, self.robot, self._out = project, robot, emit
        self.scene = self._load("default")
        self.name, self.mode, self.k, self.power = "default", project.modes[0], 1.0, "on"
        self.inbox, self.gate = Inbox(), Gate(watched=False)
        self.still: dict | None = None
        self.fatal = False
        self.taken = 0
        self._stop = threading.Event()
        self.thread = threading.Thread(target=self._run, name="toy", daemon=True)

    def _load(self, name: str) -> Scene:
        return Scene(self.project, name)

    # ---- the server's side ----
    def hello(self, to: int | None = None) -> dict:
        msg = wire.hello(self.robot, rate=self.project.rate, mode=self.mode, modes=self.project.modes, scene=self.name,
                         power=self.power, paused=self.gate.paused, k=self.k)
        return msg if to is None else msg | {"to": to}

    def command(self, msg: Any, page: int) -> bool:
        if not isinstance(msg, dict) or not isinstance(msg.get("type"), str):
            self._out(refusal(msg, "a command is a JSON object with a string type", page))
            return False
        if msg["type"] == "pause":  # acted at once: the thread may be parked
            if not isinstance(msg.get("on"), bool):
                self._out(refusal(msg, "pause: on is true or false", page))
                return False
            self.gate.pause(msg["on"])
            return True
        for p, m, why in self.inbox.put(page, msg):
            self._out(refusal(m, why, p))
        self.gate.poke()  # a parked (paused) thread looks at its inbox
        return True

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self._stop.set()
        self.gate.close()
        if self.thread.is_alive():
            self.thread.join()

    # ---- the session thread ----
    def _apply(self, page: int, msg: dict) -> None:
        kind = msg["type"]
        try:
            if kind == "targets":
                problems = wire.check_targets(msg, self.robot)
                if problems:
                    raise ValueError("; ".join(f"{p.where}: {p.message}" for p in problems))
                q = self.scene.q()
                for n, v in (msg["q"].items() if isinstance(msg["q"], dict) else zip(self.scene.names, msg["q"], strict=True)):
                    idx = self.scene.names.index(n)
                    q[idx] = wire.joint_values([v], [self.scene.joint_types[idx]], to_wire=False)[0]
                self.scene.set_q(q)
            elif kind == "reset":
                self.scene.reset()
            elif kind == "scene":
                if msg["scene"] not in self.project.scenes:
                    raise ValueError(f"{msg['scene']!r} is not a scene. Scenes: {', '.join(self.project.scenes)}")
                self.scene, self.name = self._load(msg["scene"]), msg["scene"]
                self._out(self.hello(to=page))  # the page redraws from a fresh hello
            elif kind == "mode":
                modes: list[Any] = list(self.project.modes)
                if msg.get("mode") not in [m["name"] if isinstance(m, dict) else m for m in modes]:
                    raise ValueError(f"mode {msg.get('mode')!r}: one of {modes}")
                self.mode = msg["mode"]
            elif kind == "timescale":
                self.k = min(max(float(msg["k"]), 0.01), MAX_K)
            elif kind == "power":
                self.power = {"enable": "on", "stop": "stopped", "release": "off", "clear": "on"}[msg["action"]]
            else:
                raise ValueError(f"unknown command {kind!r}")
        except (ValueError, KeyError, TypeError) as e:
            self._out(refusal(msg, str(e), page))

    def _frame(self) -> dict:
        return self.scene.frame(time.monotonic(), mode=self.mode, paused=self.gate.paused, k=self.k, rt=self.k)

    def _run(self) -> None:
        dt = 1 / self.project.rate["frame_hz"]
        while not self._stop.is_set():
            if not self.gate.open:
                v = self.gate.version
                self._drain()
                if self.gate.paused:
                    self.still = self._frame()
                    self._out(self.still)
                self.gate.wait(v)
                self.still = None
                continue
            self._drain()
            self.scene.data.time += dt * self.k  # a kinematic puppet: time passes, the targets stay where they were put
            mujoco.mj_forward(self.scene.model, self.scene.data)
            self._out(self._frame())
            time.sleep(dt)

    def _drain(self) -> None:
        while not self.inbox.empty():
            self._apply(*self.inbox.get())
