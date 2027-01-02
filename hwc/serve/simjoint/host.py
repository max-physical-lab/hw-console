"""The session: hwc.serve.machine.live.Live over a `Plant`. A thread steps the plant in real time under the current mode
(Hold, Follow, Stream of hwc.serve.machine.modes); the commands only change the mode. A subclass adds verbs (its own rows
beside `rows`, its handlers in `handlers`), takes cues of a script (`cue`), adds frame fields (`extras`) or shapes the
set-point (`setpoint`)."""

from __future__ import annotations

import math
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

from hwc import wire
from hwc.serve.control.hold import HoldWords, Holds
from hwc.serve.control.lease import LEASE_RENEW_S, Lease, driver, lease_frame
from hwc.serve.gate import Gate
from hwc.serve.inbox import Waiting
from hwc.serve.lifecycle import fatal_exit
from hwc.serve.machine.end import SessionEnd
from hwc.serve.machine.live import Live
from hwc.serve.machine.modes import Follow, Hold, Stream
from hwc.serve.refused import Refused, is_number
from hwc.serve import qos
from hwc.serve.simjoint.motion import Joint, Track, move_path, script_path
from hwc.serve.simjoint.plant import Plant
from hwc.serve.simjoint.record import Recorder
from hwc.serve.verbs import CONTROL_ROWS, EMU, Verb, args
from hwc.serve.verbtable import VerbTable

IDLE_S = 0.2  # s between looks when nobody watches and the machine is at rest
POWER_WORDS = {"already_on": "Already on", "already_off": "Already off", "nothing_to_clear": "Nothing to clear"}
WORDS = HoldWords(queue="wait for it", wider="a full hold", again=lambda h: f"take a new one, not {h}",
                  ran_out="a hold ran out", connects="the holder's client does")


def rows(joints: Sequence[Joint], scripts: Mapping[str, Any] | None = None) -> tuple[Verb, ...]:
    """The verbs of every joint machine; a machine's own rows are added to these."""
    unit = " ".join(j.name for j in joints)
    extra = (Verb("script", drives=True, scope="motion", power="on", args=args("name:str@"), cli="script NAME",
                  widget="script.run", summary=f"run a script: {', '.join(scripts)}"),) if scripts else ()
    return (
        *CONTROL_ROWS,
        Verb("power", "enable", drives=True, scope="motion", cli="power enable", widget="power.enable",
             summary="hold where it is with the motors on"),
        Verb("power", "clear", drives=True, scope="motion", cli="power clear", widget="power.clear", summary="clear a safety stop"),
        Verb("power", "release", drives=True, scope="bench", only_ends=("*",), power="on", cli="power release",
             widget="power.release", summary="motors off: the machine sags"),
        Verb("power", "stop", lease="free", scope="motion", urgent=True, stop=True, stop_now=True, paused_ok=True, drives=True,
             cli="power stop", widget="power.stop", summary="stop and hold"),
        Verb("park", drives=True, scope="motion", power="on", cli="park", widget="park", summary="go to the rest pose, then let go"),
        Verb("move", drives=True, scope="motion", power="on", args=args("target:vec secs?:num[0,60]"), cli="move TARGET",
             widget="move.go", summary=f"go to {unit} along a smooth path"),
        Verb("stream", drives=True, coalesced=True, scope="motion", power="on", args=args("target:vec"), cli="stream TARGET",
             summary=f"steer {unit} to a target that keeps changing"),
        Verb("reset", drives=True, scope="bench", cli="reset", widget="reset", summary="put the simulation back at its start"),
        Verb("pause", drives=False, pausing=True, paused_ok=True, scope="motion", args=args("on:bool@"), cli="pause ON",
             summary="freeze or resume the simulation"),
        Verb("timescale", drives=False, paused_ok=True, scope="motion", args=args("k:num[0.1,4]@"), cli="timescale K",
             summary="simulated seconds per second"),
        Verb("record", drives=False, paused_ok=True, scope="motion", args=args("on:bool@"), cli="record ON",
             widget="record", summary="record the frames into a run"),
        *extra,
    )


def _target(live: "SimJoints", msg: dict) -> list[float]:
    target, n = msg.get("target"), len(live.joints)
    if not isinstance(target, list) or len(target) != n or not all(is_number(v) and math.isfinite(v) for v in target):
        raise ValueError(f"{msg['type']}: target is {n} finite numbers ({' '.join(j.name for j in live.joints)})")
    for joint, v in zip(live.joints, target, strict=True):
        if not joint.lo <= v <= joint.hi:
            raise ValueError(f"{msg['type']}: {joint.name} {joint.lo:g}..{joint.hi:g}, not {v:g}")
    return [float(v) for v in target]


def _must_be_on(live: "SimJoints") -> None:
    if live.power != "on":
        raise Refused(f"motors_off: press Enable first (the machine is {live.power})")


def power(live: "SimJoints", page: Any, msg: dict) -> None:
    action = msg["action"]
    with live.lock:
        if action == "enable":
            live.plant.power(True)
            live.hold_here()
            live.power = "on"
        elif action == "release":
            live.plant.power(False)
            live.hold_here()
            live.power = "off"
        elif action == "stop":
            if live.power == "off":
                return
            live.hold_here()
            live.power = "stopped"
        else:
            raise Refused("nothing_to_clear: no safety stop")


