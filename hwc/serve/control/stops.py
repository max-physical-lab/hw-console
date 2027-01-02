"""A served machine's Stops: the admission (the Stop count, the pending Stop tokens and the epochs of the admitted commands, under one lock) and
the queue that runs each Stop at once on a thread of its own while the commands behind it wait.

The admission reads no other state and takes no other lock while it holds its own. A caller that holds a machine lock takes `lock` inside it,
never the reverse.

A Stop joins only a call of its kind that is still waiting (not yet taken by the thread): that call has not run its check, so it runs after
anything admitted before the join and stops it. A Stop that arrives while a call of its kind runs starts a call of its own, the one waiting one,
which runs next: it runs its own check after that call, so a drive admitted in between is stopped by it. (A join to the running call would answer
the Stop with that call's outcome while the drive it did not see keeps moving.) So a flood of one kind costs at most one waiting call and one
running call, and every page that sent one is answered. A Stop of another kind is never folded into it: it queues behind and runs in order.

Conservative on purpose: a start admitted AFTER a Stop is not voided by it, but a machine whose Stop run ends in a hold still holds that start."""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any

from hwc.motor import stopnote
from hwc.serve.control.work import STOP_CAME

PENDING_WHY = "a Stop is still being applied: the machine is stopping; send it again once it has stopped"


class _Call:
    __slots__ = ("key", "msg", "pages")

    def __init__(self, key: Any, msg: dict, page: Any):
        self.key, self.msg, self.pages = key, msg, [(page, msg)]


class StopQueue:
    """`run(msg)` -> the refusal's words, or None when it went (it does not answer); `answer(page, msg, why)` says a refusal to its page;
    `start(fn)` runs fn on a thread of its own (the session's guard); `complete(page, msg)` answers one that went."""

    def __init__(
        self,
        run: Callable[[dict], str | None],
        answer: Callable[[Any, dict, str], None],
        start: Callable[[Callable[[], None]], None],
        complete: Callable[[Any, dict], None] | None = None,
    ):
        self._run, self._answer, self.start_fn, self._complete = run, answer, start, complete
        self._lock = threading.Lock()
        self._waiting: list[_Call] = []  # not yet taken by the thread, in order
        self._running: _Call | None = None
        self._busy = False  # a thread runs the batch (it ends when nothing waits)

    @property
    def busy(self) -> bool:
        """True while a thread runs the batch (it ends when nothing waits)."""
        return self._busy

    @property
    def waiting(self) -> int:
        """How many calls wait, not yet taken by the thread."""
        return len(self._waiting)

    def submit(self, key: Any, page: Any, msg: dict) -> bool:
        """Queues a Stop of kind `key` for `page` (None: nobody to tell), or joins the waiting call of that kind (never the running one).
        True when it queued a call of its own; False when it joined one (the call's one run answers it too)."""
        with self._lock:
            for call in self._waiting:
                if call.key == key:
                    call.pages.append((page, msg))  # same outcome, each caller keeps its own reply id
                    return False
            self._waiting.append(_Call(key, msg, page))
            if self._busy:
                return True
            self._busy = True
        self._spawn()
        return True

    def _spawn(self) -> None:
        """The batch's thread (`start`). A thread that cannot start (a resource limit) must not leave the batch busy with nothing to run it: the
        batch runs here, on the caller's thread. The caller's Stop is then applied before its command returns."""
        try:
            self.start_fn(self._loop)
        except Exception:
            self._loop()

    def _loop(self) -> None:
        """Runs the waiting calls in order on this thread, until none waits. A call whose run raises is refused to its pages (the same as a
        refusal: a bug is not a reason to drop the Stop). Only an escape out of the drain restarts: the calls still waiting then run on a
        thread of their own, and `_busy` stays set for it. A normal return never restarts (a submit that lands after it starts its own
        loop), so two loops never run calls at once."""
        try:
            self._drain()
        except BaseException:
            with self._lock:
                self._running = None
                more = bool(self._waiting)
                if not more:
                    self._busy = False
            if more:
                self._spawn()

    def _drain(self) -> None:
        while True:
            with self._lock:
                if not self._waiting:
                    self._busy = False
                    return
                call = self._running = self._waiting.pop(0)
            try:
                why = self._run(call.msg)
            except Exception as e:
                why = f"{type(e).__name__}: {e}"
            with self._lock:  # (a page that sends the same kind now starts a new waiting call, answered by that one)
                pages, self._running = call.pages, None
            for page, msg in pages:
                if page is None:
                    continue
                if why is not None:
                    self._answer(page, msg, why)
                elif self._complete is not None:
                    self._complete(page, msg)


