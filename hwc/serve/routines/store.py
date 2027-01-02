"""The routines' folder: the one module that knows how a saved routine is laid out. A routine is two files beside each other,

  <name>.routine.json   its document (model.meta_of: id, size, spacing, peak, recipe, a small preview) — a few KB, so a catalogue lists a thousand without
                        opening a table
  <name>.samples.bin    the table: the int32 little-endian bytes of `Routine.samples`, nothing else (n·axes·4 bytes)

A saved routine is a compiled one: its document carries the stamp it was compiled under and its id covers the table and the stamp.
Nothing here edits a routine: a changed plan is another routine, saved under its own name and id; the files of a saved one are never written over.

The samples are written first and the document second, each exclusively (a name that is there is never written over: FileExistsError becomes
NameTaken), so the document's presence is what makes a routine exist. Nothing is deleted: `delete` moves both into `.trash/` of the folder (one volume
by construction). Everything read back is checked before it is trusted (a file is untrusted input): its size, its schema, its id against its own
bytes. The id only catches damage; it is not a seal, and the machine's judge at run time is the real boundary.

One folder may serve every host of a deployment, so two processes write it. Each file is written whole and exclusively (a temporary file made durable,
then linked or renamed in: hwc.ops.durable), so a reader never sees half a routine and a name is taken by one writer only; a save's other check (the
same routine under another name) and a delete take an advisory lock on the folder (`.lock`, flock) so two hosts cannot both pass it."""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import re
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from hwc.ops import durable

from . import model
from .model import Kind, Routine, RoutineError, Stamp

NAME = re.compile(
    r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$"
)  # a routine's name: the stem of its files (the page's rule too)
MAX_DOC_BYTES = 256 * 1024
TRASH = ".trash"


class NameTaken(RoutineError):
    """A routine of that name (or its leftover file) is there, or the same routine (same id) is saved under `existing`."""

    def __init__(self, message: str, existing: str):
        super().__init__(message)
        self.existing = existing


def check_name(name) -> str:
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise RoutineError(
            f"routine name {name!r}: letters, digits, '_', '.' and '-' (not first), at most 40 characters"
        )
    return name


def _refuse_constant(token: str):
    raise ValueError(f"the constant {token} is not a number")


