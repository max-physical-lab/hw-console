"""Identity proofs for a change that must not move a result (a speed-up, a refactor, a move of code).

`record` calls the consumer's `parity.traj` ("module:function" in hwc.json), which returns `{key: array or JSON}` and
is called with the `--arg k=v` pairs as keyword arguments. The file stores one sha256 per key, so two refs can be compared
without keeping the data: `{"schema", "config", "hashes": {key: sha256}, "shapes": {key: "float64[300,3]"}}`.

An array hashes its dtype, its shape and its bytes (little-endian), so a reshaped or retyped array differs even when the
bytes do not; a JSON value hashes its canonical text. The key is the column name: a renamed key is a missing one.
`diff` fails on the hashes; a different config (the arguments, the function, the platform) is a warning, because bits
legitimately differ across platforms and a diff of runs with other arguments is a mistake worth naming."""

from __future__ import annotations

import hashlib
import importlib
import json
import platform
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from hwc.project import CALLABLE, ConfigError, Project
from hwc.schemas import Problem

SCHEMA = "hwc.parity/1"


def _fail(where: str, message: str, fix: str | None = None, file: str = "parity") -> ConfigError:
    return ConfigError(file, [Problem(where, message, fix)])


def _default(o: Any) -> Any:
    if isinstance(o, (np.ndarray, np.generic)):
        return o.tolist()
    raise TypeError(f"{type(o).__name__} is not JSON")


def hash_value(v: Any) -> tuple[str, str]:
    """(sha256, shape text) of one value: an array (numpy or anything numeric `np.asarray` makes a number array of), else JSON."""
    if isinstance(v, np.ndarray) and v.dtype.kind in "biufc":
        a = np.ascontiguousarray(v.astype(v.dtype.newbyteorder("<"), copy=False))
        head = f"{a.dtype.str}{list(a.shape)}"
        return hashlib.sha256(head.encode() + a.tobytes()).hexdigest(), f"{a.dtype.name}{list(a.shape)}"
    try:
        text = json.dumps(v, sort_keys=True, separators=(",", ":"), default=_default)
    except TypeError as e:
        raise TypeError(f"{e}: return numeric numpy arrays or JSON values") from e
    return hashlib.sha256(text.encode()).hexdigest(), "json"


def resolve(spec: str, root: Path | None = None):
    """The callable of 'module.path:function'; `root` (the project directory) is put on sys.path first."""
    if not CALLABLE.fullmatch(spec):
        raise _fail("parity.traj", f"{spec!r} must be 'module.path:function'", '"traj": "mypkg.identity:main"')
    mod, fn = spec.split(":")
    if root is not None and str(root) not in sys.path:
        sys.path.insert(0, str(root))
    try:
        return getattr(importlib.import_module(mod), fn)
    except ImportError as e:
        raise _fail("parity.traj", f"cannot import {mod!r}: {e}", f"make {mod} importable from {root or 'the current directory'}") from e
    except AttributeError:
        raise _fail("parity.traj", f"module {mod!r} has no function {fn!r}", f"define `def {fn}(**args) -> dict` in {mod}") from None


def environment() -> dict[str, str]:
    return {"platform": f"{sys.platform}-{platform.machine()}", "python": platform.python_version(), "numpy": np.__version__}


def record(traj_spec: str, args: dict[str, Any] | None = None, root: Path | None = None) -> dict[str, Any]:
    """Run the consumer's function and return the file's content."""
    args = args or {}
    out = resolve(traj_spec, root)(**args)
    if not isinstance(out, dict) or not out:
        raise _fail(traj_spec, f"returned {type(out).__name__}, expected a non-empty dict {{key: array or JSON}}", "return e.g. {'q': np.array(...), 'result': {...}}")
    hashes, shapes = {}, {}
    for key, v in out.items():
        try:
            hashes[key], shapes[key] = hash_value(v)
        except TypeError as e:
            raise _fail(f"{traj_spec}[{key!r}]", str(e), "convert the value with np.asarray(...) or .tolist()") from e
    return {"schema": SCHEMA, "config": {"traj": traj_spec, "args": args, **environment()}, "hashes": hashes, "shapes": shapes}


def record_project(project: Project, args: dict[str, Any] | None = None) -> dict[str, Any]:
    spec = (project.config.get("parity") or {}).get("traj")
    if spec is None:
        raise _fail("parity", "hwc.json has no parity.traj", '"parity": {"traj": "mypkg.identity:main"}', str(project.root / "hwc.json"))
    return record(spec, args, project.root)


def load(path: str | Path) -> dict[str, Any]:
    p = Path(path)
    try:
        doc = json.loads(p.read_text())
    except OSError as e:
        raise _fail("", f"cannot read: {e.strerror}", "record it first: `hwc parity record -o " + p.name + "`", str(p)) from e
    except json.JSONDecodeError as e:
        raise _fail("", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}", file=str(p)) from e
    if not isinstance(doc, dict) or doc.get("schema") != SCHEMA or not isinstance(doc.get("hashes"), dict):
        raise _fail("schema", f"is not a {SCHEMA} file (written by `hwc parity record`)", file=str(p))
    return doc


@dataclass
class Result:
    differ: list[dict[str, str]] = field(default_factory=list)  # in the order of A's keys, then keys only B has
    warnings: list[str] = field(default_factory=list)

    @property
    def same(self) -> bool:
        return not self.differ

    def dict(self) -> dict[str, Any]:
        return {"same": self.same, "first": self.differ[0]["key"] if self.differ else None, "differ": self.differ, "warnings": self.warnings}


def diff(a: dict[str, Any], b: dict[str, Any]) -> Result:
    r = Result()
    ca, cb = a.get("config", {}), b.get("config", {})
    for k in sorted(ca.keys() | cb.keys()):
        if ca.get(k) != cb.get(k):
            r.warnings.append(f"config.{k} differs: {ca.get(k)!r} vs {cb.get(k)!r}" + (" (bits may differ across platforms)" if k in ("platform", "numpy") else ""))
    sa, sb = a.get("shapes", {}), b.get("shapes", {})
    for key in [*a["hashes"], *(k for k in b["hashes"] if k not in a["hashes"])]:
        ha, hb = a["hashes"].get(key), b["hashes"].get(key)
        if ha == hb:
            continue
        why = "only in B" if ha is None else "only in A" if hb is None else f"shape {sa.get(key)} -> {sb.get(key)}" if sa.get(key) != sb.get(key) else "same shape, different bytes"
        r.differ.append({"key": key, "why": why, "a": (ha or "")[:12], "b": (hb or "")[:12]})
    return r


def text(r: Result, a: str, b: str) -> list[str]:
    lines = [f"warn  {w}" for w in r.warnings]
    lines += [f"DIFF  {d['key']}: {d['why']} ({d['a'] or '-'} vs {d['b'] or '-'})" for d in r.differ]
    lines.append(f"{'same' if r.same else 'DIFFERENT'}: {a} vs {b}" + ("" if r.same else f", first differing key {r.differ[0]['key']!r} of {len(r.differ)}"))
    return lines
