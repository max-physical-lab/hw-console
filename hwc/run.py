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
import os
import threading
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from hwc.project import ConfigError
from hwc.robot import robot_hash
from hwc.schemas import Problem, validate
from hwc.wire import QUAT_TOL

SCHEMA = "hwc.run/1"
OLD_KEYS = ("joints", "pose", "setpoint")  # what the files recorded before hwc.run/1 carry in place of schema/q/base


def make(robot: Mapping[str, Any], *, name: str, label: str, fps: float, t: Sequence[float], q: Sequence[Sequence[float]],
         base: Sequence[Mapping[str, Any]] | None = None, scene: str = "default", meta: Mapping[str, Any] | None = None,
         extra: Mapping[str, Sequence[Any]] | None = None) -> dict[str, Any]:
    """A run document for `robot` (the parsed robot.json); the arrays are taken as they are (round them to the wire's digits first)."""
    doc: dict[str, Any] = {"schema": SCHEMA, "name": name, "label": label, "robot": robot["id"], "robot_hash": robot_hash(dict(robot)),
                           "scene": scene, "fps": fps, "t": list(t), "q": [list(r) for r in q]}
    if base is not None:
        doc["base"] = [dict(b) for b in base]
    if meta is not None:
        doc["meta"] = dict(meta)
    if extra is not None:
        doc["extra"] = {k: list(v) for k, v in extra.items()}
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


def check(doc: Any, robot: Mapping[str, Any] | None = None) -> list[Problem]:
    """Every problem of a run document; with `robot` (the parsed robot.json) also that it is a run of that robot: id, hash, scene,
    one value per joint, a base of its kind. [] means the page can play it."""
    if isinstance(doc, Mapping) and (old := _old_format(doc)):
        return [old]
    found = validate("run", doc)
    if found:
        return found
    out: list[Problem] = []
    n = len(doc["t"])
    t = doc["t"]
    if any(not math.isfinite(x) for x in t) or any(b <= a for a, b in zip(t, t[1:], strict=False)):
        out.append(Problem("t", "must be finite and strictly increasing", "sample times in sim seconds, one per frame"))
    arrays = {"q": doc["q"], **({"base": doc["base"]} if "base" in doc else {}), **{f"extra.{k}": v for k, v in doc.get("extra", {}).items()}}
    out += [Problem(k, f"has {len(v)} entries, t has {n}: one entry per frame", f"cut or pad {k} to {n} entries") for k, v in arrays.items() if len(v) != n]
    widths = {len(r) for r in doc["q"]}
    if len(widths) > 1:
        out.append(Problem("q", f"rows have different lengths {sorted(widths)}: one rad per joint, every frame"))
    elif _bad_number(doc["q"]):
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


def write(path: str | Path, doc: dict[str, Any], robot: Mapping[str, Any] | None = None) -> Path:
    """Check `doc` (against `robot` when given) and write it as compact JSON. NaN is refused: a diverged run is not a recording.
    The file is written whole or not at all (<name>.json.part, then renamed): a crash never leaves a half run behind."""
    try:
        text = json.dumps(doc, separators=(",", ":"), allow_nan=False)
    except ValueError as e:
        raise ConfigError(str(path), [Problem("", f"holds NaN or inf ({e})", "stop recording where the plant or policy diverged")]) from e
    if problems := check(json.loads(text), robot):
        raise ConfigError(str(path), problems)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(".json.part")  # not *.json: write_index never takes it for a run
    try:
        part.write_text(text)
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)
    return path


def _index_entry(f: Path) -> dict[str, str]:
    """One run file's line in the index: {name, label}; a file that cannot be a run (unreadable, truncated, not JSON, not an
    object) is {name, label: name, invalid: why}, and the replay page lists it disabled with that reason."""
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


def write_index(directory: str | Path) -> list[dict[str, str]]:
    """<directory>/index.json: [{name, label}] of every run file there, newest first (the replay page's list). A file that is not
    JSON, or not an object, does not stop the others: it is listed with `invalid` (the reason), which the page shows disabled.
    The index is written whole or not at all (a page fetching it meanwhile never reads half of it)."""
    d = Path(directory)
    files = sorted((f for f in d.glob("*.json") if f.name != "index.json"), key=lambda f: f.stat().st_mtime, reverse=True)
    index = [_index_entry(f) for f in files]
    tmp = d / f"index.json.{os.getpid()}.{threading.get_ident()}.tmp"  # not *.json; its own per writer (two servers, one directory)
    try:
        tmp.write_text(json.dumps(index))
        os.replace(tmp, d / "index.json")
    finally:
        tmp.unlink(missing_ok=True)
    return index
