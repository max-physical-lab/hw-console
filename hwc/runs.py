"""A hub's recorded runs on disk: one bundle a run, its tape (`tapes/<name>.tape.mcap`, the record), its replay document
(`runs/<name>.json`, hwc.run/1) and its manifest (`tapes/<name>.manifest.json`: what the run is, so a list never opens a tape). `trash` moves a
bundle to `trash/<stamp>-<name>/`: a raw record is never deleted by a button, and nothing empties the trash. A machine that keeps files
elsewhere too subclasses `Folder`; what it calls a run (`titled`) and reads of a manifest (`fields`) are its own."""

from __future__ import annotations

import json
import os
import re
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from hwc import runindex
from hwc.ops import durable
from hwc.tape import names

NAME = re.compile(r"(?!index$)[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")


class Folder:
    """The bundles under `state`."""

    def __init__(self, state: Path) -> None:
        self.state = Path(state)
        self.runs, self.tapes, self.trash = self.state / "runs", self.state / "tapes", self.state / "trash"

    def find(self, *local: Path) -> Path:
        """The first of `local` that is there; none: the first (where it would be written)."""
        return next((f for f in local if f.is_file()), local[0])

    def tape(self, name: str) -> Path:
        return self.find(self.tapes / (name + names.SUFFIX), self.tapes / (name + names.OLD_SUFFIX))

    def document(self, name: str) -> Path:
        return self.find(self.runs / f"{name}.json")

    def manifest(self, name: str) -> Path:
        return self.find(self.tapes / f"{name}.manifest.json")

    def documents(self) -> list[Path]:
        return [f for f in self.runs.glob("*.json") if f.is_file() and f.name != "index.json"]

    def discard(self, name: str, parts: list[Path]) -> Path:
        """Move `parts` together into one trash entry."""
        dest = durable.free_name(self.trash / f"{time.strftime('%Y%m%d-%H%M%S')}-{name}")
        self.trash.mkdir(parents=True, exist_ok=True)
        durable.move_all(parts, dest)
        return dest


Titled = Callable[[Mapping[str, Any]], dict]


def titled(entry: Mapping[str, Any]) -> dict:
    """What a person calls the run, and whether the hub made it unasked: {title, auto}."""
    return {"title": str(entry.get("label") or entry["name"]), "auto": False}


def write_manifest(folder: Path, manifest: Mapping[str, Any]) -> Path:
    """`<folder>/<name>.manifest.json`, written whole or not at all."""
    out = folder / f"{manifest['name']}.manifest.json"
    part = out.with_name(out.name + f".{os.getpid()}.part")
    try:
        part.write_text(json.dumps(dict(manifest)))
        durable.replace_path(part, out)
    finally:
        part.unlink(missing_ok=True)
    return out


def manifest_of(files: Folder, doc: Path, schema: str) -> dict | None:
    """The manifest of the run document `doc`, or None. It is written after its document, so one whose `doc.bytes` is not the document's
    size is an earlier export's and is not used."""
    try:
        m = json.loads(files.manifest(doc.stem).read_text())
        size = doc.stat().st_size
    except (OSError, ValueError):
        return None
    if not isinstance(m, dict) or m.get("schema") != schema or not isinstance(m.get("doc"), dict) or m["doc"].get("bytes") != size:
        return None
    return m


Fields = Callable[[Path], "dict | None"]  # a document -> its manifest as this machine reads it


def _record(files: Folder, name: str, manifest: dict | None) -> Path:
    """The bundle's tape (an export can name a tape with another stem)."""
    tape = (manifest or {}).get("tape")
    leaf = tape.get("file") if isinstance(tape, dict) else None
    if isinstance(leaf, str) and Path(leaf).name == leaf and leaf.endswith((names.SUFFIX, names.OLD_SUFFIX)):
        return files.find(files.tapes / leaf)
    return files.tape(name)


def _entry(files: Folder, doc: Path, fields: Fields, title: Titled) -> dict | None:
    """One bundle's catalogue line: the manifest's, or (a run recorded before it) what its files say. None: the run left while it was read."""
    name = doc.stem
    try:
        stat = doc.stat()
    except FileNotFoundError:
        return None
    m = fields(doc)
    if m is not None:
        return {**m, **title(m), "at": stat.st_mtime, "tape_present": _record(files, name, m).is_file()}
    return {
        "name": name,
        "label": name,
        **title({"name": name}),
        "kind": None,
        "machine": None,
        "ended": None,
        "duration_s": None,
        "samples": None,
        "legacy": True,
        "at": stat.st_mtime,
        "tape_present": files.tape(name).is_file(),
        "doc": {"file": doc.name, "bytes": stat.st_size},
    }


def listing(files: Folder, fields: Fields, title: Titled = titled) -> list[dict]:
    """Every run, newest first."""
    rows = (e for f in files.documents() if (e := _entry(files, f, fields, title)) is not None)
    return sorted(rows, key=lambda e: e["at"], reverse=True)


def replay_index(files: Folder, fields: Fields, title: Titled = titled) -> list[dict]:
    """The replay page's list (hwc.runindex entries), newest first, each labelled with what every list calls the run, and when."""
    stamps = {}
    for doc in files.documents():
        try:
            stamps[doc] = doc.stat().st_mtime_ns
        except FileNotFoundError:
            continue

    def shown(doc: Path) -> dict | None:
        m = fields(doc)
        when = time.strftime("%m/%d %H:%M", time.localtime(stamps[doc] / 1e9))
        return None if m is None else {**m, "label": f"{title(m)['title']} · {when}"}

    return [
        runindex.index_entry(doc, lambda _name, path=doc: shown(path))
        for doc in sorted(stamps, key=stamps.__getitem__, reverse=True)
    ]


def trash(files: Folder, name: str, fields: Fields) -> list[str]:
    """Move the bundle's parts to the trash together, document last; their names. FileNotFoundError: there is no such run."""
    doc = files.document(name) if NAME.fullmatch(name) else None
    if doc is None or not doc.is_file():
        raise FileNotFoundError(f"run {name!r}: there is no such recording")
    tape = _record(files, name, fields(doc))
    parts = [f for f in (tape, files.manifest(name)) if f.is_file()]
    parts.append(doc)
    files.discard(name, parts)
    return [f.name for f in parts]
