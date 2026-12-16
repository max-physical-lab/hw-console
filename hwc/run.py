"""hwc.run/1: the recorded-run file the replay page plays (served from the consumer's /runs/), written and checked here.

    {"schema": "hwc.run/1", "name", "label", "robot": id, "robot_hash", "scene", "fps",
     "t": [s …], "q": [[rad × N] …], "base": [{p,quat} | {pose} …]?, "meta": {…}?, "extra": {name: [one entry per frame] …}?}

One entry per frame in t, q, base and every `extra` array; the units are the wire's (mm, rad, s, quaternion [w,x,y,z]). `q` is
in robot.json joints order and `base` has the shape of the wire's frame.base for the robot's base kind (omitted: fixed). A
consumer's own per-frame arrays go under `extra` (a ball, an estimate); what is not per frame (a case, metrics, a wall) goes
under `meta`. The page draws q and base with the tree FK and hands `extra` to the consumer's own layer."""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

from hwc.ops import durable
from hwc.project import ConfigError
from hwc.robot import robot_hash
from hwc.schemas import Problem, validate
from hwc.wire import QUAT_TOL

SCHEMA = "hwc.run/1"
OLD_KEYS = ("joints", "pose", "setpoint")  # what the files recorded before hwc.run/1 carry in place of schema/q/base
NUMBER_TYPES = (int, float)  # the exact types the fast path reads as "number" (bool is its own type, so it takes the schema's path)


def make(robot: Mapping[str, Any], *, name: str, label: str, fps: float, t: Sequence[float] | np.ndarray,
         q: Sequence[Sequence[float]] | np.ndarray, base: Sequence[Mapping[str, Any]] | None = None, scene: str = "default",
         meta: Mapping[str, Any] | None = None, extra: Mapping[str, Sequence[Any] | np.ndarray] | None = None) -> dict[str, Any]:
    """A run document for `robot` (the parsed robot.json); the arrays are taken as they are (round them to the wire's digits first).
    `q` and any `extra` value may be a numpy array, one row per frame: it is kept as it is, and `write` turns it into JSON one array at
    a time (a long run held as Python floats is several times the size of its arrays)."""
    doc: dict[str, Any] = {"schema": SCHEMA, "name": name, "label": label, "robot": robot["id"], "robot_hash": robot_hash(dict(robot)),
                           "scene": scene, "fps": fps, "t": t.tolist() if isinstance(t, np.ndarray) else list(t),
                           "q": q if isinstance(q, np.ndarray) else [list(r) for r in q]}
    if base is not None:
        doc["base"] = [dict(b) for b in base]
    if meta is not None:
        doc["meta"] = dict(meta)
    if extra is not None:
        doc["extra"] = {k: v if isinstance(v, np.ndarray) else list(v) for k, v in extra.items()}
    return doc


def _old_format(doc: Mapping[str, Any]) -> Problem | None:
    if doc.get("schema") == SCHEMA:
        return None
    seen = [k for k in OLD_KEYS if k in doc]
    why = f"is {doc['schema']!r}" if "schema" in doc else "is missing" + (f": this file has {', '.join(seen)} and is from before hwc.run/1" if seen else "")
    return Problem("schema", f"{why}; the replay page plays {SCHEMA} only", "record the run again with the producer (it writes hwc.run/1); old files are not converted")


def _bad_number(rows: Sequence[Any]) -> bool:
    return any(not isinstance(x, (int, float)) or not math.isfinite(x) for r in rows for x in r)


