"""The serve skeleton: the websocket, the pages, one live session shared by all of them.

    app = make_app(Config(build=my_build), allow=endpoints.allow(ops), bind=None, prewarm=True)
    app.router.add_get("/api/…", …)       # the consumer's own routes, then its static files (the catch-all last)
    run_app(app, host=…, port=…)          # web.run_app with the Config's shutdown timeout (not aiohttp's 60 s, not SHUTDOWN)

What it does (a consumer's server in ~40 lines):
- /ws: every page sees the same session. It is built when the server starts (`prewarm`) or on the first page, in an
  executor (seconds: a page asking `/ws?progress=1` is told the steps, hwc.serve.warming), and parks while no page is
  connected (a reload finds it as it was; hwc.serve.gate, ~0 CPU) or while the user paused it; a session whose thread died
  is replaced by the next page. The consumer may keep a parked or stopped session on disk (`Config.keep` / `discard`).
- In: the pages' JSON commands, one page driving at a time (hwc.serve.control.lease; Stop and Pause are every page's; Release: hwc.serve.policy), a
  message at most `max_msg`. Out: warming, hello (+ `you`, this page's id), frames, error, and to the page that sent a command
  only, whatever the session emits with `to: <page id>` (refused, a fresh hello). A page whose connection is backed up past
  `backlog` bytes skips frames (never anything else); a fatal error closes every page's socket (they reconnect to a new
  session); the server going closes them too (GOING_AWAY), so the session is kept within `shutdown` s.
- Every request is let in by hwc.serve.access first; hwc's browser modules are mounted at /hwc/.

The session is a `Session` (below): the consumer's class, built by `Config.build(emit)` in an executor thread."""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from aiohttp import WSCloseCode, WSMsgType, web

from hwc import serve
from hwc.serve.access import STOP_PATH, ALLOW, HINT, Allow, guard, preflight, sibling_cors
from hwc.serve import qos
from hwc.serve.gate import Gate
from hwc.serve.inbox import refusal
from hwc.serve.control.lease import LEASE, Lease, on_page
from hwc.serve.warming import Warming

HEARTBEAT = 10.0  # s between pings to a page; one unanswered for half that drops it (gone silently: WiFi, sleep)
BACKLOG = 6144  # bytes queued to a page past which it skips frames: ~7 deflated frames of a 36-joint robot
MAX_MSG = 64 * 1024  # bytes a page's message may be (its largest, a stream target or a throw: < 1 kB)
SHUTDOWN = 5.0  # s the pages' handlers get to end once the server goes (a launchd ExitTimeOut must be longer)


class Session(Protocol):
    """What the server needs of a live session. `emit(msg)` (given to `Config.build`) may be called from the session's thread:
    hello (a fresh one answering a `scene` message: `to` the page), frames, refused, error."""

    gate: Gate  # shut while no page watches or the user paused: the thread parks
    thread: threading.Thread  # it died when this ended or it is `fatal` (its thread may still be ending then)
    still: dict | None  # the frame it parked on, paused: a page joining sees it
    fatal: bool  # died: nothing of it is kept

    def hello(self) -> dict: ...
    def command(self, msg: Any, page: int) -> bool:
        """A page's command; whether the session took it (queued or acted): only then is the lease the page's."""
        ...
    def start(self) -> None: ...
    def stop(self) -> None:
        """Stop the thread and wait for it: past this, nothing of the session steps."""
        ...


@dataclass
class Config:
    build: Callable[[Callable[[dict], None]], Session]  # emit -> a session, not started; in an executor thread
    keep: Callable[[Session], None] | None = None  # a stopped (not fatal) session written to disk, in an executor thread
    discard: Callable[[], None] | None = None  # what was kept thrown away (a dead session replaced, or a fatal one)
    heartbeat: float = HEARTBEAT
    backlog: int = BACKLOG
    max_msg: int = MAX_MSG
    shutdown: float = SHUTDOWN
    allow_hint: str = HINT  # where a refused client is told to look (access.Allow.hint)
    on_page: Callable[[int, web.Request | None], None] = lambda page, request: None  # a page joined (its request: Origin, query) or left (None)
    lease: Lease = field(default_factory=Lease.without_table)  # a machine with a verb table hands in its own


