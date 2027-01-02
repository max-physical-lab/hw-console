"""Joints the settings declare, for a design whose parts are all fixed together: hwc.json sim.joints.<name> with `parts`
(name patterns), `point` (mm) and `axis` (the design's coordinates), `parent` (another declared joint, or "base"),
`slides`, and the usual `limits` and `servo`. The export is rewritten before it is read; and a design with no joint at all
gets a list of what it has and the joints its coaxial round parts suggest (hwc.sim.roundness)."""

from __future__ import annotations

import fnmatch
import json
from collections.abc import Mapping
from typing import Any

import numpy as np

from hwc.project import ConfigError
from hwc.schemas import Problem
from hwc.sim.design import BASE, _mesh, _Sets, name_of
from hwc.sim.roundness import round_of, suggest

SHOWN = 40  # names shown when a pattern matches nothing
LISTED = 300  # parts listed


def _bad(name: str, message: str, fix: str) -> ConfigError:
    return ConfigError("hwc.json", [Problem(f"sim.joints.{name}", message, fix)])


def _claims(names: list[str], paths: Mapping[str, list[str]], declared: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """body index -> the declared joint that carries it (BASE: none does); a later declaration takes from an earlier."""
    owner = [BASE] * len(names)
    for joint, table in declared.items():
        if name_of(joint) != joint or joint == BASE:
            raise _bad(joint, "is no joint name", "lower-case letters, digits and '_'")
        if missing := [k for k in ("point", "axis") if k not in table]:
            raise _bad(joint, f"has parts but no {missing[0]!r}", '"point": [x, y, z] mm, "axis": [x, y, z], in the design\'s coordinates')
        patterns = [p.replace("[", "[[]") for p in table["parts"]]  # "bearing[0]" is a part's name, not a set
        hits = [i for i, n in enumerate(names) if any(fnmatch.fnmatch(x, p) for p in patterns for x in (n, *paths.get(n, ())))]
        if not hits:
            raise _bad(joint, f"no part matches {table['parts']}", f"the design's parts start with: {', '.join(sorted({n.split('.')[0] for n in names})[:SHOWN])}")
        for i in hits:
            owner[i] = joint
    return owner


def declare(doc: dict, declared: Mapping[str, Mapping[str, Any]]) -> dict:
    """The export with each declared joint's parts cut free as one group hung on its parent by that hinge."""
    names = [n for n, _ in doc["plan"]["bodies"]]
    paths = {b["id"].split("#", 1)[1]: b["path"][1:] for b in doc["bodies"]}  # the first is the whole design
    owner = [*_claims(names, paths, declared), BASE]  # the last one: the ground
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


def candidates(doc: dict, motors: Mapping[str, Mapping[str, Any]]) -> tuple[list[str], dict[str, dict]]:
    """What a joint can be declared from: every part with its place (a round one's radius and exact axis), and the
    joints suggested from them. -> (the lines, sim.joints)."""
    shapes: dict[str, np.ndarray] = {}
    bodies = {b["id"].split("#", 1)[1]: b for b in doc["bodies"]}
    rounds, labels, driven, lines = {}, {}, set(), []
    for name in (n for n, _ in doc["plan"]["bodies"] if n in bodies):
        tris = _mesh(doc, shapes, bodies[name])
        v = tris.reshape(-1, 3)
        whole = f"{name} {bodies[name]['path'][-1]}".lower()
        labels[name] = f"{name.split('.')[-1]} {bodies[name]['path'][-1]}".lower()  # not the assembly's name ("gearbox")
        motor = next((k for k, s in motors.items() if any(m in whole for m in s["match"])), None)
        if motor:
            driven.add(name)
        rounds[name] = r = round_of(tris)
        what = (f"centre {_at(r.centre)}, radius {r.radius:.1f}, axis {_at(r.axis, 3)}" if r
                else f"centre {_at((v.min(0) + v.max(0)) / 2)}, size {_at(np.ptp(v, axis=0))}")
        lines.append(f"  {name}: {what}" + (f" (motor {motor})" if motor else ""))
    if len(lines) > LISTED:
        lines = [*lines[:LISTED], f"  ... {len(lines) - LISTED} more"]
    found = suggest(rounds, labels, driven)
    out = [f"parts (mm; \"parts\" takes names, '*' for any; {len(rounds)} in all):", *lines]
    if found:
        out += ["", "suggested from coaxial round parts (check which side turns, add what is fixed to it, set limits);",
                "paste into hwc.json sim, or run `hwc new` again with --accept:",
                '"joints": {\n' + ",\n".join(f'  "{n}": {json.dumps(t)}' for n, t in found.items()) + "\n}"]
    return out, found


def _at(v: np.ndarray, digits: int = 1) -> str:
    return "[" + ", ".join(f"{round(float(x), digits) + 0.0:g}" for x in v) + "]"
