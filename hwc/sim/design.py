"""A 3D Builds design export (`model.export` to a .json: format "built 1") as a kinematic tree at zero joint angles.

The export says every part's triangles, colour and grams, how the parts are joined (a joint with no hinge is rigid) and
each hinge's line, value and limits. Rigid parts become one link, named after the joint that moves it; what no chain of
joints reaches is static. Lengths are mm, angles deg, as in the file."""

from __future__ import annotations

import base64
import fnmatch
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from hwc.project import ConfigError
from hwc.schemas import Problem

BASE, STATIC = "base", "static"


@dataclass(frozen=True)
class Joint:
    name: str
    slides: bool
    value: float  # where the export is posed
    limits: tuple[float, float] | None  # None: turns freely
    follows: tuple[str, float] | None  # (joint, ratio): moved by that joint


@dataclass(frozen=True)
class Part:
    title: str  # its instance, what the design calls it and its file (a bought motor's name is here)
    unit: str  # the instance it belongs to: the bodies of one imported motor share it
    tris: np.ndarray  # (n, 3, 3) mm at zero angles
    colour: str  # "#rrggbb"
    grams: float


@dataclass
class Link:
    name: str
    parent: str | None
    joints: list[tuple[Joint, np.ndarray, np.ndarray]] = field(default_factory=list)  # (joint, point mm, unit axis), at zero
    parts: list[Part] = field(default_factory=list)


def name_of(raw: str) -> str:
    return re.sub(r"[^a-z0-9_]+", "_", raw.lower()).strip("_")[:40]


def _motion(point: np.ndarray, axis: np.ndarray, value: float, slides: bool) -> np.ndarray:
    """4x4 of a joint moved by `value` (deg, or mm when it slides)."""
    out = np.eye(4)
    if slides:
        out[:3, 3] = axis * value
        return out
    a = np.radians(value)
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    out[:3, :3] = np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k
    out[:3, 3] = point - out[:3, :3] @ point
    return out


class _Sets:
    def __init__(self, n: int):
        self.up = list(range(n))

    def find(self, i: int) -> int:
        while self.up[i] != i:
            self.up[i] = i = self.up[self.up[i]]
        return i

    def join(self, a: int, b: int) -> None:
        self.up[self.find(b)] = self.find(a)


def _edges(doc: dict, names: list[str], kept: set[str], rigid: _Sets) -> list[tuple[int, int, range]]:
    """Joins the rigid pairs in `rigid`; -> the moving ones as (parent part, child part, its joints)."""
    moving = []
    for j in doc["plan"]["linkage"]["joints"]:
        a, b = (len(names) if e["body"] is None else e["body"] for e in j["ends"])  # an end without a body is the ground
        if any(i < len(names) and names[i] not in kept for i in (a, b)):
            continue
        hinges = range(j["hinges"]["start"], j["hinges"]["end"])
        if hinges:
            moving.append((a, b, hinges))
        else:
            rigid.join(a, b)
    return moving


def _joints(doc: dict) -> list[Joint]:
    hinges = doc["plan"]["linkage"].get("hinges", [])
    names = [name_of(j["name"]) for j in doc["joints"]]
    out = []
    for i, j in enumerate(doc["joints"]):
        follows = hinges[i].get("follows") if i < len(hinges) else None
        out.append(Joint(names[i], bool(j["slides"]), float(j["value"] or 0.0), tuple(j["limits"]) if j.get("limits") else None,
                         (names[follows[0]], float(follows[1])) if follows else None))
    return out


def _refused(message: str, fix: str = "leave parts out with hwc.json sim.omit, or write an MJCF and name it in sim.model") -> ConfigError:
    return ConfigError("design", [Problem("joints", message, fix)])