@web.middleware
async def no_cache(request: web.Request, handler):
    resp = await handler(request)
    if "immutable" not in resp.headers.get("Cache-Control", ""):  # (a build's module: hwc.serve.built)
        resp.headers["Cache-Control"] = "no-cache"
    return resp


class Hub:
    """The live session and the pages watching it (page -> (id, its transport))."""

    def __init__(self, config: Config):
        self.config = config
        self.live: Session | None = None
        self.frame: dict | None = None  # the session's latest
        self.pages: dict[web.WebSocketResponse, tuple[int, asyncio.Transport | None]] = {}
        self.lock = asyncio.Lock()
        self.ids = 0
        self.tasks: set[asyncio.Task] = set()  # sends in flight (a task nobody holds may be collected)
        self.down = False  # the server is shutting down: no session starts any more
        self.lease = config.lease  # the page that drives the machine (hwc.serve.control.lease)
        self.seen = on_page(config.lease)  # who each page is, as the lease keeps it
        self.warming = Warming(lambda ws, text: self._spawn(self._send(ws, text)))  # the pages waiting for their hello

    def _emit(self, loop: asyncio.AbstractEventLoop):
        def emit(msg: dict) -> None:  # from the session thread
            if loop.is_closed():
                return  # the server has shut down: no page is left to tell
            try:
                loop.call_soon_threadsafe(self._broadcast, json.dumps(msg), msg)
            except RuntimeError:  # closed between the check and the call
                pass
        return emit

    def _spawn(self, coro) -> None:
        task = asyncio.ensure_future(coro)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def _broadcast(self, text: str, msg: dict) -> None:
        # a frame may be skipped, but not the one a pause parks on: no other comes until Resume
        if msg.get("type") == "frame":
            self.frame = msg
        frame, to = msg.get("type") == "frame" and not msg.get("paused"), msg.get("to")
        for ws, (pid, tr) in list(self.pages.items()):
            if "to" in msg and pid != to:
                continue  # an answer to another page's command
            if frame and (tr is None or tr.get_write_buffer_size() > self.config.backlog):
                continue  # a page that cannot keep up (or is going) skips frames, never anything else
            self._spawn(self._send(ws, text))
        if msg.get("fatal"):  # the session is gone: the pages reconnect to a new one (and its hello)
            for ws in list(self.pages):
                self._spawn(ws.close(code=WSCloseCode.INTERNAL_ERROR, message=b"session stopped"))

    @staticmethod
    async def _send(ws: web.WebSocketResponse, text: str) -> None:
        if not ws.closed:
            try:
                await ws.send_str(text)
            except ConnectionError:
                pass  # the page left: its handler cleans up

    def now(self) -> dict[str, Any]:
        """What is going on, for the lab's overview: {idle} while an emulated machine's time is slowed because nobody uses it
        (hwc.serve.machine.emurate), else {speed} reached (a frame's `rt` or `rtf`) while a page watches it run; {driver} while a
        page holds the lease."""
        out: dict[str, Any] = {}
        f = self.frame
        if getattr(self.live, "idle_slowed", False):
            out["idle"] = True
        elif f is not None and self.pages and not f.get("paused"):
            if isinstance(speed := f.get("rt", f.get("rtf")), int | float):
                out["speed"] = round(speed, 2)
        lease = self.lease
        if lease.holder is not None and lease.clock() - lease.last <= LEASE:
            page = lease.pages.get(lease.holder, {})
            out["driver"] = page.get("who") or ("a person" if page.get("role") == "gui" else "an agent")
        return out

    async def join(self, ws: web.WebSocketResponse, transport: asyncio.Transport | None, told: bool = False) -> int:
        """told: the page is told the build's steps while it waits (hwc.serve.warming)."""
        if told:
            self.warming.wait(ws)
        try:
            async with self.lock:
                await self._ready()
                assert self.live is not None  # _ready
                self.live.gate.watch(True)
                self.ids += 1
                me = self.ids
                self.pages[ws] = (me, transport)
                still = self.live.still if self.live.gate.paused else None  # the machine as it stands (no frames until Resume)
        finally:
            self.warming.joined(ws)
        await ws.send_str(json.dumps({**self.live.hello(), "you": me}))
        if still is not None:
            await ws.send_str(json.dumps(still))
        return me

    async def _ready(self) -> None:
        """A live session, running (paused until a page joins); a dead one replaced."""
        loop = asyncio.get_running_loop()
        if self.live is not None and (self.live.fatal or not self.live.thread.is_alive()):  # died: start anew
            live, self.live = self.live, None
            await _stopped(live)
            if self.config.discard is not None:
                self.config.discard()  # what it was may be what killed it
        if self.down:
            raise RuntimeError("the server is shutting down")
        if self.live is None:
            emit, self.frame = self._emit(loop), None
            live = await loop.run_in_executor(  # seconds (hwc.serve.warming): the server may go meanwhile
                None, self.warming.build, lambda: self.config.build(emit), loop)
            if self.down:  # shut down while it was built: never started
                await _stopped(live)
                raise RuntimeError("the server is shutting down")
            self.live = live
            self.live.gate.watch(False)  # built unwatched: join opens it
            self.live.start()

    async def prewarm(self) -> None:
        """At server start: the session built before the first page asks for it."""
        async with self.lock:
            try:
                await self._ready()
            except Exception as e:  # the first page retries and is told why
                print(f"live session not prebuilt: {e}", flush=True)

    async def leave(self, ws: web.WebSocketResponse) -> None:
        async with self.lock:
            me, _ = self.pages.pop(ws, (None, None))
            self.lease.leave(me)
            if me is not None:
                self.seen(me, None)
                self.config.on_page(me, None)
            if not self.pages and self.live is not None:
                self.live.gate.watch(False)  # kept, parked: the next page (a reload) finds it as it was

    async def going(self) -> None:
        """The server is going: no session starts any more, and every page's socket is closed (GOING_AWAY: it reconnects to
        the restarted server), so its handler ends now and the cleanup keeps the session within `shutdown`."""
        self.down = True
        closing = [asyncio.ensure_future(ws.close(code=WSCloseCode.GOING_AWAY, message=b"the server is restarting"))
                   for ws in [*self.pages, *self.warming.pages]]
        if closing:  # a page gone silent never answers its close: not waited on past half of the shutdown
            await asyncio.wait(closing, timeout=self.config.shutdown / 2)

    async def shutdown(self) -> None:
        """The server's cleanup: the session stops, and none starts after it."""
        self.down = True
        await self.close()

    async def close(self) -> None:
        async with self.lock:  # after a prewarm still building
            if self.live is not None:
                live, self.live = self.live, None
                await _stopped(live)
                keep, discard = self.config.keep, self.config.discard
                job = None if keep is None else (discard if live.fatal else (lambda: keep(live)))
                if job is not None:  # stopped between chunks: kept, unless it had died
                    await asyncio.shield(asyncio.get_running_loop().run_in_executor(None, job))


