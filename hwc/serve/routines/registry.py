"""The `routines` verbs on a served machine: `{type: routines, action: compile|get|save|delete|list}`. A generator and its parameters are compiled to a
Routine (compile.py) and judged by the machine (`Desk.build`); the page sees the result before anything is saved or run, and a saved routine is
store.py's.

compile does not run on the thread that takes the command: the handler registers the request and returns, and a compile thread of the page's own
answers later (a page that edits a form asks again at each pause; a command that waited tens of seconds would hold every other command behind it).
It is single-flight per page with a trailing rerun: a compile under way is not interrupted, a newer request that comes while it runs replaces any older
one that waits, both are told `superseded` at once, and the one under way is dropped when it returns and the newest runs next. At most one compile of
work is ever wasted, and a reply is never sent for a request that was told `superseded`.

Replies follow one convention: `{type: routines, action, to, id, ok, data}`; a compile that fails is `ok: false` with `error` (the parameters are the
page's to fix: not a refusal). `progress` is told to the asking page only. The compiled routines of this host are kept (CACHE of them) so `save` stores
exactly what the page saw, by the id a compile answered with."""

from __future__ import annotations

import logging
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Callable

from hwc.ops import jsonlog

from . import model, store
from .model import Routine

CACHE = 8  # compiled routines kept, for `save`
_LOG = logging.getLogger("hwc.serve.routines")


class Interrupted(ValueError):
    """A compile that a Stop passed while it waited: asked again, not refused as if its parameters were wrong."""


@dataclass(frozen=True)
class Built:
    """A compile's product: the table, its recipe, the generator's round trip and the stamp the machine judged it under."""

    routine: Routine
    recipe: dict
    roundtrip: object
    stamp: dict


@dataclass(frozen=True)
class Desk:
    """What the machine gives: `out(msg)` to its pages; `shelf()` the folder of saved routines; `build(gen, params, progress) -> Built`, the one compile
    (ValueError: the parameters, or `Interrupted`); `facts(built) -> dict` its own part of a compile's answer; `catalogue() -> list` the saved routines
    with what it knows of each; `described(doc) -> dict` what it adds to one document; `changed()` tells every page the catalogue moved."""

    out: Callable[[dict], None]
    shelf: Callable[[], store.Shelf]
    build: Callable[..., Built]
    facts: Callable[[Built], dict]
    catalogue: Callable[[], list]
    described: Callable[[dict], dict] = lambda doc: {}
    changed: Callable[[], None] = lambda: None


@dataclass
class _Run:
    msg: dict
    superseded: bool = False  # told `superseded`: its answer is dropped