def move(live: "SimJoints", page: Any, msg: dict) -> None:
    target = _target(live, msg)
    with live.lock:
        _must_be_on(live)
        pose, total = move_path(live.joints, live.commanded, target, float(msg.get("secs") or 0.0))
        live.run_path(pose, total, page, "move")


def park(live: "SimJoints", page: Any, msg: dict) -> None:
    with live.lock:
        _must_be_on(live)
        pose, total = move_path(live.joints, live.commanded, [j.park for j in live.joints])
        live.run_path(pose, total, page, "park")


def script(live: "SimJoints", page: Any, msg: dict) -> None:
    name = msg.get("name")
    if name not in live.scripts:
        raise ValueError(f"script: one of {', '.join(live.scripts)}, not {name!r}")
    with live.lock:
        _must_be_on(live)
        pose, total, cues = script_path(live.joints, live.commanded, live.scripts[name])
        live.run_path(pose, total, page, "script", cues=cues, script=name)


def stream(live: "SimJoints", page: Any, msg: dict) -> None:
    target = _target(live, msg)
    with live.lock:
        _must_be_on(live)
        if not isinstance(live.mode, Stream):
            live.end_path()
            live.mode = Stream(Track(live.joints, live.commanded), live.t)
        live.mode.set(target)
        live.started_by = page


def reset(live: "SimJoints", page: Any, msg: dict) -> None:
    with live.lock:
        live.plant.reset()
        live.state = live.plant.read()
        live.plant.power(True)
        live.commanded = live.state["at"].copy()
        live.power = "on"
        live.hold_here()


def pause(live: "SimJoints", page: Any, msg: dict) -> None:
    live.paused = bool(msg.get("on"))


def timescale(live: "SimJoints", page: Any, msg: dict) -> None:
    live.k = float(msg["k"])


def record(live: "SimJoints", page: Any, msg: dict) -> None:
    if live.recorder is None:
        raise ValueError("record: this machine keeps no recordings")
    with live.lock:
        if msg.get("on"):
            live.recorder.start()
        else:
            live.saved = live.recorder.stop(scene=live.scene, meta=live.run_meta())


