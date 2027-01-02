"""A 3D Builds design export (`model.export` to a .json: format "built 1") as a kinematic tree plus the joints that close it.

The export says every part's triangles, colour and grams, how the parts are joined (a joint with no hinge is rigid) and
each hinge's line, value and limits. Rigid parts become one link, named after the joint that moves it; what no chain of
joints reaches is static. Everything stays where the export poses it. Lengths are mm, angles deg, as in the file."""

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
DENSITY = 1.2  # g/cm3 of a part the design gives no mass (solid PLA, an estimate)
CLOSED_MM = 0.1  # the two ends of a closing joint lie this close in the export's pose, or the design is not closed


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
    guessed: bool = False  # the design gives no mass: `grams` is its volume at DENSITY


@dataclass
class Link:
    name: str
    parent: str | None
    joints: list[tuple[Joint, np.ndarray, np.ndarray]] = field(default_factory=list)  # (joint, point mm, unit axis)
    parts: list[Part] = field(default_factory=list)


@dataclass(frozen=True)
class Loop:
    """A hinge between two links of the tree, which the tree itself cannot hold."""

    a: str
    b: str
    point: np.ndarray  # mm
    axis: np.ndarray  # unit


def name_of(raw: str) -> str:
    return re.sub(r"[^a-z0-9_]+", "_", raw.lower()).strip("_")[:40]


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
    if not moving:  # nothing turns: the ground
        return rigid.find(len(rigid.up) - 1), of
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


def _links(doc: dict, base: int, of: dict) -> dict[int, Link]:
    """group -> its link, every parent before its children."""
    joints = _joints(doc)
    done = {base: Link(BASE, None)}

    def make(group: int) -> Link:
        if group not in done:
            parent, hinges = of[group]
            link = Link(joints[hinges[-1]].name, make(parent).name)
            for i in hinges:
                point, axis = (np.array(v, float) for v in doc["joints"][i]["axis"])
                link.joints.append((joints[i], point, axis / np.linalg.norm(axis)))
            done[group] = link
        return done[group]

    for child in of:
        make(child)
    return done


def load(path: Path) -> dict:
    doc = json.loads(path.read_text())
    if not str(doc.get("format", "")).startswith("built "):
        raise ValueError(f'{path.name}: not a design export (format "built 1"); export the design to a .json')
    return doc


def _end(doc: dict, end: dict) -> tuple[np.ndarray, np.ndarray]:
    """(point mm, axis) of one end of a joint: its frame lies in the body it ends on."""
    o, z = np.array(end["frame"]["o"], float), np.array(end["frame"]["z"], float)
    if end["body"] is None:
        return o, z
    m = np.array(doc["physics"]["places"][end["body"]], float).reshape(4, 4).T
    return m[:3, :3] @ o + m[:3, 3], m[:3, :3] @ z


def _loops(doc: dict, names: list[str], kept: set[str], rigid: _Sets, links: dict[int, Link]) -> list[Loop]:
    out = []
    for joint, way in doc["plan"]["linkage"].get("closes", []):
        ids = [len(names) if e["body"] is None else e["body"] for e in joint["ends"]]
        if any(i < len(names) and names[i] not in kept for i in ids):
            continue
        what = " - ".join("ground" if i == len(names) else names[i] for i in ids)
        if way != "Turn":
            raise _refused(f"{what} closes with a {way!r} joint: only turning joints are closed")
        if any(rigid.find(i) not in links for i in ids):
            raise _refused(f"{what} closes onto a part that no joint carries")
        (pa, za), (pb, zb) = (_end(doc, e) for e in joint["ends"])
        if (gap := float(np.linalg.norm(pa - pb))) > CLOSED_MM or abs(float(za @ zb)) < 0.999:
            raise _refused(f"the design's own pose does not close at {what}: {gap:.2f} mm apart", "fix the mechanism in the design")
        a, b = (links[rigid.find(i)].name for i in ids)
        out.append(Loop(a, b, pa, za / np.linalg.norm(za)))
    return out


def _mass(body: dict, tris: np.ndarray) -> tuple[float, bool]:
    """(grams, guessed). The export names no material: a part without a mass weighs its volume at DENSITY."""
    if grams := float(body.get("grams") or 0.0):
        return grams, False
    t = tris - tris.reshape(-1, 3).mean(0)
    volume = abs(float(np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum())) / 6
    box = float(np.prod(np.ptp(tris.reshape(-1, 3), axis=0)))
    return max(volume, 0.02 * box) * DENSITY / 1000, True  # an open mesh has no volume of its own


def read(source: Path | dict, omit: tuple[str, ...] = ()) -> tuple[list[Link], list[Loop]]:
    """(the links, every parent before its children, then the static parts; the closing joints); `omit`: name patterns of
    parts left out."""
    doc = source if isinstance(source, dict) else load(source)
    names = [n for n, _ in doc["plan"]["bodies"]]
    bodies = {b["id"].split("#", 1)[1]: b for b in doc["bodies"]}
    kept = {n for n in names if not any(fnmatch.fnmatch(n, p) for p in omit)}  # a plan entry may be a joint point without a body
    rigid = _Sets(len(names) + 1)  # the last one: the ground
    base, of = _tree(_edges(doc, names, kept, rigid), rigid)
    links = _links(doc, base, of)
    loops = _loops(doc, names, kept, rigid, links)
    static = Link(STATIC, None)
    shapes: dict[str, np.ndarray] = {}
    for i, name in enumerate(names):
        if name in kept and name in bodies:
            link = links.get(rigid.find(i), static)
            body = bodies[name]
            title = f'{name} {body["path"][-1]} {body.get("file", "")}'
            tris = _mesh(doc, shapes, body)
            link.parts.append(Part(title, name.split(".")[0], tris, body["color"], *_mass(body, tris)))
    return list(links.values()) + ([static] if static.parts else []), loops
