"""A toy machine (two axes, or as many as its table has) served by `hwc.serve.app`: what a machine writes over hwc.serve.machine and hwc.client.

Its rows are tests/toy_verbs; here are the handlers, the session (a `Live`), and its client and command line."""

from __future__ import annotations

import threading
import time
from pathlib import Path

from hwc.client.api import Client
from hwc.client.cli import Cli
from hwc.serve.control.hold import Holds
from hwc.serve.control.lease import LEASE_RENEW_S, Lease, driver, lease_frame
from hwc.serve.gate import Gate
from hwc.serve.inbox import Waiting
from hwc.serve.machine.live import Live
from hwc.serve.refused import Refused
from tests.control_box import WORDS
from tests.toy_verbs import TABLE, names

KIND = "emu"
TICK = 0.01  # s
STEP = 1.0  # degrees an axis turns in a tick at speed 1


def holds_at(state_dir: Path) -> Holds:
    return Holds(lambda: state_dir, "TOY_HOLD", WORDS)


# ---- the handlers: (live, page, msg), ValueError: refused ----
def power(live, page, msg) -> None:
    live.powered.append(msg["action"])
    live.power = {"enable": "on", "release": "off", "stop": "stopped"}[msg["action"]]
    if msg["action"] != "enable":
        live.target = list(live.q)


def move(live, page, msg) -> None:
    if live.power != "on":
        raise Refused("move: the motors are off: power enable first")
    live.started_by, live.speed = page, msg.get("speed", 1.0)
    live.target = [float(msg[n]) for n in live.axes]


def pose(live, page, msg) -> None:
    live._out({"type": "pose", "to": page, "id": msg.get("id"), "ok": True, "data": {"q": list(live.q)}})


HANDLERS = {"power": power, "move": move, "pose": pose}


class ToyHub(Live):
    """The lease's table is the one it serves (tests/toy_verbs.table), with as many axes."""

    handlers = HANDLERS
    restops_after_enable = False

    def __init__(self, emit, lease: Lease):
        assert lease.table is not None and lease.table.axes is not None
        axes = lease.table.axes.count
        self.axes = names(axes)
        self.q, self.target, self.speed = [0.0] * axes, [0.0] * axes, 1.0
        self.power, self.pinned = "off", None
        self.powered: list[str] = []  # the power actions run, in order
        self.refusals: list[str] = []
        self.stuck = threading.Event()  # set: the command thread takes nothing (a slow command ahead of the queue)
        super().__init__(
            emit,
            lease,
            lease.table.policy_for(KIND),
            kind=KIND,
            gate=Gate(watched=False),
            waiting=Waiting(5.0, lease.table.only_ends),
            frame_hz=1 / TICK,
        )

    def greeting(self) -> dict:
        return {"type": "hello", "machine": f"{KIND}:toy", "verbs": self.table.hello_verbs(KIND), "leaseRenewS": LEASE_RENEW_S / 10}

    def refused(self, msg, why, page, code=None) -> dict:
        self.refusals.append(why)
        return super().refused(msg, why, page, code)

    def run_queued(self) -> None:
        if not self.stuck.is_set():
            super().run_queued()

    def frame(self) -> dict:
        step = STEP * self.speed
        self.q = [q + max(-step, min(step, t - q)) for q, t in zip(self.q, self.target, strict=True)]
        return {"type": "frame", "t": time.monotonic(), "q": list(self.q), "moving": self.q != self.target, "driver": driver(self),
                "lease": lease_frame(self), "host": {"power": {"state": self.power, "fault": None}}}

    def watch(self) -> None:
        if self.leader_gone() and self.q != self.target:
            self.end_motion("the page that started it no longer leads", lambda page: False)

    def hold(self, why: str | None = None) -> None:
        self.target = list(self.q)

    def end_motion(self, why: str, keep) -> None:
        if not keep(self.started_by):
            self.hold(why)

    def pin_hold(self, why: str) -> None:
        self.pinned = why

    def unpin_hold(self, why: str) -> None:
        if self.pinned == why:
            self.pinned = None


class ToyClient(Client):
    holds: Holds

    def ws_url(self, url: str) -> str:
        return self.holds.ws_url(url.replace("http", "ws", 1))

    def busy(self, frame: dict) -> bool:
        return frame["moving"]


class ToyCli(Cli):
    prog = "toy"
    verbs = TABLE

    def client(self, url: str, timeout: float, who: str | None) -> ToyClient:
        return ToyClient(url, timeout, who=who)
