"""Joints the settings declare, for a design whose parts are all fixed together: hwc.json sim.joints.<name> with `parts`
(name patterns), `point` (mm) and `axis` (the design's coordinates), `parent` (another declared joint, or "base"),
`slides`, and the usual `limits` and `servo`. The export is rewritten before it is read; and a design with no joint at all
gets a list of what it has, to write those lines from."""

from __future__ import annotations

import fnmatch
from collections.abc import Mapping
from typing import Any

import numpy as np

from hwc.project import ConfigError
from hwc.schemas import Problem
from hwc.sim.design import BASE, _mesh, _Sets, name_of

ROUND = ("shaft", "axle", "pin", "bearing", "bore", "horn", "hub", "wheel")  # a part so named turns about its own axis
SHOWN = 40


def _bad(name: str, message: str, fix: str) -> ConfigError:
    return ConfigError("hwc.json", [Problem(f"sim.joints.{name}", message, fix)])


def _claims(names: list[str], declared: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """body index -> the declared joint that carries it (BASE: none does); a later declaration takes from an earlier."""
    owner = [BASE] * len(names)
    for joint, table in declared.items():
        if name_of(joint) != joint or joint == BASE:
            raise _bad(joint, "is no joint name", "lower-case letters, digits and '_'")
        if missing := [k for k in ("point", "axis") if k not in table]:
            raise _bad(joint, f"has parts but no {missing[0]!r}", '"point": [x, y, z] mm, "axis": [x, y, z], in the design\'s coordinates')
        patterns = [p.replace("[", "[[]") for p in table["parts"]]  # "bearing[0]" is a part's name, not a set
        hits = [i for i, n in enumerate(names) if any(fnmatch.fnmatch(n, p) for p in patterns)]
        if not hits:
            raise _bad(joint, f"no part matches {table['parts']}", f"the design's parts start with: {', '.join(sorted({n.split('.')[0] for n in names})[:SHOWN])}")
        for i in hits:
            owner[i] = joint
    return owner


def declare(doc: dict, declared: Mapping[str, Mapping[str, Any]]) -> dict:
    """The export with each declared joint's parts cut free as one group hung on its parent by that hinge."""
    names = [n for n, _ in doc["plan"]["bodies"]]
    owner = [*_claims(names, declared), BASE]  # the last one: the ground
    linkage = doc["plan"]["linkage"]
    ids = lambda j: [len(names) if e["body"] is None else e["body"] for e in j["ends"]]
    same = lambda j: len({owner[i] for i in ids(j)}) == 1
    joints = [j for j in linkage["joints"] if same(j)]
    joined = _Sets(len(owner))
    for j in joints:
        joined.join(*ids(j))
    rep: dict[str, int] = {}
    for group in {owner[i] for i in range(len(owner))}:
        mine = [i for i, o in enumerate(owner) if o == group]
        sizes = [joined.find(i) for i in mine]
        rep[group] = max(mine, key=lambda i: sizes.count(joined.find(i)))
        for i in mine:  # what the cut left loose stays fixed to its own group
            if joined.find(i) != joined.find(rep[group]):
                joined.join(rep[group], i)
                joints.append({"ends": [{"body": _body(rep[group], names)}, {"body": _body(i, names)}], "hinges": {"start": 0, "end": 0}})
    turned = list(doc["joints"])
    for name, table in declared.items():
        parent = table.get("parent", BASE)
        if parent not in rep or parent == name:
            raise _bad(name, f"parent {parent!r} is not a declared joint", f'one of {", ".join(rep)}')
        joints.append({"ends": [{"body": _body(rep[parent], names)}, {"body": _body(rep[name], names)}],
                       "hinges": {"start": len(turned), "end": len(turned) + 1}})
        turned.append({"name": name, "slides": bool(table.get("slides")), "value": 0, "limits": table.get("limits"),
                       "axis": [table["point"], table["axis"]]})
    closes = [c for c in linkage.get("closes", []) if same(c[0])]
    return {**doc, "joints": turned, "plan": {**doc["plan"], "linkage": {**linkage, "joints": joints, "closes": closes}}}


def _body(i: int, names: list[str]) -> int | None:
    return None if i == len(names) else i


def candidates(doc: dict, motors: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """What a joint can be declared from: the design's groups of parts, its motors and its round parts, each with where it is."""
    shapes: dict[str, np.ndarray] = {}
    groups: dict[str, list[np.ndarray]] = {}
    marks = []
    for body in doc["bodies"]:
        name = body["id"].split("#", 1)[1]
        v = _mesh(doc, shapes, body).reshape(-1, 3)
        groups.setdefault(name.split(".")[0], []).append(v)
        label = f'{name} {body["path"][-1]}'.lower()
        motor = next((k for k, s in motors.items() if any(m in label for m in s["match"])), None)
        if motor or any(w in label for w in ROUND):
            size, middle = np.ptp(v, axis=0), (v.min(0) + v.max(0)) / 2
            pairs = [(abs(size[a] - size[b]) / max(size[a], size[b], 1e-9), 3 - a - b) for a, b in ((0, 1), (0, 2), (1, 2))]
            off, odd = min(pairs)
            marks.append(f"  {name}: {'motor ' + motor if motor else 'round'} at {_at(middle)}"
                         + (f", axis likely {'xyz'[odd]}" if off < 0.05 else ""))
    if len(groups) < 2:  # one assembly holds everything: its parts, the big ones first
        groups = {body["id"].split("#", 1)[1]: [_mesh(doc, shapes, body).reshape(-1, 3)] for body in doc["bodies"]}
    lines = ["groups of parts (a pattern like 'name*' takes one):"]
    for name, vs in sorted(groups.items(), key=lambda g: -float(np.prod(np.ptp(np.concatenate(g[1]), axis=0) + 1)))[:SHOWN]:
        v = np.concatenate(vs)
        lines.append(f"  {name}: {len(vs)} parts, centre {_at((v.min(0) + v.max(0)) / 2)}, size {_at(np.ptp(v, axis=0))} mm")
    return lines + (["motors and round parts (where a joint usually is):", *marks[:SHOWN]] if marks else [])


def _at(v: np.ndarray) -> str:
    return "[" + ", ".join(f"{x:.0f}" for x in v) + "]"