def _tree(moving: list, rigid: _Sets) -> tuple[int, dict[int, tuple[int, range]]]:
    """-> (the base: the unmoved group that carries the most, {child group: (parent group, its joints)} of what hangs on it)."""
    of: dict[int, tuple[int, range]] = {}
    for a, b, h in moving:
        edge = rigid.find(a), h
        if of.setdefault(rigid.find(b), edge) != edge:  # two different joints carry one body: a closed chain
            raise _refused("two different joints carry one body: closed chains are not imported")

    def root(g: int) -> int:
        seen = {g}
        while g in of:
            g = of[g][0]
            if g in seen:
                raise _refused("the moving joints form a loop: closed chains are not imported")
            seen.add(g)
        return g

    roots = {g: root(g) for g in of}
    carried = list(roots.values())
    base = max(carried, key=carried.count)
    if any(r != base for r in roots.values()):
        raise _refused("some moving joints do not hang on the base")
    return base, dict(of)


def _mesh(doc: dict, shapes: dict, body: dict) -> np.ndarray:
    if body["shape"] not in shapes:
        s = doc["shapes"][body["shape"]]
        p = np.frombuffer(base64.b64decode(s["positions"]), "<f4").reshape(-1, 3)
        shapes[body["shape"]] = p[np.frombuffer(base64.b64decode(s["indices"]), "<u4").reshape(-1, 3)].astype(float)
    m = np.array(body["matrix"], float).reshape(4, 4).T
    return shapes[body["shape"]] @ m[:3, :3].T + m[:3, 3]


def _links(doc: dict, base: int, of: dict) -> dict[int, tuple[Link, np.ndarray]]:
    """group -> (its link, the transform from the posed export back to zero angles), every parent before its children."""
    joints = _joints(doc)
    done = {base: (Link(BASE, None), np.eye(4))}

    def make(group: int) -> tuple[Link, np.ndarray]:
        if group not in done:
            parent, hinges = of[group]
            up, undo = make(parent)
            link = Link(joints[hinges[-1]].name, up.name)
            for i in hinges:
                point, axis = (np.array(v, float) for v in doc["joints"][i]["axis"])
                point, axis = undo[:3, :3] @ point + undo[:3, 3], undo[:3, :3] @ axis
                axis /= np.linalg.norm(axis)
                link.joints.append((joints[i], point, axis))
                undo = _motion(point, axis, -joints[i].value, joints[i].slides) @ undo
            done[group] = link, undo
        return done[group]

    for child in of:
        make(child)
    return done


def load(path: Path) -> dict:
    doc = json.loads(path.read_text())
    if not str(doc.get("format", "")).startswith("built "):
        raise ValueError(f'{path.name}: not a design export (format "built 1"); export the design to a .json')
    return doc


def read(source: Path | dict, omit: tuple[str, ...] = ()) -> list[Link]:
    """The links, every parent before its children, then the static parts; `omit`: name patterns of parts left out."""
    doc = source if isinstance(source, dict) else load(source)
    if doc["plan"]["linkage"].get("closes"):
        raise _refused("the design closes a loop of joints: closed chains are not imported", "write an MJCF with `connect` equalities: hwc new --from it")
    names = [n for n, _ in doc["plan"]["bodies"]]
    bodies = {b["id"].split("#", 1)[1]: b for b in doc["bodies"]}
    kept = {n for n in names if not any(fnmatch.fnmatch(n, p) for p in omit)}  # a plan entry may be a joint point without a body
    rigid = _Sets(len(names) + 1)  # the last one: the ground
    base, of = _tree(_edges(doc, names, kept, rigid), rigid)
    links = _links(doc, base, of)
    static = Link(STATIC, None)
    shapes: dict[str, np.ndarray] = {}
    for i, name in enumerate(names):
        if name in kept and name in bodies:
            link, undo = links.get(rigid.find(i), (static, np.eye(4)))
            body = bodies[name]
            tris = _mesh(doc, shapes, body) @ undo[:3, :3].T + undo[:3, 3]
            title = f'{name} {body["path"][-1]} {body.get("file", "")}'
            link.parts.append(Part(title, name.split(".")[0], tris, body["color"], float(body.get("grams") or 0.0)))
    return [link for link, _ in links.values()] + ([static] if static.parts else [])