async def _stopped(live: Session) -> None:
    """Stop a session off the event loop, whatever happens to the waiter: a page's handler cancelled while it replaces a dead
    session, or the cleanup's, would otherwise cancel the queued stop too, and the session, already let go, would run on."""
    await asyncio.shield(asyncio.get_running_loop().run_in_executor(None, live.stop))


HUB = web.AppKey("hub", Hub)


def _not_a_number(name: str):
    raise ValueError(f"{name} is not a number")


async def socket(request: web.Request) -> web.WebSocketResponse:
    hub = request.app[HUB]  # who may connect: hwc.serve.access, before this
    ws = web.WebSocketResponse(heartbeat=hub.config.heartbeat, max_msg_size=hub.config.max_msg)  # a pong is read even while join builds
    await ws.prepare(request)
    try:
        try:
            me = await hub.join(ws, request.transport, told=request.query.get("progress") == "1")
            hub.seen(me, request)
            hub.config.on_page(me, request)  # (the consumer's: e.g. who the connection is, by its Origin)
        except Exception as e:  # the page is told why there is no session
            if not ws.closed:  # a page gone meanwhile hears nothing
                await ws.send_str(json.dumps({"type": "error", "message": f"no live session: {e}", "fatal": True}))
                await ws.close()
            return ws
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                cmd = json.loads(msg.data, parse_constant=_not_a_number)
            except (ValueError, RecursionError) as e:  # JSONDecodeError too; nested past the parser's depth
                await ws.send_str(json.dumps({"type": "refused", "re": None, "message": f"not JSON: {e}"}))
                continue
            if hub.live is None or not hub.live.thread.is_alive():
                await ws.send_str(json.dumps({"type": "error", "message": "the session stopped: reconnecting"}))
                continue
            if why := hub.lease.refuses(me, cmd):  # another page drives the machine
                await ws.send_str(json.dumps(refusal(cmd, why, policy=hub.lease.policy)))
                continue
            if hub.live.command(cmd, me):  # taken: only then is the lease this page's (hwc.serve.control.lease)
                hub.lease.take(me, cmd)
    finally:
        if ws.close_code == WSCloseCode.ABNORMAL_CLOSURE:  # no goodbye: the network, or a page stuck past the heartbeat
            print(f"page from {request.remote} dropped: {ws.exception() or 'no answer to a ping'}", flush=True)
        await hub.leave(ws)
    return ws


