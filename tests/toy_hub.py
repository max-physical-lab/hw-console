"""A two-axis machine served by `hwc.serve.app`: what a machine writes over hwc.serve.control and hwc.client, and nothing of a real one.

Its rows are tests/toy_verbs.TABLE; here are the handlers, the session (the `Session` of the app and the `Machine` of the control layer), and its
client and command line."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

from hwc.client.api import Client
from hwc.client.cli import Cli
from hwc.serve.control import admission, bench, machine, reads
from hwc.serve.control.hold import Holds
from hwc.serve.control.lease import LEASE_RENEW_S, Lease, driver, gives_lease, lease_frame
from hwc.serve.control.stops import StopAdmission
from hwc.serve.control.work import Work
from hwc.serve.gate import Gate
from hwc.serve.inbox import Inbox, Waiting
from hwc.serve.refused import Refused
from tests.control_box import WORDS
from tests.toy_verbs import AXES, TABLE

KIND = "emu"
TICK = 0.01  # s
STEP = 1.0  # degrees an axis turns in a tick at speed 1


def holds_at(state_dir: Path) -> Holds:
    return Holds(lambda: state_dir, "TOY_HOLD", WORDS)


# ---- the handlers: (live, page, msg), ValueError: refused ----
def power(live, page, msg) -> None:
    live.power = {"enable": "on", "release": "off", "stop": "stopped"}[msg["action"]]
    if msg["action"] != "enable":
        live.target = list(live.q)


def move(live, page, msg) -> None:
    if live.power != "on":
        raise Refused("move: the motors are off: power enable first")
    live.started_by, live.speed = page, msg.get("speed", 1.0)
    live.target = [float(msg["pan"]), float(msg["tilt"])]


def pose(live, page, msg) -> None:
    live._out({"type": "pose", "to": page, "id": msg.get("id"), "ok": True, "data": {"q": list(live.q)}})


HANDLERS = {"power": power, "move": move, "pose": pose}


class ToyHub:
    def __init__(self, emit, lease: Lease):
        self._out = emit
        self.lease, self.policy = lease, TABLE.policy_for(KIND)
        self.gate, self.thread = Gate(watched=False), threading.Thread(target=self._run, daemon=True)
        self.still: dict | None = None
        self.fatal = False
        self.q, self.target, self.speed = [0.0] * AXES.count, [0.0] * AXES.count, 1.0
        self.power, self.started_by, self.pinned = "off", None, None
        self.refused: list[str] = []
        self.stuck = threading.Event()  # set: the command thread takes nothing (a slow command ahead of the queue)
        self.inbox, self.waiting = Inbox(self.policy), Waiting(5.0, TABLE.only_ends)
        self.stops = StopAdmission(
            run=lambda msg: self.run_command(None, msg),
            answer=lambda p, m, why: self._refuse(p, m, why),
            start=lambda fn: threading.Thread(target=fn, daemon=True).start(),
            complete=self._stopped,
        )
        self._given = threading.local()
        self._done: set[int] = set()  # Stops run on their own thread that still wait in the inbox
        self._end = threading.Event()
        machine.check(self)

    # ---- hwc.serve.app.Session ----
    def hello(self) -> dict:
        return {"type": "hello", "machine": f"{KIND}:toy", "verbs": TABLE.hello_verbs(KIND), "leaseRenewS": LEASE_RENEW_S / 10}

    def command(self, msg: Any, page: int) -> bool:
        verdict = admission.admit_common(self, msg, page, KIND)
        if verdict is not None:
            return bool(verdict)
        if reads.offload(self, msg, page):
            return True
        key, kind = id(msg), self.policy.key(msg)
        stop = kind in self.policy.stop_now
        if why := self.stops.admit(key, kind, stop, msg, self.policy.drives):
            self._refuse(page, msg, why)
            return False
        epoch = self.stops.take_admitted(key)
        if stop:
            self._done.add(key)
        elif why := self.inbox.full(page, msg):
            self._refuse(page, msg, why)
            return False
        else:
            admission.stamp(self, msg, page, epoch)
        self.waiting.queued(msg)
        for p, m, why in self.inbox.put(page, msg):
            self.waiting.forget(m)
            self._refuse(p, m, why)
        if stop:
            self.stops.submit_stop(kind, page, msg)
        return gives_lease(self, msg, page)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self._end.set()
        self.gate.close()
        self.thread.join(3.0)

    # ---- hwc.serve.control.machine.Machine ----
    @property
    def work(self) -> Work:
        return getattr(self._given, "work", None) or Work(self.stops)

    def run_command(self, page, msg) -> str | None:
        self._given.work = msg.pop(admission.WORK, None)
        try:
            admission.check_run(self, msg, page)
            handler = TABLE.handler_for(HANDLERS, msg)
            assert handler is not None, msg
            handler(self, page, msg)
            return None
        except ValueError as e:
            if page is not None:
                self._refuse(page, msg, str(e))
            return str(e)
        finally:
            self._given.work = None
            reads.ran(self, page, msg)

    def hold(self, why: str) -> None:
        self.target = list(self.q)

    def end_motion(self, why: str, keep) -> None:
        if not keep(self.started_by):
            self.target = list(self.q)

    def pin_hold(self, why: str) -> None:
        self.pinned = why

    def unpin_hold(self, why: str) -> None:
        if self.pinned == why:
            self.pinned = None

    # ---- its own ----
    def _refuse(self, page, msg, why: str) -> None:
        self.refused.append(why)
        self._out(TABLE.refusal(msg, why, page, KIND))

    def _stopped(self, page, msg) -> None:
        self._out({"type": "power", "action": "stop", "to": page, "ok": True, "data": {}, "id": msg.get("id"), "ask": msg.get("ask")})

    def _frame(self) -> dict:
        return {"type": "frame", "t": time.monotonic(), "q": list(self.q), "moving": self.q != self.target, "driver": driver(self),
                "lease": lease_frame(self), "host": {"power": {"state": self.power, "fault": None}}}

    def _run(self) -> None:
        while not self._end.wait(TICK):
            while not (self.stuck.is_set() or self.inbox.empty()):
                page, msg = self.inbox.get()
                late = self.waiting.refusal(msg, self.policy)
                if id(msg) in self._done:
                    self._done.discard(id(msg))
                elif late:
                    self._refuse(page, msg, late)
                else:
                    self.run_command(page, msg)
            bench.watch_hold(self)
            step = STEP * self.speed
            self.q = [q + max(-step, min(step, t - q)) for q, t in zip(self.q, self.target, strict=True)]
            self._out(self._frame())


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