@dataclass
class Registry:
    """The compiles of one host: per page the one under way and the newest that waits, and the routines compiled (newest last)."""

    desk: Desk
    lock: threading.Lock = field(default_factory=threading.Lock)
    running: dict = field(default_factory=dict)  # page -> _Run
    waiting: dict = field(
        default_factory=dict
    )  # page -> the newest request that came while one ran
    cache: OrderedDict = field(
        default_factory=OrderedDict
    )  # compiled routine id -> Built

    def verb(self, page, msg: dict) -> None:
        """The handler of the `routines` rows (rows.py)."""
        action = msg.get("action")
        if action not in ("compile", "get", "save", "delete", "list"):
            raise ValueError(f"routines: action {action!r}")
        getattr(self, action)(page, msg)

    def say(self, page, msg: dict, action: str, ok: bool, **fields: Any) -> None:
        self.desk.out(
            {
                "type": "routines",
                "action": action,
                "to": page,
                "id": msg.get("id"),
                "req": msg.get("req"),
                "ok": ok,
                **fields,
            }
        )

    def _progress(self, page, msg: dict, stage: str, fraction: float | None) -> None:
        """A stage's word, to the asking page only. It has no `id` and no `ok`: it is not the answer a client's ask waits for."""
        try:
            self.desk.out(
                {
                    "type": "routines",
                    "action": "progress",
                    "to": page,
                    "req": msg.get("req"),
                    "stage": stage,
                    "fraction": fraction,
                }
            )
        except Exception as e:
            jsonlog.event(
                _LOG,
                logging.WARNING,
                "routine_progress_failed",
                f"routines progress not sent: {type(e).__name__}: {e}",
            )

    def _tell(self, page, msg: dict, action: str, ok: bool, **fields: Any) -> None:
        """`say` for the compile thread: an emit that raises is logged (the bookkeeping after it must run, or the page's compiles queue for ever)."""
        try:
            self.say(page, msg, action, ok, **fields)
        except Exception as e:
            jsonlog.event(
                _LOG,
                logging.WARNING,
                "routine_reply_failed",
                f"routines {action} not sent: {type(e).__name__}: {e}",
            )

    def compile(self, page, msg: dict) -> None:
        gen, params = msg.get("gen"), msg.get("params")
        if not isinstance(gen, str) or not isinstance(params, dict):
            raise ValueError(
                "routines compile: gen (a generator's name) and params (an object)"
            )
        with self.lock:
            run = self.running.get(page)
            if run is None:
                self.running[page] = _Run(msg)
                try:
                    threading.Thread(
                        target=self._serve,
                        args=(page,),
                        name="routine compile",
                        daemon=True,
                    ).start()
                except BaseException:  # (no thread: the page must not be left with a compile that is never served)
                    del self.running[page]
                    raise
                return
            if not run.superseded:
                run.superseded = True
                self._tell(
                    page,
                    run.msg,
                    "superseded",
                    False,
                    error="a newer compile of this page took its place",
                )
            if (old := self.waiting.get(page)) is not None:
                self._tell(
                    page,
                    old,
                    "superseded",
                    False,
                    error="a newer compile of this page took its place",
                )
            self.waiting[page] = msg

    def _serve(self, page) -> None:
        while True:
            run = self.running[page]
            action, ok, fields = self._one(page, run)
            with self.lock:
                if not run.superseded:  # (decided and sent under the lock the supersede takes: no answer follows a `superseded`)
                    self._tell(page, run.msg, action, ok, **fields)
                nxt = self.waiting.pop(page, None)
                if nxt is None:
                    del self.running[page]
                    return
                self.running[page] = _Run(nxt)

    def _one(self, page, run: _Run) -> tuple[str, bool, dict]:
        """(action, ok, fields) of one compile: never raises (the compile thread must reach its bookkeeping)."""
        msg = run.msg
        try:

            def progress(stage: str, fraction: float | None) -> None:
                with self.lock:  # (the lock the supersede takes: no word of progress follows a `superseded`)
                    if not run.superseded:
                        self._progress(page, msg, stage, fraction)

            try:
                b = self.desk.build(msg["gen"], msg["params"], progress)
            except Interrupted as e:
                return "interrupted", False, {"error": str(e)}
            except ValueError as e:
                return "compiled", False, {"error": str(e)}
            rid = model.id_of(b.routine.id, b.stamp)
            with self.lock:
                self.cache[rid] = b
                self.cache.move_to_end(rid)
                while len(self.cache) > CACHE:
                    self.cache.popitem(last=False)
            return (
                "compiled",
                True,
                {"data": {**self._data(b, rid), **self.desk.facts(b)}},
            )
        except Exception as e:
            return (
                "compiled",
                False,
                {"error": f"not compiled ({type(e).__name__}: {e})"},
            )

    def _data(self, b: Built, rid: str) -> dict:
        """A compile's answer: the routine's own facts (never its table) and its id (the compiled routine's: table and stamp)."""
        r = b.routine
        return {
            "id": rid,
            "table": r.id,
            "n": r.n,
            "dt_us": r.dt_us,
            "duration": r.duration,
            "peak": [round(x, 4) for x in r.peak()],
            "preview": model.preview(r),
            "plot": model.plot(r),
            "recipe": b.recipe,
            "roundtrip": b.roundtrip,
            "compiled": b.stamp,
        }

    def _document(self, doc: dict) -> dict:
        return {**doc, **self.desk.described(doc)}

    def save(self, page, msg: dict) -> None:
        name, rid = store.check_name(msg.get("name")), msg.get("compiled")
        with self.lock:
            hit = self.cache.get(rid) if isinstance(rid, str) else None
        if hit is None:
            raise ValueError(
                f"routines save: no routine compiled as {rid!r} on this hub (compile it again; this hub keeps the last {CACHE})"
            )
        doc = self.desk.shelf().save(
            name, hit.routine, hit.recipe, hit.stamp
        )  # RoutineError (NameTaken too): a refusal with its words
        self.say(
            page,
            msg,
            "saved",
            True,
            data={"name": doc["name"], "id": doc["id"], "routine": self._document(doc)},
        )
        self.desk.changed()

    def get(self, page, msg: dict) -> None:
        try:
            doc = self.desk.shelf().meta(store.check_name(msg.get("name")))
        except FileNotFoundError as e:
            raise ValueError(f"routines get: {e}") from e
        self.say(page, msg, "got", True, data={"routine": self._document(doc)})

    def list(self, page, msg: dict) -> None:
        self.say(page, msg, "listed", True, data={"routines": self.desk.catalogue()})

    def delete(self, page, msg: dict) -> None:
        try:
            self.desk.shelf().delete(store.check_name(msg.get("name")))
        except (FileNotFoundError, OSError) as e:
            raise ValueError(f"routines delete: {e}") from e
        self.say(page, msg, "deleted", True, data={"name": msg.get("name")})
        self.desk.changed()
