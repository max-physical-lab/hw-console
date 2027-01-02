"""What a design's parts say about its joints: which are round about a line (exact axis from the triangles), and the
joints their coaxial groups suggest. A suggestion is geometry and names only: which side turns is for the reader to check."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np

from hwc.sim.design import name_of

BEARING = re.compile(r"bearing|(?<![a-z0-9])(60[0-9]|6[89]0[0-9]|mr\d{2,3})(?![0-9])")
FASTENER = re.compile(r"screw|bolt(?!_circle)|(?<![a-z])nut(?![a-z])|washer|insert|standoff|_head")
ROTOR = re.compile(r"shaft|axle|pulley|gear|hub|wheel|horn|spindle")
SPACER = re.compile(r"spacer|space_|distance|(?<![a-z])ring|shim")
GAP_MM = 0.2  # parts of one line that touch along it (no more than this apart) turn together
RIM_MM = 0.2  # a part this much over a bearing's outside is still within it
SAME = 0.05  # two principal values this close (relative) are one: the part looks alike all around the third
FULL = 0.75  # least reach in any direction over the largest radius: a square (0.71) is not round, a D shaft is
LINE_MM = 0.5  # centres this near a line lie on it
MOST = 6  # joints suggested


@dataclass(frozen=True)
class Round:
    centre: np.ndarray  # mm, on the axis
    axis: np.ndarray  # unit, its largest component positive
    radius: float  # mm
    half: float = 0.0  # mm, half its length along the axis


def _odd_axis(tensor: np.ndarray) -> tuple[float, np.ndarray] | None:
    """(how clearly, the direction) that differs when the other two principal values are one."""
    values, vectors = np.linalg.eigh(tensor)
    scale = max(float(values[2]), 1e-12)
    low, high = (values[1] - values[0]) / scale, (values[2] - values[1]) / scale
    if min(low, high) > SAME or max(low, high) <= 2 * SAME:
        return None
    return float(max(low, high)), vectors[:, 2 if low < high else 0]


def round_of(tris: np.ndarray) -> Round | None:
    """The line a part of rotational shape turns about; None for any other part (and for a ball or a cube: no one line)."""
    cross = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    twice = np.linalg.norm(cross, axis=1)
    keep = twice > 1e-9
    if not keep.any():
        return None
    tris, cross, area = tris[keep], cross[keep], twice[keep] / 2
    sums = tris.sum(1)
    centre = (area[:, None] * sums / 3).sum(0) / area.sum()
    v, s = tris - centre, sums - 3 * centre
    spread = (np.einsum("i,ijk,ijl->kl", area, v, v) + np.einsum("i,ij,ik->jk", area, s, s)) / 12
    facing = np.einsum("i,ij,ik->jk", 1 / (4 * area), cross, cross)
    found = [x for x in (_odd_axis(spread), _odd_axis(facing)) if x]
    if not found:
        return None
    axis = max(found, key=lambda x: x[0])[1]
    axis = axis * np.sign(axis[np.argmax(np.abs(axis))])
    u = np.linalg.svd(axis[None])[2][1:]  # two directions across the axis
    flat = v.reshape(-1, 3) @ u.T
    radius = float(np.linalg.norm(flat, axis=1).max())
    turns = np.linspace(0, 2 * np.pi, 36, endpoint=False)
    reach = (flat @ np.stack([np.cos(turns), np.sin(turns)])).max(axis=0)
    along = v.reshape(-1, 3) @ axis
    middle = centre + axis * float(along.max() + along.min()) / 2
    return Round(middle, axis, radius, float(np.ptp(along)) / 2) if radius > 0 and reach.min() >= FULL * radius else None


def _coaxial(a: Round, b: Round) -> bool:
    d = b.centre - a.centre
    return abs(float(a.axis @ b.axis)) > 0.995 and float(np.linalg.norm(d - (d @ a.axis) * a.axis)) < LINE_MM


def _pattern(name: str, names: Iterable[str]) -> str:
    """The shortest "*.tail" that names this part alone."""
    segments = name.split(".")
    for k in range(1, len(segments)):
        tail = "." + ".".join(segments[-k:])
        if sum(n.endswith(tail) for n in names) == 1:
            return "*" + tail
    return name


def _apart(a: Round, b: Round, bearings: list[Round], axis: np.ndarray) -> bool:
    """A bearing lies between them: one is within its outside, the other reaches around it."""
    inner, outer = sorted((a, b), key=lambda r: r.radius)
    return any(inner.radius <= x.radius + RIM_MM < outer.radius
               and all(abs(float((x.centre - r.centre) @ axis)) < x.half + r.half for r in (inner, outer)) for x in bearings)


def _runs(names: list[str], parts: dict[str, Round], axis: np.ndarray, bearings: list[Round]) -> list[list[str]]:
    """The parts of one line, split where they leave a gap along it or turn on a bearing against each other: two joints
    can share a line."""
    run = {n: {n} for n in names}
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            p, q = parts[a], parts[b]
            if abs(float((p.centre - q.centre) @ axis)) <= p.half + q.half + GAP_MM and not _apart(p, q, bearings, axis):
                joined = run[a] | run[b]
                for n in joined:
                    run[n] = joined
    return [[n for n in names if n in group] for group in {id(g): g for g in run.values()}.values()]


def suggest(found: dict[str, Round | None], labels: dict[str, str], motors: set[str]) -> dict[str, dict]:
    """sim.joints lines for what turns: on a line with a bearing or a motor, or named as a rotor; the round parts that
    touch along the line but motors, bearings and fasteners."""
    parts = {n: r for n, r in found.items() if r and (ROTOR.search(labels[n]) or not FASTENER.search(labels[n]))}
    lines: list[list[str]] = []
    for name, r in sorted(parts.items(), key=lambda x: -x[1].radius):  # the widest part gives its line the best axis
        line = next((g for g in lines if _coaxial(parts[g[0]], r)), None)
        line.append(name) if line else lines.append([name])
    ranked = []
    for line in lines:
        held = [n for n in line if n in motors or BEARING.search(labels[n])]
        bearings = [parts[n] for n in held if BEARING.search(labels[n])]
        for run in _runs([n for n in line if n not in held], parts, parts[line[0]].axis, bearings):
            turning = [n for n in run if not SPACER.search(labels[n])]
            named = [n for n in turning if ROTOR.search(labels[n])]
            if turning and (held or named):
                first = max(named or turning, key=lambda n: parts[n].radius)
                ranked.append(((bool(held), parts[first].radius), first, run, parts[line[0]].axis))
    out: dict[str, dict] = {}
    for _, first, run, axis in sorted(ranked, key=lambda x: x[0], reverse=True)[:MOST]:
        joint = base = name_of(first.split(".")[-1]) or "joint"
        k = 2
        while joint in out:
            joint, k = f"{base}_{k}", k + 1
        r = parts[first]
        out[joint] = {"parts": [_pattern(n, found) for n in run], "point": [round(float(x), 2) for x in r.centre],
                      "axis": [round(float(x), 4) + 0.0 for x in axis]}
    return out