def _check_base(base: Sequence[Mapping[str, Any]], kind: str) -> list[Problem]:
    out: list[Problem] = []
    need = {"free": ("p", "quat"), "euler6": ("pose",)}[kind]
    hint = {"free": '{"p": [x,y,z mm], "quat": [w,x,y,z]}', "euler6": '{"pose": [x,y,z mm, roll,pitch,yaw deg]}'}[kind]
    for i, b in enumerate(base):
        miss = [k for k in need if k not in b]
        if miss:
            out.append(Problem(f"base[{i}]", f"the robot has a {kind} base: missing {', '.join(miss)}", f'"base": [{hint}, …]'))
            break
        if _bad_number([b[k] for k in need]):
            out.append(Problem(f"base[{i}]", "contains NaN, inf or a non-number"))
            break
        if kind == "free" and abs(math.sqrt(sum(x * x for x in b["quat"])) - 1) > QUAT_TOL:
            out.append(Problem(f"base[{i}].quat", f"is not a unit quaternion (the order is [w, x, y, z]; tolerance {QUAT_TOL})"))
            break
    return out


def _number_rows(q: Any) -> bool:
    """`q` as rows of numbers: a numeric 2-D array, or a list of lists of exact int/float."""
    if isinstance(q, np.ndarray):
        return q.ndim == 2 and q.dtype.kind in "fiu" and len(q) > 0
    return isinstance(q, list) and len(q) > 0 and all(type(r) is list and all(type(x) in NUMBER_TYPES for x in r) for r in q)


def _plain(doc: Any) -> bool:
    """True when `t` is a list of numbers and `q` rows of numbers (_number_rows), of the exact types jsonschema calls "number" (int or
    float), with at least one entry each: the arrays the schema checks item by item, which numpy checks here instead. Anything else
    (a bool, None, a string, a numpy scalar, an empty array) takes the schema's own path, which says what is wrong."""
    if not isinstance(doc, dict):
        return False
    t = doc.get("t")
    return isinstance(t, list) and len(t) > 0 and all(type(x) in NUMBER_TYPES for x in t) and _number_rows(doc.get("q"))


def check(doc: Any, robot: Mapping[str, Any] | None = None) -> list[Problem]:
    """Every problem of a run document; with `robot` (the parsed robot.json) also that it is a run of that robot: id, hash, scene,
    one value per joint, a base of its kind. [] means the page can play it. The sample times and the joints are read as numpy arrays
    when they are plain numbers (_plain); otherwise the schema checks the whole document, and the problems are the schema's."""
    if isinstance(doc, Mapping) and (old := _old_format(doc)):
        return [old]
    plain = _plain(doc)
    # (the schema's item checks of t and q pass for every plain array: the placeholders stand in for them, so the schema runs on the rest)
    seen = {**doc, "t": [0.0], "q": [[0.0]]} if plain else doc
    if isinstance(extra := doc.get("extra") if isinstance(doc, Mapping) else None, Mapping):  # (an array is a JSON array: the schema asks no more of one)
        seen = {**seen, "extra": {k: [] if isinstance(v, np.ndarray) and v.ndim else v for k, v in extra.items()}}
    found = validate("run", seen)
    if found:
        return found
    out: list[Problem] = []
    n = len(doc["t"])
    t = doc["t"]
    if plain:
        tt = np.asarray(t, float)
        bad_t = not np.isfinite(tt).all() or bool((np.diff(tt) <= 0).any())  # (finite values: b - a is 0 exactly when b == a)
    else:
        bad_t = any(not math.isfinite(x) for x in t) or any(b <= a for a, b in zip(t, t[1:], strict=False))
    if bad_t:
        out.append(Problem("t", "must be finite and strictly increasing", "sample times in sim seconds, one per frame"))
    arrays = {"q": doc["q"], **({"base": doc["base"]} if "base" in doc else {}), **{f"extra.{k}": v for k, v in doc.get("extra", {}).items()}}
    out += [Problem(k, f"has {len(v)} entries, t has {n}: one entry per frame", f"cut or pad {k} to {n} entries") for k, v in arrays.items() if len(v) != n]
    widths = {len(r) for r in doc["q"]}
    if len(widths) > 1:
        out.append(Problem("q", f"rows have different lengths {sorted(widths)}: one rad per joint, every frame"))
    elif (not np.isfinite(np.asarray(doc["q"], float)).all()) if plain else _bad_number(doc["q"]):
        out.append(Problem("q", "contains NaN, inf or a non-number"))
    if robot is None:
        return out
    if doc["robot"] != robot["id"]:
        out.append(Problem("robot", f"is {doc['robot']!r}, robot.json is {robot['id']!r}"))
    elif doc["robot_hash"] != robot_hash(dict(robot)):
        out.append(Problem("robot_hash", "does not match robot.json: the run was recorded on another build of the robot", "record it again after `hwc build`"))
    if doc["scene"] not in robot["scenes"]:
        out.append(Problem("scene", f"{doc['scene']!r} is not a scene of robot.json: {', '.join(robot['scenes'])}"))
    joints = len(robot["joints"])
    if widths and widths != {joints}:
        out.append(Problem("q", f"rows have {sorted(widths)} entries, robot.json has {joints} joints (joints order)", f"one rad per joint: {joints} values"))
    kind = robot["kin"]["base"]["kind"]
    if kind == "fixed" and "base" in doc:
        out.append(Problem("base", "the robot has a fixed base: omit the key"))
    elif kind != "fixed" and "base" not in doc:
        out.append(Problem("base", f"the robot has a {kind} base: one entry per frame"))
    elif kind != "fixed" and len(doc["base"]) == n:
        out += _check_base(doc["base"], kind)
    return out