class StopAdmission:
    """`epoch`: the Stops admitted so far. `tokens`: the Stops admitted and not yet applied (a token per Stop call, given back when its state is
    applied); a driving command is refused while any is pending. `admitted`: key -> the epoch a queued command was admitted under.

    `run(msg)` stops the machine, authored by whoever the message names (`stopnote.BY`, admission.admit_common): the record of what stopped the
    machine (#777) says who pressed it. `settle()`: what a Stop also establishes on the machine, after its run (even one that raised) and before its
    token is given back; it must not raise. `cancel()`: ends the long jobs under way, on a thread of its own after each Stop."""

    def __init__(
        self,
        run: Callable[[dict], str | None],
        answer: Callable[[Any, dict, str], None],
        start: Callable[[Callable[[], None]], None],
        cancel: Callable[[], None] | None = None,
        complete: Callable[[Any, dict], None] | None = None,
        settle: Callable[[], None] | None = None,
    ):
        self.lock = threading.Lock()  # the admission lock; pending() reads the token count without taking it
        self.epoch = 0
        self.tokens = 0
        self.admitted: dict[int, int] = {}
        self._cancel, self._settle, self._run = cancel, settle, run
        self.queue = StopQueue(
            run=self.run_stop, answer=answer, start=start, complete=complete
        )  # the Stops' calls: each run gives its token back

    def submit_stop(self, kind: Any, page: Any, msg: dict) -> None:
        """A Stop's call on the queue. The caller holds the Stop's token; a Stop that joins a waiting call gives its own back at once."""
        if not self.queue.submit(kind, page, msg):
            self.give_token()

    def run_stop(self, msg: dict) -> str | None:
        """One Stop call's run: the machine is stopped by it, then `settle`, then the token is given back (so a driving command is admitted at
        once), and the long jobs under way are cancelled on a thread of their own: one that does not answer for seconds delays nothing else."""
        try:
            with stopnote.author(msg.get(stopnote.BY)):
                return self._run(msg)
        finally:
            try:
                if self._settle is not None:
                    self._settle()
            finally:
                self.give_token()
                if self._cancel is not None:
                    threading.Thread(target=self._cancel, name="stop-cancel", daemon=True).start()

    def bind(self, session) -> None:
        """A session the machine opens (its start, a relink): its runner sends no drive while a Stop is pending, read without the admission
        lock while the runner's lock is held. None: no session up."""
        if session is not None and session.runner is not None:
            session.runner.stop_pending = self.pending

    def pending(self) -> bool:
        """A Stop is admitted but its state is not applied yet: a driving command is refused (`admit`)."""
        return self.tokens > 0

    def take_token(self) -> None:
        """A pending token for a Stop's state that is handed on (to a thread waiting for a busy lock): given back by `give_token`."""
        with self.lock:
            self.tokens += 1

    def give_token(self) -> None:
        with self.lock:
            self.tokens -= 1

    def admit(self, key: Any, kind: Any, is_stop: bool, msg: dict, drives: frozenset) -> str | None:
        """A command's admission: a driving command is refused while a Stop is pending (its token is taken with the Stop's epoch bump, so a drive
        checked before the Stop cannot be admitted after it). Returns the refusal's words, or None when admitted (`admitted` holds its epoch)."""
        with self.lock:
            if not is_stop and self.tokens > 0 and msg.get("type") in drives:
                return PENDING_WHY
            if is_stop:
                self.epoch += 1
                self.tokens += 1
            self.admitted[key] = self.epoch
        return None

    def take_admitted(self, key: int) -> int | None:
        """The epoch a command was admitted under (taken off the table for its Work)."""
        with self.lock:
            return self.admitted.pop(key, None)

    def came_since(self, epoch: int | None) -> bool:
        """Whether a Stop was admitted since the Stop count `epoch` (None: nothing to compare)."""
        with self.lock:
            return epoch is not None and epoch != self.epoch

    def check(self, epoch: int | None) -> None:
        """A mode certified since the Stop count was `epoch` (taken before the certification): ValueError if a Stop came since, even one followed
        by an Enable. None: nothing to check. Callers hold the tick's lock, where the mode is installed."""
        if epoch is not None and epoch != self.epoch:
            raise ValueError(f"not run: {STOP_CAME}")

    def precheck(self, epoch: int | None) -> None:
        """The Stop check BEFORE a durable write: a write that is not yet in the file must not reach it when a Stop admitted since `epoch` has
        voided its command. The same check `commit` makes, taken under `lock` alone, so a write that does not hold the writer's lock is refused
        before it starts. Raises ValueError (the Stop's words)."""
        with self.lock:
            self.check(epoch)

    def commit(self, epoch: int | None, writer_lock, write: Callable[[], Any]) -> Any:
        """THE one helper every machine-state write admitted under Stop count `epoch` goes through. It takes `writer_lock` itself, then the
        admission lock briefly for the Stop check, then releases it and runs `write()` to its end while still holding the writer's lock. The
        writer passes its lock; it never holds the check and the write apart.

        The contract for every writer: it checks its Stop count before any durable write that happens outside its lock (`precheck`), and again
        here at its publish. A Stop admitted between the two voids the write: the writer undoes it exactly, and the caller is refused with a
        reason that says the Stop voided it. A Stop admitted after the publish acts on the published state: the Stop's hold waits for the
        writer's lock. Whatever is written is therefore either published and settled by the Stop, or undone and refused."""
        with writer_lock:
            with self.lock:
                self.check(epoch)
            return write()