async def stop(request: web.Request) -> web.Response:
    """POST /api/stop: the machine's Stop without a socket (the app shell's button, when a page's line is down or not loaded). Nobody's
    lease holds it back, and a page on the tailnet may press it on any hub (hwc.serve.access). {ok}: the session took it."""
    live = request.app[HUB].live
    ok = bool(live is not None and live.thread.is_alive() and live.command({"type": "power", "action": "stop"}, 0))
    origin = request.headers.get("Origin")
    return web.json_response({"ok": ok}, status=200 if ok else 503, headers={"Access-Control-Allow-Origin": origin} if origin else {})


async def _prewarm(app: web.Application) -> None:
    app[HUB]._spawn(app[HUB].prewarm())


def make_app(config: Config, *, allow: str | Allow | None = None, bind: str | None = None, prewarm: bool = False,
             prefix: str = "/hwc/") -> web.Application:
    """prewarm: build the session at startup (a server's; tests build it on their first page);
    bind: the address it is served on, if not this computer's own (pages reaching it by it drive it too; an Allow carries its own: Allow.parse(spec, bind));
    allow: who else may reach it (hwc.serve.access: an Allow, or its spec; None: nobody; loopback always);
    prefix: where hwc's browser modules are mounted (the pages' importmap entry "hwc/").
    The consumer adds its own routes to the returned app, its catch-all static route last."""
    app = web.Application(middlewares=[guard, preflight, no_cache])
    app[HUB] = Hub(config)
    app[ALLOW] = Allow.of(allow, bind, config.allow_hint)
    app.on_response_prepare.append(sibling_cors)
    app.on_startup.extend([_prewarm] if prewarm else [])
    app.on_shutdown.append(lambda a: a[HUB].going())
    app.on_cleanup.append(lambda a: a[HUB].shutdown())
    app.router.add_get("/ws", socket)
    app.router.add_post(STOP_PATH, stop)
    serve.mount(app, prefix)
    return app


def run_app(app: web.Application, **kwargs: Any) -> None:
    """aiohttp's web.run_app for an app from make_app, with `shutdown_timeout` = the app's `Config.shutdown` unless given: the
    pages' handlers end within what the Config says (a launchd ExitTimeOut must be longer). Calling web.run_app directly
    waits aiohttp's own default, not this. The process's threads are raised ahead of batch work (hwc.serve.qos)."""
    qos.live_process()
    kwargs.setdefault("shutdown_timeout", app[HUB].config.shutdown)
    web.run_app(app, **kwargs)