def read(path: str | Path, robot: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """The run file, checked; a ConfigError (file + Problems, each with a fix) when it is not playable."""
    name = str(path)
    try:
        doc = json.loads(Path(path).read_text())
    except OSError as e:
        raise ConfigError(name, [Problem("", f"cannot read: {e.strerror}")]) from e
    except json.JSONDecodeError as e:
        raise ConfigError(name, [Problem("", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}")]) from e
    if problems := check(doc, robot):
        raise ConfigError(name, problems)
    return doc


def _as_read_back(doc: dict[str, Any]) -> dict[str, Any]:
    """The document as json.loads gives it back, for the arrays the schema reads: a tuple is a JSON array too (json.dumps writes it as
    one), so the top-level arrays, the q rows and a base entry's arrays are lists here. Everything else is the same object."""
    lists = {k: list(v) for k, v in doc.items() if k in ("t", "q", "base", "extra") and isinstance(v, tuple)}
    out = {**doc, **lists}
    if isinstance(out.get("q"), list):
        out["q"] = [list(r) if isinstance(r, tuple) else r for r in out["q"]]
    if isinstance(out.get("base"), list):
        out["base"] = [{k: list(v) if isinstance(v, tuple) else v for k, v in b.items()} if isinstance(b, dict) else b for b in out["base"]]
    return out


def _array_as_json(v: Any) -> list:
    """json.dumps's hook for a numpy array of the document (make keeps `q` and `extra` arrays): its lists live only while it is encoded."""
    if isinstance(v, np.ndarray):
        return v.tolist()
    raise TypeError(f"{type(v).__name__} is not JSON serializable")


def write(path: str | Path, doc: dict[str, Any], robot: Mapping[str, Any] | None = None) -> Path:
    """Check `doc` (against `robot` when given) and write it as compact JSON. NaN is refused: a diverged run is not a recording.
    The file is written whole or not at all (hwc.ops.durable: a hidden temporary beside it, then renamed): a crash never leaves a half run behind."""
    try:
        text = json.dumps(doc, separators=(",", ":"), allow_nan=False, default=_array_as_json)
    except ValueError as e:
        raise ConfigError(str(path), [Problem("", f"holds NaN or inf ({e})", "stop recording where the plant or policy diverged")]) from e
    if problems := check(_as_read_back(doc), robot):  # (the file's own reading, without parsing the text again)
        raise ConfigError(str(path), problems)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    durable.replace_file(path, text.encode(), fullsync=False)  # (its temporary is hidden and .tmp: write_index never takes it for a run)
    return path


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
    if (old := _old_format(doc)) is not None:  # another format (or none): listed, disabled with why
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