@dataclass(frozen=True)
class Shelf:
    """The saved routines of one folder, of one machine's kind."""

    root: Path
    kind: Kind

    @contextlib.contextmanager
    def _exclusive(self) -> Iterator[None]:
        """One writer of the folder at a time, across processes and threads (flock on the folder's own `.lock`, held for a save's checks and writes)."""
        self.root.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.root / ".lock", os.O_CREAT | os.O_RDWR, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)  # (closing releases the lock)

    def doc_file(self, name: str) -> Path:
        return self.root / f"{check_name(name)}.routine.json"

    def samples_file(self, name: str) -> Path:
        return self.root / f"{check_name(name)}.samples.bin"

    def meta(self, name: str) -> dict:
        """The document of the routine `name`. FileNotFoundError: there is none; RoutineError: it is damaged."""
        f = self.doc_file(name)
        try:
            size = f.stat().st_size
        except FileNotFoundError:
            saved = sorted(
                p.name.removesuffix(".routine.json")
                for p in self.root.glob("*.routine.json")
                if not p.name.startswith(".")
            )
            raise FileNotFoundError(
                f"routine {name!r}: there is no such routine (saved here: {', '.join(saved[:20]) or 'none'})"
            ) from None
        if size > MAX_DOC_BYTES:
            raise RoutineError(
                f"routine {name!r}: its document is {size} bytes, the most read is {MAX_DOC_BYTES}"
            )
        try:
            doc = model.check_meta(
                self.kind, json.loads(f.read_text(), parse_constant=_refuse_constant)
            )
        except (ValueError, OSError) as e:
            raise RoutineError(f"routine {name!r}: {e}") from None
        if doc["name"] != name:
            raise RoutineError(
                f"routine {name!r}: its document says it is {doc['name']!r}"
            )
        return doc

    def load(self, name: str) -> tuple[dict, Routine]:
        """(the document, the Routine) of `name`, the table read once and checked against the document's size and id. FileNotFoundError: there
        is none; RoutineError: damaged."""
        doc = self.meta(name)
        f, width = self.samples_file(name), len(self.kind.axes)
        want = doc["n"] * width * 4
        try:
            size = f.stat().st_size
            if size != want:
                raise RoutineError(
                    f"routine {name!r}: its table is {size} bytes, its document says {want}"
                )
            data = f.read_bytes()
        except FileNotFoundError:
            raise RoutineError(f"routine {name!r}: its table file is missing") from None
        if len(data) != want:
            raise RoutineError(
                f"routine {name!r}: its table changed while it was read ({len(data)} bytes, want {want})"
            )
        r = Routine(np.frombuffer(data, dtype="<i4").reshape(-1, width), doc["dt_us"])
        if r.id != doc["table"]:
            raise RoutineError(
                f"routine {name!r}: its table does not hash to its table id (damaged)"
            )
        if doc["id"] != (
            r.id if doc["compiled"] is None else model.id_of(r.id, doc["compiled"])
        ):
            raise RoutineError(
                f"routine {name!r}: its table and conditions do not hash to its id (damaged)"
            )
        return doc, r

    def listing(self) -> list[dict]:
        """The documents of every routine, newest first; one that cannot be read is listed as {name, error} (a broken file is shown, not hidden)."""
        if not self.root.is_dir():
            return []
        out = []
        for f in self.root.glob("*.routine.json"):
            if f.name.startswith("."):
                continue
            name = f.name.removesuffix(".routine.json")
            try:
                out.append(self.meta(name))
            except (
                RoutineError,
                OSError,
            ) as e:  # (unreadable: a permission, a file gone while listing)
                try:
                    created = int(f.stat().st_mtime)
                except OSError:
                    created = 0
                out.append({"name": name, "error": str(e), "created": created})
        return sorted(out, key=lambda d: (d["created"], d["name"]), reverse=True)

    def save(
        self,
        name: str,
        r: Routine,
        recipe: dict | None,
        stamp: Stamp,
        now: float | None = None,
    ) -> dict:
        """Save `r` compiled under `stamp` as `name`; the document written is returned. NameTaken: the name is taken (or a file of it is left over), or
        this compiled routine (the same table under the same stamp) is already saved under another name (`existing`): it is the same routine whatever it
        is called, so it is not stored twice. The same table under another stamp is another routine and is saved."""
        check_name(name)
        if r.samples.shape[1] != len(self.kind.axes):
            raise RoutineError(
                f"routine {name!r}: a table of {r.samples.shape[1]} axes, this machine has {len(self.kind.axes)}"
            )
        with self._exclusive():
            return self._save(name, r, recipe, stamp, now)

    def _save(
        self,
        name: str,
        r: Routine,
        recipe: dict | None,
        stamp: Stamp,
        now: float | None,
    ) -> dict:
        doc = model.meta_of(self.kind, name, r, recipe, stamp, now)
        for d in self.listing():  # (before the name: saving a routine again under its own name is the same answer as under another)
            if d.get("id") == doc["id"]:
                raise NameTaken(
                    f"this compiled routine is already saved as {d['name']!r}",
                    d["name"],
                )
        for f in (self.doc_file(name), self.samples_file(name)):
            if f.exists():
                raise NameTaken(
                    f"routine name {name!r} is taken ({f.name} is there)", name
                )
        samples = self.samples_file(name)
        try:
            durable.write_file(
                samples, lambda out: out.write(r.samples.tobytes()), exclusive=True
            )
        except FileExistsError:
            raise NameTaken(
                f"routine name {name!r} was taken while it was saved", name
            ) from None
        try:
            durable.write_file(
                self.doc_file(name),
                lambda out: out.write(json.dumps(doc, allow_nan=False).encode()),
                exclusive=True,
            )
        except BaseException:
            samples.unlink(
                missing_ok=True
            )  # (ours: the exclusive write above is what created it)
            raise
        return doc

    def delete(self, name: str) -> None:
        """Move routine `name` (its document, then its table) into the folder's trash. FileNotFoundError: there is none. Nothing is unlinked."""
        with self._exclusive():
            parts = [
                f for f in (self.doc_file(name), self.samples_file(name)) if f.exists()
            ]
            if not self.doc_file(name).exists():
                raise FileNotFoundError(f"routine {name!r}: there is no such routine")
            dest = durable.free_name(
                self.root / TRASH / f"{time.strftime('%Y%m%d-%H%M%S')}-{name}"
            )
            try:
                durable.move_all(parts, dest)
            except FileNotFoundError:
                raise FileNotFoundError(
                    f"routine {name!r}: it was deleted meanwhile"
                ) from None
