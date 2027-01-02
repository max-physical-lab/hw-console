"""A script's or an agent's end of a hub: a /ws client of `hwc.serve.app` with a plain synchronous API (the command line over it: hwc.client.cli).

The server's one process owns the machine; this is one more page of it: everyone watches, and the hub's lease (hwc.serve.control)
says who commands. `claim()` takes the lease and renews it every hello.leaseRenewS (it lapses after 5 s of silence); a command is
refused with `Refused` (its words are the server's) unless this client leads or nobody does. Stop never claims (every page's). A success
has no reply on the wire, so a command waits for what it is for (`power` its state; the others a short settle for a refusal) and raises
`Refused` when one comes. This client connects as `role=agent` (hwc.serve.control).

The socket is read by a thread of its own (an asyncio loop): `frame()` is the latest one, `wait()` and `wait_for()` look at the frames
as they come, and a fatal error from the server (its host died) raises in whatever is waiting.

A machine's client subclasses `Client`: its commands, the messages its hub sends beside frames (`_heard`), what is a motion (`busy`)."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import threading
import time
from collections.abc import Callable
from typing import Any, Self, cast

import aiohttp

from hwc.ops import jsonlog
from hwc.serve.refused import Refused

from .powerwait import answered, left_of, stop_answered

RENEW = 1.0  # s between claims that keep the lease, when the hello does not say (hello.leaseRenewS)
JOB_POLL_S = 0.1  # s between asks of a running job's record (the watchdog writes its end within one 50 ms pass)
KEEPALIVE = 1.0  # s between this client's unsolicited pongs: the hub counts any received frame as a sign of life (aiohttp: a received
# chunk resets its ping timer and cancels the pending pong deadline), and ignores a pong (no reply). The hub pings after 10 s of silence
# (hwc.serve.app.HEARTBEAT), so 1 s is a tenth of that: a live client is never pinged, and a relayed link's late pong never closes it
SETTLE = 0.7  # s a command waits for a refusal when nothing else says it went (a power action's REPLY_TIMEOUT is 0.5)
POWER_S = 5.0  # s: how long a power action may take to show
EXPECT = {"enable": "on", "stop": "stopped"}  # the machine state a power action ends in


def saved_as(refusal: str) -> str | None:
    """The name a refused `routines save` says this compiled routine is already under (hwc.serve.routines.store), else None."""
    m = re.search(r"already saved as '([^']+)'", refusal)
    return None if m is None else m.group(1)


class Client:
    power_wait: dict[str, float] = {}  # the power actions that may take longer than POWER_S: action -> s

    def __init__(self, url: str, timeout: float = 30.0, who: str | None = None):
        self.url = url  # (the hub's address as asked: its HTTP routes are beside the socket)
        self._state(who)
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="hwc-client", daemon=True)
        self._thread.start()
        try:
            self._call(self._connect(self.ws_url(url)), timeout)
            if not self.wait_until(lambda: self.hello_msg is not None, timeout, "the server's hello"):
                raise TimeoutError(f"no hello from {url} within {timeout:g} s")
        except BaseException:
            self.close()
            raise

    def ws_url(self, url: str) -> str:
        """The hub's socket for an agent (a machine with a hold names its holder here: hwc.serve.control.hold Holds.ws_url)."""
        return url.replace("http", "ws", 1).rstrip("/") + "/ws?role=agent"

    def _state(self, who: str | None) -> None:
        """What a message and a wait read, before any socket."""
        self._cv = threading.Condition()
        self.hello_msg: dict | None = None
        self.you: int | None = None
        self.fatal: str | None = None
        self.lost: str | None = None  # why the lease is gone (renewal refused), once it is
        self._frame: dict | None = None
        self._session: Any = None  # the aiohttp session, opened by connect
        self._ws: Any = None  # the websocket, opened by connect
        self._seq = 0
        self._refused: list[dict] = []
        self.planned: list[dict] = []  # the server's `planned` messages (hwc.serve.machine.jobs)
        self.answers: dict[str, dict] = {}  # a verb's own reply by the id it was sent with
        self.stirred = 0.0  # monotonic s of the server's last word of work under way (`_stir`): `wait_until(stir=True)`
        self._ids = 0
        self.who = who  # what a claim calls this client (shown to the pages, never trusted)
        self.doing = ""  # what it is claiming for, its name when `who` is not given (`claim_for`)
        self._closed = False
        self._renewing = None
        self._reader = None  # the read task (_read), once connected
        self._keeper = None  # the keepalive task (_keep), once connected

    @classmethod
    def offline(cls):
        """-> a client with no socket and no thread: it takes the server's words (`hear`) and waits on them (`wait_until`), for a test of that."""
        c = cls.__new__(cls)
        c._state(None)
        return c

    # ---- the socket ----
    def _call(self, coro, timeout: float = 5.0):
        return asyncio.run_coroutine_threadsafe(coro, self._loop).result(timeout)

    async def _connect(self, url: str) -> None:
        self._session = aiohttp.ClientSession()
        self._ws = await self._session.ws_connect(url, max_msg_size=0)
        self._reader = asyncio.ensure_future(self._read())
        self._keeper = asyncio.ensure_future(self._keep())

    async def _keep(self) -> None:
        """An unsolicited pong every KEEPALIVE s, while the socket is open (see KEEPALIVE): the hub's silence timer restarts on each."""
        while not self._ws.closed:
            await asyncio.sleep(KEEPALIVE)
            try:
                await self._ws.pong()
            except ConnectionError:  # the socket went: the reader says so
                return

    async def _read(self) -> None:
        try:
            async for m in self._ws:
                if m.type == aiohttp.WSMsgType.TEXT:
                    self.hear(json.loads(m.data))
        finally:
            with self._cv:
                self._closed = True
                self._cv.notify_all()

    def _heard(self, kind: str | None, m: dict) -> bool:
        """A message beside frames and replies (True: taken): a move's plan here, the machine's own in a subclass. Under the lock."""
        if kind != "planned":
            return False
        self.planned.append(m)
        return True

    def hear(self, m: dict) -> None:
        with self._cv:
            kind = m.get("type")
            self._stir(kind, m)
            if kind == "hello":
                self.hello_msg, self.you = m, m.get("you")
            elif kind == "frame":
                self._frame, self._seq = m, self._seq + 1
                self._kept(m)
            elif kind == "refused":
                self._refused.append(m)
            elif not self._heard(kind, m):
                if "ok" in m and isinstance(m.get("id"), str) and m["id"].startswith("cli-"):
                    self.answers[m["id"]] = m
                elif kind == "error" and m.get("fatal"):
                    self.fatal = m.get("message", "fatal")
            self._cv.notify_all()

    def _kept(self, m: dict) -> None:
        """What the machine keeps of a frame beside it being the latest. Under the lock."""

    def _stir(self, kind: str | None, m: dict) -> None:
        """`stirred` by a word of work under way: a verb's progress. Under the lock."""
        if m.get("action") == "progress":
            self.stirred = time.monotonic()

    def wait_until(self, pred: Callable[[], bool], timeout: float, what: str = "", stir: bool = False) -> bool:
        """Until `pred()` (under the lock), True; False after `timeout` s (`stir`: `timeout` s with no word of work under way, `stirred`:
        long work that tells its progress is waited for). A fatal server error or a closed socket raises."""
        t0 = time.monotonic()
        with self._cv:
            while not pred():
                if self.fatal is not None:
                    raise RuntimeError(f"the server's host is gone: {self.fatal}")
                if self._closed:
                    raise ConnectionError(f"the connection closed{f' while waiting for {what}' if what else ''}")
                if (left := (max(t0, self.stirred) if stir else t0) + timeout - time.monotonic()) <= 0:
                    return False
                self._cv.wait(left)
        return True

    # ---- what the machine says ----
    @property
    def job(self) -> str | None:
        """The id of the Move the hub planned last for this client (`job <id>` looks it up, after a restart of the hub too); None: none planned,
        or a dry one."""
        return self.planned[-1].get("job") if self.planned else None

    def plan(self, msg: dict, timeout: float) -> dict:
        """Send a motion the hub plans (a move, a park) and return its plan, the next `planned` message."""
        with self._cv:
            mark = len(self.planned)
        self.command(msg, lambda: len(self.planned) > mark, timeout)
        return self.planned[mark]

    def _job_end(self, job: str, limit: float) -> dict:
        """The job's record once it is not `running`; TimeoutError after `limit` s."""
        end = time.monotonic() + limit
        while True:
            record = cast("dict", self.ask({"type": "job", "job": job}))
            if record["status"] != "running":
                return record
            if time.monotonic() >= end:
                raise TimeoutError(f"the move did not end within {limit:g} s: job {job}'s record still says running")
            time.sleep(JOB_POLL_S)

    def save_routine(self, prefix: str, gen: str, params: dict, timeout: float = 130.0) -> str:
        """Compile generator `gen` with `params` on the hub (the routines verb) and save it as `<prefix>-<its id's first 10>` (a routine is its id:
        the same one already saved, under this name or another, is that name). -> the saved routine's name."""
        got = self.ask({"type": "routines", "action": "compile", "gen": gen, "params": params}, timeout)
        assert isinstance(got, dict)
        name = f"{prefix}-{got['id'][:10]}"
        try:
            self.ask({"type": "routines", "action": "save", "name": name, "compiled": got["id"]}, timeout)
        except Refused as e:
            if (twin := saved_as(str(e))) is not None:
                return twin
            if "is taken" not in str(e):  # (a name that carries the id: taken is this routine)
                raise
        return name

    def hello(self) -> dict:
        if self.hello_msg is None:
            raise ConnectionError("the hub sent no hello")
        return self.hello_msg

    def frame(self, fresh: bool = False, timeout: float = 5.0) -> dict:
        """The latest frame; `fresh`: the next one to come."""
        with self._cv:
            seq = self._seq
        if not self.wait_until(lambda: self._frame is not None and (not fresh or self._seq > seq), timeout, "a frame"):
            raise TimeoutError(f"no frame within {timeout:g} s")
        assert self._frame is not None
        return self._frame

    def wait_for(self, pred: Callable[[dict], bool], timeout: float = 20.0) -> bool:
        """Until `pred(frame)` holds on a frame (the latest one counts); False after `timeout` s."""
        return self.wait_until(lambda: self._frame is not None and pred(self._frame), timeout, "a frame")

    def busy(self, frame: dict) -> bool:
        """A motion is under way on `frame`."""
        return False

    def way_out(self, frame: dict) -> str | None:
        """Who else holds the lease now and the way past it; None while nobody else does."""
        lease = frame.get("lease") or {}
        if (page := lease.get("holder")) in (None, self.you) or not lease.get("ttl"):
            return None
        return f"holder: {lease.get('who') or f'page #{page}'}; its lease lapses {lease['ttl']:g} s after it stops renewing"

    def wait(self, state: str | tuple, timeout: float = 20.0) -> bool:
        """Until the machine's power state is `state` (a name or a tuple of them; `idle`: until nothing moves, `busy`); False after
        `timeout` s."""
        if state == "idle":
            return self.wait_for(lambda f: not self.busy(f), timeout)
        want = (state,) if isinstance(state, str) else state
        return self.wait_for(lambda f: f["host"]["power"]["state"] in want, timeout)

    # ---- what it is told ----
    @property
    def renew(self) -> float:
        """s between the claims that keep the lease (the server's hello.leaseRenewS)."""
        return float((self.hello_msg or {}).get("leaseRenewS", RENEW))

    def _claim_msg(self) -> dict:
        return {"type": "claim", **({"who": who} if (who := self.who or self.doing) else {})}

    def claim(self, timeout: float = 5.0) -> None:
        """Take the lease and keep it (renewed every `renew` s) until `close()`. Refused: another page holds it."""
        self.command(
            self._claim_msg(),
            until=lambda: self._frame is not None and self._frame.get("driver") == self.you,
            timeout=timeout,
        )
        if self._renewing is None:
            self._renewing = asyncio.run_coroutine_threadsafe(self._renew(), self._loop)

    def let_go(self) -> None:
        """Stop renewing the lease: it lapses, and another may claim."""
        if self._renewing is not None:
            self._renewing.cancel()
            self._renewing = None

    def take(self, timeout: float = 5.0) -> None:
        """`claim.take`: a person's takeover: refused to this client where the row is gui_only; here for the tests and the record."""
        self.command(
            {"type": "claim", "action": "take"},
            until=lambda: self._frame is not None and self._frame.get("driver") == self.you,
            timeout=timeout,
        )

    async def _renew(self) -> None:
        while True:
            await asyncio.sleep(self.renew)
            with self._cv:
                mark = len(self._refused)
            await self._ws.send_str(json.dumps(self._claim_msg()))
            await asyncio.sleep(0.3)
            with self._cv:
                if (r := next((m for m in self._refused[mark:] if m.get("re") == "claim"), None)) is not None:
                    self.lost = r.get("message", "the lease is gone")
                    self._cv.notify_all()
                    return

    def needs_lease(self, msg: dict) -> bool:
        """False: a command that is sent even when the lease is lost (a read that takes none: the job journal's)."""
        return msg.get("type") != "job"

    def command(
        self, msg: dict, until: Callable[[], bool] | None = None, timeout: float = 5.0, stir: bool = False
    ) -> None:
        """Send `msg`; `Refused` if the server says no. With `until`: return once it holds (TimeoutError after `timeout` s; `stir`: s with no
        word of work under way, `wait_until`); without, after SETTLE s with no refusal."""
        if self.lost is not None and self.needs_lease(msg):
            raise Refused(f"the lease was lost: {self.lost}", re=msg.get("type"))
        with self._cv:
            mark = len(self._refused)

        def refusal() -> dict | None:
            own_stop = msg.get("type") == "power" and msg.get("action") == "stop" and isinstance(msg.get("ask"), int)
            return next(
                (
                    m
                    for m in self._refused[mark:]
                    if m.get("re") == msg.get("type") and (not own_stop or m.get("ask") == msg["ask"])
                ),
                None,
            )

        self._call(self._ws.send_str(json.dumps(msg)))
        done = self.wait_until(
            lambda: refusal() is not None or (until is not None and until()),
            timeout if until else SETTLE,
            "an answer",
            stir and until is not None,
        )
        with self._cv:
            if (r := refusal()) is not None:
                raise Refused(r.get("message", "refused"), re=r.get("re"), code=r.get("code"), job=r.get("job"))
        if until is not None and not done:
            raise TimeoutError(f"{msg} did not take effect within {timeout:g} s")

    def ask(self, msg: dict, timeout: float = 10.0, *, stir: bool = True) -> object:
        """Send `msg` with an id of its own and wait for its reply (a verb that answers its page) -> the reply's data."""
        with self._cv:
            self._ids += 1
            mid = f"cli-{self._ids}"
            ask = self._ids
        if msg.get("type") == "power" and msg.get("action") == "stop":
            msg = {**msg, "ask": ask}
        self.command({**msg, "id": mid}, until=lambda: mid in self.answers, timeout=timeout, stir=stir)
        with self._cv:
            answer = self.answers.pop(mid)
        return self._reply(answer)

    def _reply(self, answer: dict) -> object:
        """What `ask` returns of a verb's reply."""
        if "data" in answer:
            return answer["data"]
        return {k: x for k, x in answer.items() if k not in ("type", "to", "id", "ok", "action", "rev")}

    def power(self, action: str, timeout: float | None = None, **fields) -> None:
        timeout = self.power_wait.get(action, POWER_S) if timeout is None else timeout
        if action in (
            "enable",
            "release",
        ):  # (a machine still settling refuses both, and `next` says so: "once at rest". The command waits)
            self.wait_for(lambda f: f.get("power_can", {}).get(action) != "moving", timeout)
        if action == "stop" and self.who:  # (a Stop claims nothing: it says who presses it itself)
            fields = {**fields, "who": self.who}
        if action == "stop":
            start = time.monotonic()
            self.ask({"type": "power", "action": "stop", **fields}, timeout=timeout, stir=False)
            if not self.wait_until(
                lambda: self._frame is not None and stop_answered(self._frame),
                max(0.0, timeout - (time.monotonic() - start)),
                "stopped after the board accepted Stop",
            ):
                raise TimeoutError(
                    f"power stop: board accepted it but state did not become stopped within {timeout:g} s"
                )
            return
        state = EXPECT.get(action)
        want = (
            (state, "fault") if action == "enable" else (state,)
        )  # (an Enable that ends in a fault is over: said at once)
        left = left_of(self._frame) if action == "enable" else None  # (an Enable sent from a fault)
        until = None if state is None else (lambda: self._frame is not None and answered(self._frame, want, left))
        self.command({"type": "power", "action": action, **fields}, until, timeout)
        if action == "enable" and self._frame is not None and (now := self._frame["host"]["power"])["state"] == "fault":
            raise Refused(f"enable: the machine faulted: {now['fault']}", re="power")

    def send(self, msg: dict) -> None:
        """Send `msg` as it is and wait for nothing (the tests' raw end; not a CLI command)."""
        self._call(self._ws.send_str(json.dumps(msg)))

    def close(self) -> None:
        if self._loop.is_closed():  # closed already
            return
        if self._renewing is not None:
            self._renewing.cancel()
        if self._reader is not None:
            self._reader.cancel()
        if self._keeper is not None:
            self._keeper.cancel()
        ws = self._ws
        try:
            if ws is not None and not ws.closed:
                self._call(ws.close())
            if self._session is not None:
                self._call(self._session.close())
        except Exception as e:  # (closing a socket that is already gone)
            jsonlog.event(
                logging.getLogger(__name__),
                logging.WARNING,
                "close_failed",
                f"client: close failed: {type(e).__name__}: {e}",
            )
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(3.0)
        if (
            not self._thread.is_alive() and not self._loop.is_closed()
        ):  # its kqueue and self-pipe: 3 fds held until GC otherwise
            self._loop.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc) -> None:
        self.close()


def claim_for(c: Client, verb: str, timeout: float, doing: str) -> None:
    """The claim a lease verb sends first, named `doing` to the other pages. Refused: the refusal is of `verb` (what was typed, not the claim), and
    says who holds the lease and the way past it (`Client.way_out`). Sent once more when the holder drives nothing (`Client.busy`) and its lease
    lapses: a command that stops renewing at its motion's end then only reads. A holder that renews, or drives, keeps it, and the first refusal
    stands."""
    c.doing = doing
    try:
        try:
            c.claim(timeout)
        except Refused:
            f = c.frame()
            ttl = (f.get("lease") or {}).get("ttl") or 0.0
            if c.busy(f) or not c.wait_for(lambda f: not (f.get("lease") or {}).get("ttl"), ttl + 0.5):
                raise
            c.claim(timeout)
    except Refused as e:
        raise Refused("; ".join(filter(None, (str(e), c.way_out(c.frame())))), re=verb, code=e.code) from e