class SimJoints(Live):
    name = "simjoint"
    handlers = {"power": power, "move": move, "park": park, "script": script, "stream": stream, "reset": reset,
                "pause": pause, "timescale": timescale, "record": record}
    restops_after_enable = False

    def __init__(self, emit: Callable[[dict], None], lease: Lease, *, robot: Mapping[str, Any], joints: Sequence[Joint],
                 plant: Plant, rate: Mapping[str, float], scripts: Mapping[str, Any] | None = None,
                 hello: Mapping[str, Any] | None = None, runs: Path | None = None):
        """`robot`: the parsed robot.json (hello); `joints`: the driven ones; `hello`: fields added to every hello;
        `runs`: where recordings go."""
        self.robot, self.joints, self.plant, self.rate, self.scripts = robot, tuple(joints), plant, dict(rate), dict(scripts or {})
        self.hello_extra = dict(hello or {})
        self.lock = threading.RLock()
        self.power = "on"
        self.paused, self.k, self.scene = False, 1.0, "default"
        self.recorder = None if runs is None else Recorder(runs, self.robot, self.rate["ctrl_hz"])
        self.saved: str | None = None  # the last recording's name
        self.state = plant.read()
        self.commanded = self.state["at"].copy()
        self.mode: Any = Hold(self.commanded)
        self.activity, self.script_name = "idle", None
        self.path_end, self._cues, self._cue_t0 = 0.0, [], 0.0
        self.t = 0.0  # s of the plant's own time
        self.pinned: str | None = None
        assert lease.table is not None
        super().__init__(emit, lease, lease.table.policy_for(EMU), kind=EMU, gate=Gate(watched=False),
                         waiting=Waiting(5.0, lease.table.only_ends), frame_hz=self.rate["frame_hz"])
        self.companions.append(_Stepper(self))

    # ---- the motion, all under `lock` ----
    def hold_here(self) -> None:
        """Stay where the set-point is (off: where the joints are, so that Enable holds the sagged pose)."""
        if self.power == "off":
            self.commanded = self.state["at"].copy()
        self.end_path()
        self.mode = Hold(self.commanded.copy())

    def end_path(self) -> None:
        self.activity, self.script_name, self._cues = "idle", None, []

    def run_path(self, pose, total: float, page: Any, activity: str, *, cues=(), script: str | None = None) -> None:
        self.mode = Follow(pose, total)
        self.activity, self.script_name, self.started_by = activity, script, page
        self.path_end, self._cues, self._cue_t0 = self.t + total, list(cues), self.t

    def setpoint(self, dt: float) -> np.ndarray:
        """What the plant is asked for at this tick: the mode's pose."""
        return np.asarray(self.mode.pose(self.t, self), float)

    def tick(self, dt: float) -> None:
        with self.lock:
            if self.paused:
                return
            self.t += dt
            while self._cues and self.t - self._cue_t0 >= self._cues[0][0]:
                self.cue(self._cues.pop(0)[1])
            self.commanded = self.setpoint(dt)
            self.plant.step(dt, self.commanded)
            self.state = self.plant.read()
            if self.recorder is not None and self.recorder.on:
                self.recorder.add(self.t, self.state, self.record_extra())
            if self.activity != "idle" and self.t >= self.path_end:
                parked = self.activity == "park"
                self.end_path()
                if parked:
                    self.plant.power(False)
                    self.power = "off"
                    self.hold_here()

    def cue(self, values: Mapping[str, float]) -> None:
        """A script's non-joint values at their segment's start."""

    def extras(self) -> dict[str, Any]:
        """A machine's own frame fields."""
        return {}

    def record_extra(self) -> dict[str, Any]:
        """A machine's own per-frame values in a recording (a prop's pose)."""
        return {}

    def run_meta(self) -> dict[str, Any]:
        """A machine's own facts of a recording."""
        return {}

    def busy(self) -> bool:
        return self.activity != "idle" or (isinstance(self.mode, Stream) and self.mode.filter.moving())

    # ---- what Live asks of a machine ----
    def session_end(self) -> SessionEnd:
        return SessionEnd(self, lambda: fatal_exit)

    def greeting(self) -> dict:
        return wire.hello(
            self.robot, rate=self.rate, mode="idle", modes=["idle"], power=self.power, kind="sim",
            machine=f"sim:{self.robot['id']}", verbs=self.table.hello_verbs(EMU), leaseRenewS=LEASE_RENEW_S,
            powerWords=POWER_WORDS, scripts=list(self.scripts),
            driven=[{"name": j.name, "label": j.label or j.name, "min": j.lo, "max": j.hi, "park": j.park}
                    for j in self.joints], **self.hello_extra)

    def frame(self) -> dict:
        with self.lock:
            state, mode = self.state, self.mode
            stream_state = mode.state(self.t) if isinstance(mode, Stream) else None
            target, power = self.commanded.tolist(), self.power
            activity, name, extras = self.activity, self.script_name, self.extras()
        fields = {k: v for k, v in state.items() if k not in ("q", "at", "base")}
        frame = {
            "type": "frame", "t": round(self.t, 4), "w": round(time.monotonic(), 3), "q": state["q"], "mode": "idle",
            "paused": self.paused, "k": self.k, "power": "on" if power == "on" else "off", "machine": {"link": "connected"},
            "host": {"qTarget": [round(v, 5) for v in target], "activity": activity, "script": name,
                     "power": {"state": power, "drives": ["off" if power == "off" else "on"] * len(self.joints), "fault": None}},
            "power_can": {"enable": "already_on" if power == "on" else None, "clear": "nothing_to_clear",
                          "release": "already_off" if power == "off" else None},
            "driver": driver(self), "lease": lease_frame(self), "recording": bool(self.recorder and self.recorder.on),
            "saved": self.saved, **fields, **extras,
        }
        if "base" in state:
            frame["base"] = state["base"]
        if stream_state is not None:
            frame["stream"] = stream_state
        return frame

    def watch(self) -> None:
        if self.leader_gone() and self.busy():
            self.started_by = None
            self.hold("the page that steered no longer leads")

    def hold(self, why: str | None = None) -> None:
        with self.lock:
            self.hold_here()

    def end_motion(self, why: str, keep: Callable[[int | None], bool]) -> None:
        if not keep(self.started_by):
            self.started_by = None
            self.hold(why)

    def pin_hold(self, why: str) -> None:
        self.pinned = why

    def unpin_hold(self, why: str) -> None:
        if self.pinned == why:
            self.pinned = None


class _Stepper:
    """The plant's thread: real time at the control rate, asleep while nobody watches a machine at rest."""

    def __init__(self, live: SimJoints):
        self.live, self._end = live, threading.Event()
        self.thread = threading.Thread(target=live.end.guarded(self._run, "plant"), name="simjoint-plant", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> bool:
        self._end.set()
        if self.thread.is_alive():
            self.thread.join(2.0)
        return not self.thread.is_alive()

    def _run(self) -> None:
        qos.interactive()
        live, dt = self.live, 1.0 / self.live.rate["ctrl_hz"]
        next_at = time.monotonic()
        while not self._end.is_set():
            if not live.gate.watched and not live.busy():
                self._end.wait(IDLE_S)
                next_at = time.monotonic()
                continue
            live.tick(dt)
            next_at += dt / live.k
            delay = next_at - time.monotonic()
            if delay > 0:
                self._end.wait(delay)
            elif delay < -0.25:  # too slow to keep real time: the simulation slows rather than bursting
                next_at = time.monotonic()


def holds(state_dir: Callable, env: str) -> Holds:
    return Holds(state_dir, env, WORDS)


def table(joints: Sequence[Joint], scripts: Mapping[str, Any] | None = None, extra: Sequence[Verb] = ()) -> VerbTable:
    return VerbTable((*rows(joints, scripts), *extra))
