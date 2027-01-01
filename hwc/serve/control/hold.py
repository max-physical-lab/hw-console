"""A machine's hold (`Holds`): the record's operations, bound to where the machine keeps it and to the words its operator types."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path
from urllib.parse import quote

from hwc.ops import durable
from hwc.ops.filelock import flock
from hwc.serve.control.holdrecord import FILE, FULL, IDLE_S, LOCK_WAIT_S, PERSON, REFUSED, TAKEN_FILE, TAKEN_KEEP, TAKEN_OVER, TTL_S
from hwc.serve.control.holdrecord import Held, Hold, HoldWords, _parsed, boot_id, clock
from hwc.serve.verbs import SCOPES, admits


UNKNOWN = "\0unknown"  # `LastSeen.id` of a record that cannot be read: a hold, or none, nobody knows which (no hold's id can hold a NUL)


class LastSeen:
    """`id`: the bench hold last seen live, None: none. Kept on disk: a holder that vanished while the hub was down is seen as one. A record
    that cannot be read is `UNKNOWN` until `see` writes a new one."""

    def __init__(self, path: Callable[[], Path], fresh: bool = False) -> None:
        self._path, self._fresh = path, fresh
        self._known, self._id = False, None

    @property
    def id(self) -> str | None:
        if not self._known:
            try:
                path = self._path()
                if self._fresh:
                    path.unlink(missing_ok=True)
                    self._fresh = False
                self._id = json.loads(path.read_bytes())["hold"]
            except FileNotFoundError:
                self._id = None
            except (OSError, ValueError, KeyError, TypeError):
                self._id = UNKNOWN
            self._known = True
        return self._id

    def see(self, hold_id: str | None) -> None:
        """OSError: not on disk (it is known to this process all the same, and said once)."""
        if self._known and hold_id == self._id:
            return
        self._known, self._id, self._fresh = True, hold_id, False
        path = self._path()
        path.parent.mkdir(parents=True, exist_ok=True)
        durable.replace_file(path, json.dumps({"hold": hold_id}).encode())


class Holds:
    """A machine's hold: where its record is (`state_dir`), the environment variable that names the holder (`env`) and the operator's words."""

    Held = Held

    def __init__(self, state_dir: Callable[[], Path], env: str, words: HoldWords) -> None:
        self.state_dir, self.env, self.words = state_dir, env, words

    def last_seen(self, hub: str = "", fresh: bool = False) -> LastSeen:
        """The hold the watchdog of the hub `hub` last saw live (hubs of one machine share the record, not what they saw). `fresh`: a hub that
        starts as a new machine forgets it."""
        return LastSeen(lambda: self.state_dir() / (f"hold-seen.{hub}.json" if hub else "hold-seen.json"), fresh)

    def clock(self) -> float:
        return clock()

    def boot_id(self) -> str:
        return boot_id()

    def record_path(self) -> Path:
        return self.state_dir() / FILE

    def refusal(self, hold: Hold, now: float) -> str:
        left = max(0.0, min(hold.expires, hold.used + hold.idle_s) - now)
        return (
            f"the bench is held by {hold.who} ({hold.why}), for at least {left:.0f} s more: {self.words.queue}"
        )

    def scope_refusal(self, hold: Hold, v) -> str | None:
        """Why the hold's own connections may not send this row: "outside_scope: …" naming the scope, the row and what to do; None: admitted."""
        if admits(hold.scope, v):
            return None
        return (
            f"outside_scope: {v.name} is outside this hold's scope `{hold.scope}` (it admits the verbs of scope `{hold.scope}`: the motion, observe and routine verbs); "
            f"it needs a hold of scope `{FULL}` ({self.words.wider})"
        )

    def _record(self, path: Path) -> Hold | None:
        """The record as it was written, live or not; None: there is none."""
        return _parsed(path, lambda doc: Hold(**doc), None)

    def read(self, path: Path, now: float | None = None) -> Hold | None:
        """The live hold, or None (none, it ran out, or it is of another boot). An unreadable record raises: an unknown holder is not a free bench."""
        hold = self._record(path)
        if hold is None or hold.boot != self.boot_id():
            return None
        return hold if hold.live(self.clock() if now is None else now) else None

    def _write(self, path: Path, hold: Hold) -> Hold:
        path.parent.mkdir(parents=True, exist_ok=True)
        durable.replace_file(path, json.dumps(asdict(hold)).encode())
        return hold

    def _locked(self, path: Path, tag: str):
        return flock(path.with_name(path.name + ".lock"), LOCK_WAIT_S, f"{os.getpid()} {tag}")

    def take(
        self,
        path: Path,
        hold_id: str,
        who: str,
        why: str,
        *,
        ttl_s: float = TTL_S,
        idle_s: float = IDLE_S,
        now: float | None = None,
        scope: str = FULL,
    ) -> Hold:
        """The bench for `hold_id`; Held when it is another's. Taking one's own hold again renews it, with the scope it was taken with: a narrower hold is never
        widened by the connections it admits (they share its id), a window that needs the wider one lets it go and takes a new one."""
        if scope not in SCOPES:
            raise ValueError(f"hold: scope {scope!r}: one of {SCOPES}")
        with self._locked(path, "take"):
            wall, now = (time.time(), self.clock()) if now is None else (now, now)  # (injected: one time for both)
            old = self.read(path, now)
            if old and old.id != hold_id:
                raise Held(self.refusal(old, now))
            if old and old.scope != scope:
                raise Held(f"the hold's scope is {old.scope}, it cannot become {scope}: let it go and take a new one")
            since = old.since if old else wall
            return self._write(path, Hold(hold_id, who, why, since, now + ttl_s, now, idle_s, scope, self.boot_id()))

    def renew(
        self,
        path: Path, hold_id: str, *, ttl_s: float = TTL_S, used: float | None = None, now: float | None = None
    ) -> Hold:
        """Carry one's hold `ttl_s` further, with the time of the holder's last command (None: no news). Held when it is no longer one's own:
        it ran out, or was let go, and the holder must hear that rather than get a new one."""
        with self._locked(path, "renew"):
            now = self.clock() if now is None else now
            old = self.read(path, now)
            if old is None or old.id != hold_id:
                raise Held("the hold ran out or was let go" if old is None else self.refusal(old, now))
            return self._write(path, replace(old, expires=now + ttl_s, used=max(old.used, used or old.used)))

    def release(self, path: Path, hold_id: str | None = None) -> bool:
        """Let the bench go: one's own hold, or whoever's (`hold_id` None: a person taking it over). True when a live hold ended."""
        with self._locked(path, "release"):
            old = self.read(path)
            if old is None or (hold_id is not None and old.id != hold_id):
                return False
            path.unlink()
            return True

    def _taken(self, path: Path) -> dict[str, dict]:
        return _parsed(
            path.with_name(TAKEN_FILE),
            lambda doc: {hid: {"by": str(end["by"]), "at": float(end["at"])} for hid, end in doc.items()},
            {},
        )

    def take_over(self, path: Path, by: str) -> None:
        """A person has the bench from now on. The hold on record is over for good, one that ran out too: its holder may be about to take it again.
        OSError, ValueError: what the disk did not give or keep, raised once all that could be done is done, for it must not keep a person from the machine."""
        with self._locked(path, "take over"):
            trouble: Exception | None = None
            try:
                hold = self._record(path)
            except ValueError as e:
                hold, trouble = None, e
            try:
                ended = self._taken(path)
            except ValueError as e:
                ended, trouble = {}, e
            if hold is not None and hold.id != PERSON:
                ended[hold.id] = {"by": by, "at": time.time()}
            try:
                newest = dict(list(ended.items())[-TAKEN_KEEP:])
                durable.replace_file(path.with_name(TAKEN_FILE), json.dumps(newest).encode())
            except OSError as e:
                trouble = e
            path.unlink(missing_ok=True)  # before the write, which a full disk refuses: the job's record must not stay
            self._write(path, Hold(PERSON, by, "took the machine over", time.time(), 0.0, 0.0, boot=self.boot_id()))
            if trouble is not None:
                raise trouble

    def person_has(self, path: Path) -> bool:
        """A person took the machine over, and no hold has been taken since."""
        hold = self._record(path)
        return hold is not None and hold.id == PERSON

    def ran_out(self, path: Path) -> bool:
        """The last hold ran out (one let go, or taken over, leaves no such record)."""
        hold = self._record(path)
        return hold is not None and hold.id != PERSON and self.read(path) is None

    def taken_over(self, path: Path, hold_id: str | None) -> str | None:
        """Why `hold_id` is over for good ("taken_over: ...": who took the machine, when, and what to do); None: no person took over from it."""
        if not hold_id or (end := self._taken(path).get(hold_id)) is None:
            return None
        at = time.strftime("%H:%M:%S", time.localtime(end["at"]))
        return (
            f"{TAKEN_OVER}: a person ({end['by']}) took the machine over at {at}: this job has lost the bench for good and drives nothing any more "
            f"(a Stop still works). {self.words.again(hold_id)}"
        )

    def shown(self) -> dict | None:
        """/api/deploy `hold`: the live hold as everybody may see it; an unreadable record says so."""
        now = self.clock()
        try:
            hold = self.read(self.record_path(), now)
        except (OSError, ValueError, TypeError) as e:
            return {"error": f"{type(e).__name__}: {e}"}
        return hold.public(now) if hold else None

    def ws_url(self, base: str) -> str:
        """The hub's socket for an agent; a holder's processes name their hold (`env`), which is what lets their commands through."""
        hold = os.environ.get(self.env)
        return base.rstrip("/") + "/ws?role=agent" + (f"&hold={quote(hold)}" if hold else "")


    def main(self, prog: str, argv: list[str] | None = None) -> int:
        """`check`: 0 when nobody holds the bench or the caller does (the `env` variable) with a full scope, else why and REFUSED (a caller whose hold a
        person took over too, whoever has the bench now). For what works with the hub stopped."""
        ap = argparse.ArgumentParser(prog=prog, description=self.main.__doc__)
        ap.add_argument("verb", choices=("check", "show"))
        args = ap.parse_args(argv)
        now = self.clock()
        hold = self.read(self.record_path(), now)
        if args.verb == "show":
            print(json.dumps(hold.public(now) if hold else None))
            return 0
        if why := self.taken_over(self.record_path(), os.environ.get(self.env)):
            print(why, file=sys.stderr)
            return REFUSED
        if hold is None:
            return 0
        if hold.id == os.environ.get(self.env):
            if hold.scope == FULL:
                return 0
            print(
                f"outside_scope: this hold's scope is `{hold.scope}`, and what works with the hub stopped needs `{FULL}`",
                file=sys.stderr,
            )
            return REFUSED
        print(self.refusal(hold, now), file=sys.stderr)
        return REFUSED
