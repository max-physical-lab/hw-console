"""tol.json: per-metric tolerances. `{"metric": [rel, abs_floor]}`; two values agree iff |a - b| <= max(rel * |b|, floor).

`b` is the reference (the expected value), so the relative part scales with it; the floor keeps a reference near zero
from demanding bit equality. NaN agrees with nothing, and equal infinities agree."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from pathlib import Path

from hwc.project import ConfigError
from hwc.schemas import Problem

EXAMPLE = '{"q_err_rad": [0.01, 1e-6], "base_z_mm": [0.0, 0.05]}'
Table = Mapping[str, tuple[float, float]]


def _num(x: object) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0


def parse(doc: object, file: str = "tol.json") -> dict[str, tuple[float, float]]:
    """A parsed tol.json as a table; ConfigError names each bad entry."""
    if not isinstance(doc, dict):
        raise ConfigError(file, [Problem("", f"must be an object metric -> [rel, abs_floor], got {type(doc).__name__}", f"start from {EXAMPLE}")])
    bad: list[Problem] = []
    table: dict[str, tuple[float, float]] = {}
    for metric, v in doc.items():
        if isinstance(v, list) and len(v) == 2 and all(_num(x) for x in v):
            table[metric] = (float(v[0]), float(v[1]))
        else:
            bad.append(Problem(metric, f"must be [rel, abs_floor], two finite numbers >= 0, got {v!r}", f'"{metric}": [0.01, 1e-6]'))
    if bad:
        raise ConfigError(file, bad)
    return table


def load(path: str | Path) -> dict[str, tuple[float, float]]:
    p = Path(path)
    try:
        doc = json.loads(p.read_text())
    except FileNotFoundError:
        raise ConfigError(str(p), [Problem("", f"{p.name!r} does not exist at {p}", f"create it, e.g. {EXAMPLE}")]) from None
    except json.JSONDecodeError as e:
        raise ConfigError(str(p), [Problem("", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}")]) from e
    return parse(doc, str(p))


def limit(metric: str, b: float, table: Table) -> float:
    """The largest |a - b| that still agrees."""
    if metric not in table:
        raise ConfigError("tol.json", [Problem(metric, f"is not a metric of the table. Metrics: {', '.join(table) or '(none)'}", f'add "{metric}": [0.01, 1e-6]')])
    rel, floor = table[metric]
    return max(rel * abs(b), floor)


def agree(metric: str, a: float, b: float, table: Table) -> bool:
    lim = limit(metric, b, table)  # also validates the metric, equal values or not
    return a == b or abs(a - b) <= lim
