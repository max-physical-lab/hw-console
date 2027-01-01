"""The directory index of recorded runs: <directory>/index.json, the replay page's list of the hwc.run/1 files there (hwc.run writes
and checks the files)."""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from hwc.ops import durable
from hwc.run import old_format

_PARSED: dict[tuple[str, int, int], dict[str, str]] = {}  # (path, mtime_ns, size) -> its index line: an unchanged run file is not parsed again
_PARSED_MAX = 4096


def _index_entry(f: Path) -> dict[str, str]:
    """One run file's line in the index: {name, label}; a file that cannot be a run (unreadable, truncated, not JSON, not an
    object) is {name, label: name, invalid: why}, and the replay page lists it disabled with that reason. The line is kept by the file's
    (path, mtime, size): a run file is written whole and renamed into place (write), so those three change with its content, and
    write_index after every save does not parse every earlier run again (hw-console issue #10: a 120 s run is about 20 MB)."""
    try:
        st = f.stat()
    except OSError as e:
        return {"name": f.stem, "label": f.stem, "invalid": f"cannot read: {e.strerror}"}
    key = (str(f), st.st_mtime_ns, st.st_size)
    if (hit := _PARSED.get(key)) is not None:
        return dict(hit)
    entry = _index_line(f)
    if len(_PARSED) >= _PARSED_MAX:
        _PARSED.clear()
    _PARSED[key] = entry
    return dict(entry)


def _index_line(f: Path) -> dict[str, str]:
    try:
        doc = json.loads(f.read_text())
    except OSError as e:
        return {"name": f.stem, "label": f.stem, "invalid": f"cannot read: {e.strerror}"}
    except (json.JSONDecodeError, UnicodeDecodeError, RecursionError) as e:
        return {"name": f.stem, "label": f.stem, "invalid": f"not valid JSON ({e}): a truncated or half-written file?"}
    if not isinstance(doc, dict):
        return {"name": f.stem, "label": f.stem, "invalid": f"not a run file: a JSON object is expected, this is a {type(doc).__name__}"}
    label = doc.get("label")
    entry = {"name": f.stem, "label": label if isinstance(label, str) else f.stem}
    if (old := old_format(doc)) is not None:  # another format (or none): listed, disabled with why
        entry["invalid"] = f"\"schema\" {old.message}"
    meta = doc.get("meta")
    if isinstance(meta, dict) and isinstance(meta.get("kind"), str):
        entry["kind"] = meta["kind"]  # an index column only (the page may group by it), not a hwc.run/1 field
    return entry


def index_entry(f: Path, known: Callable[[str], Mapping[str, Any] | None] | None = None) -> dict[str, str]:
    """A run file's index line: from `known` (the producer's record of the run, its manifest: `label`, `kind`) when it has one, else from
    the file itself (_index_entry: parsed). A known record is the one the producer wrote with the file, so the same line either way."""
    fields = None if known is None else known(f.stem)
    if fields is None:
        return _index_entry(f)
    label = fields.get("label")
    entry = {"name": f.stem, "label": label if isinstance(label, str) else f.stem}
    if isinstance(fields.get("kind"), str):
        entry["kind"] = fields["kind"]
    return entry


def write_index(directory: str | Path, known: Callable[[str], Mapping[str, Any] | None] | None = None) -> list[dict[str, str]]:
    """<directory>/index.json: [{name, label}] of every run file there, newest first (the replay page's list). `known(name)`: the run's
    record kept by its producer (its label and kind), or None: the file is then parsed (index_entry). A file that is not JSON, or not an object,
    does not stop the others: it is listed with `invalid` (the reason), which the page shows disabled. The index is written whole or not at
    all, its temporary its own per writer (two servers, one directory; a page fetching it meanwhile never reads half of it)."""
    d = Path(directory)
    files = sorted((f for f in d.glob("*.json") if f.name != "index.json"), key=lambda f: f.stat().st_mtime, reverse=True)
    index = [index_entry(f, known) for f in files]
    durable.replace_file(d / "index.json", json.dumps(index).encode(), fullsync=False)
    return index
