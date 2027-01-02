# pyright: reportAttributeAccessIssue=false
"""hwc.json's "sim" table -> the machine's MuJoCo scene, home file and joint list, all under <assets>/sim/.

The source is a design export ("design": "design.json") or a model of its own ("model": "robot.urdf" or an MJCF). Every
other key is optional and holds only what the source cannot know:
    "sim": {"design": "design.json", "omit": ["fit_coupon*"], "stand_mm": 40,
            "joints": {"hip": {"servo": "el05", "gear": 2, "park": 10, "home": 0, "vmax": 60, "limits": [-30, 30],
                               "label": "Hip", "amax": 400, "passive": false}}}
A design whose parts are all fixed together declares its joints there (hwc.sim.declare).
"arrange": "module:function" of the machine, called as (the export, read) -> (links, loops), edits the export before it is read.
Angles are deg (slides mm). Closed loops of a design are held by hwc.sim.loops: their motors are the design's own. A joint whose motor the design does not show gets the "assumed" servo and says so."""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

import fast_simplification
import mujoco
import numpy as np

from hwc.parity import resolve
from hwc.project import ConfigError, Project
from hwc.schemas import Problem
from hwc.sim.collide import exclude_touching
from hwc.sim.declare import candidates, declare
from hwc.sim.design import BASE, STATIC, Link, Loop, load, read
from hwc.sim.loops import close, float_handles, joints_in, settle

SERVOS: dict[str, dict[str, Any]] = json.loads((Path(__file__).with_name("servos.json")).read_text())
TRIANGLES = 140_000  # of the whole drawn model
NEAR_MM = 70.0  # a motor drives a hinge whose point is this close to its middle
DEG_S, MM_S, AMAX_DEG, AMAX_MM = 120.0, 100.0, 400.0, 600.0  # what the command layer asks for at most
SAG_DEG = 6.0  # a servo gives its stall torque at this error (estimate)
SWING = 60.0  # deg either side of home: a motor in a closed loop whose design states no limits (assumed)
TURNS = 359.0  # deg: a joint allowed this far turns freely
STAND_MM = 40.0  # a machine with wheels is held this far off the floor: balancing is not simulated
KEYS = ("servo", "gear", "park", "home", "vmax", "limits", "label", "amax", "passive", "parts", "parent", "axis", "point", "slides")


@dataclass
class Axis:
    name: str
    slides: bool
    limits: tuple[float, float] | None  # deg or mm
    home: float
    follows: tuple[str, float] | None = None
    servo: str | None = None  # None: not driven
    gear: float = 1.0
    park: float = 0.0
    vmax: float = 0.0
    amax: float = 0.0
    label: str = ""
    closed: bool = False  # in a closed loop: its angle follows from the others
    swing: bool = False  # its limits are the assumed SWING

    @property
    def effort(self) -> float:
        return SERVOS[self.servo]["stall_nm"] * self.gear if self.servo else 0.0

    def to_si(self, v: float) -> float:
        return v / 1000 if self.slides else math.radians(v)


def _title(part_title: str) -> str | None:
    low = part_title.lower()
    return next((key for key, s in SERVOS.items() if any(m in low for m in s["match"])), None)


def _unit(part: Any, key: str) -> str:
    """The instance that is one motor: the part's name up to the segment that names the model ("base.el05[1].case" ->
    "base.el05[1]"), else the part's top instance (an imported motor whose bodies are not named for it)."""
    segments = part.title.split()[0].split(".")
    hit = next((i for i, x in enumerate(segments) if any(m in x.lower() for m in SERVOS[key]["match"])), None)
    return part.unit if hit is None else ".".join(segments[:hit + 1])


def _motors(links: list[Link]) -> dict[str, tuple[str, float]]:
    """joint -> (servo, mm from its line to the motor's middle): each motor of the design drives the one joint it sits
    nearest, of those between the two links it is bolted across."""
    carried = {x.name: x for x in links}
    pairs = []
    for link in links:
        for joint, point, _ in link.joints:
            if joint.slides:  # a slide's drive is not a motor beside it: the settings name one if it has
                continue
            units: dict[tuple[str, str], list[np.ndarray]] = {}
            for part in [*link.parts, *carried[link.parent].parts] if link.parent else link.parts:
                if key := _title(part.title):
                    units.setdefault((_unit(part, key), key), []).append(part.tris.reshape(-1, 3))
            for (unit, key), tris in units.items():
                v = np.concatenate(tris)
                far = float(np.linalg.norm((v.min(0) + v.max(0)) / 2 - point))
                if far <= NEAR_MM:
                    pairs.append((far, joint.name, unit, key))
    out: dict[str, tuple[str, float]] = {}
    used: set[str] = set()
    for far, joint, unit, key in sorted(pairs):
        if joint not in out and unit not in used:
            out[joint] = key, far
            used.add(unit)
    return out


def _override(axis: Axis, table: Mapping[str, Any]) -> None:
    unknown = [k for k in table if k not in KEYS]
    servo = table.get("servo", axis.servo)
    if unknown or (servo is not None and servo not in SERVOS):
        what = f"unknown key {unknown[0]!r}" if unknown else f"unknown servo {servo!r}"
        raise ConfigError("hwc.json", [Problem(f"sim.joints.{axis.name}", what, f"keys: {', '.join(KEYS)}; servos: {', '.join(SERVOS)}")])
    axis.servo = None if table.get("passive") else servo or ("assumed" if table else None)
    axis.gear = float(table.get("gear", axis.gear))
    axis.limits = tuple(table["limits"]) if "limits" in table else axis.limits
    axis.home = float(table.get("home", axis.home))
    axis.label = table.get("label", axis.label)


def _finish(axis: Axis, table: Mapping[str, Any]) -> None:
    lo, hi = axis.limits or (-math.inf, math.inf)
    axis.home = min(hi, max(lo, axis.home))
    axis.park = min(hi, max(lo, float(table.get("park", axis.home))))
    if not axis.servo:
        return
    axis.amax = float(table.get("amax", AMAX_MM if axis.slides else AMAX_DEG))
    top = math.degrees(SERVOS[axis.servo]["speed_rad_s"]) / axis.gear
    wheel = axis.limits is None
    axis.vmax = float(table.get("vmax", MM_S if axis.slides else top if wheel else min(DEG_S, top)))


def axes_of(links: list[Link], table: Mapping[str, Any], closed: frozenset[str] = frozenset()) -> list[Axis]:
    """Every joint of the design with what drives it; `table` is hwc.json's sim.joints; `closed`: the joints in loops."""
    motors = _motors(links)
    axes = {}
    for link in links:
        for j, _, _ in link.joints:
            limits = None if j.limits and j.limits[1] - j.limits[0] >= TURNS and not j.slides else j.limits
            axes[j.name] = Axis(j.name, j.slides, limits, j.value, j.follows, label=j.name.replace("_", " ").capitalize(),
                                closed=j.name in closed)
    if stray := [n for n in table if n not in axes]:
        raise ConfigError("hwc.json", [Problem(f"sim.joints.{stray[0]}", "is no joint of the design", f"joints: {', '.join(axes)}")])
    for a in axes.values():  # a motor on a geared follower drives its leader
        if a.follows and a.name in motors and motors[a.name][1] < motors.get(a.follows[0], ("", math.inf))[1]:
            motors[a.follows[0]] = motors[a.name]
            axes[a.follows[0]].gear = abs(a.follows[1])
    for a in axes.values():
        if not a.follows:
            # a hinge with limits has a motor somewhere; a slide or a free hinge without one is left alone
            # in a loop only the design's motors drive: the other joints follow
            a.servo = motors[a.name][0] if a.name in motors else None if a.closed or a.slides or a.limits is None else "assumed"
        if a.closed:
            if "home" in table.get(a.name, {}):
                raise ConfigError("hwc.json", [Problem(f"sim.joints.{a.name}.home", "a closed loop stands as the design poses it", "pose the design")])
            if a.servo and a.limits is None:
                a.swing = "limits" not in table.get(a.name, {})
                a.limits = (round(a.home - SWING, 1), round(a.home + SWING, 1))
        _override(a, table.get(a.name, {}))
        _finish(a, table.get(a.name, {}))
    return list(axes.values())


def _colour(c: str) -> list[float]:
    return [int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)] + [1.0]


def _solid(tris: np.ndarray, mass: float) -> tuple[float, np.ndarray, np.ndarray]:
    """(mass kg, centre m, inertia about it) of a closed mesh of even density; a mesh with no volume: a box of its extent."""
    t = tris / 1000
    lo, hi = t.reshape(-1, 3).min(0), t.reshape(-1, 3).max(0)
    volume = np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])) / 6
    total = volume.sum()
    if total > 0.02 * np.prod(hi - lo) > 0:
        s = t.sum(1)
        centre = (volume[:, None] * s / 4).sum(0) / total
        second = np.einsum("i,ij,ik->jk", volume / 20, s, s) + np.einsum("i,ijk,ijl->kl", volume / 20, t, t)
        c = second * mass / total - mass * np.outer(centre, centre)
    else:
        centre, side = (lo + hi) / 2, hi - lo
        c = np.diag(side ** 2) * mass / 12
    return mass, centre, np.trace(c) * np.eye(3) - c


def _inertial(body: Any, link: Link, origin: np.ndarray) -> float:
    solids = [_solid(p.tris, p.grams / 1000) for p in link.parts if p.grams > 0]
    mass = sum(m for m, _, _ in solids)
    if mass <= 0:
        return 0.0
    com = sum(m * c for m, c, _ in solids) / mass
    inertia = sum(i + m * ((c - com) @ (c - com) * np.eye(3) - np.outer(c - com, c - com)) for m, c, i in solids)
    inertia += np.eye(3) * max(1e-9, float(np.trace(inertia)) * 1e-6)
    body.mass, body.ipos, body.explicitinertial = mass, com - origin, True
    body.fullinertia = [inertia[0, 0], inertia[1, 1], inertia[2, 2], inertia[0, 1], inertia[0, 2], inertia[1, 2]]
    return mass


def _welded(tris: np.ndarray, keep: float) -> tuple[np.ndarray, np.ndarray]:
    found = np.unique(np.round(tris.reshape(-1, 3).astype(np.float64), 3), axis=0, return_inverse=True)
    v, inv = np.asarray(found[0], np.float64), np.asarray(found[1])
    f = inv.reshape(-1, 3)
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    want = max(600, int(keep * len(f)))
    if len(f) > want:
        out = fast_simplification.simplify(np.asarray(v, np.float64), f.astype(np.int32), target_count=want, agg=5)
        v, f = np.asarray(out[0]), np.asarray(out[1])
    return v, f


def _geoms(spec: Any, body: Any, link: Link, origin: np.ndarray, keep: float) -> None:
    by_colour: dict[str, list[np.ndarray]] = {}
    for p in link.parts:
        by_colour.setdefault(p.colour, []).append(p.tris)
    points = []
    for colour, tris in sorted(by_colour.items()):
        v, f = _welded(np.concatenate(tris), keep)
        v = (v - origin * 1000) / 1000
        points.append(v)
        name, material = f"{link.name}_{colour[1:]}", f"c{colour[1:]}"
        if not any(m.name == material for m in spec.materials):
            spec.add_material(name=material, rgba=_colour(colour))
        spec.add_mesh(name=name, uservert=v.ravel(), userface=f.ravel(), inertia=mujoco.mjtMeshInertia.mjMESH_INERTIA_SHELL)
        body.add_geom(type=mujoco.mjtGeom.mjGEOM_MESH, meshname=name, material=material, group=2, contype=0, conaffinity=0,
                      density=0)
    if link.name != STATIC and points:  # its convex hull meets the floor and other links' hulls (collide.py leaves some out)
        spec.add_mesh(name=f"hull_{link.name}", uservert=np.concatenate(points).ravel())
        body.add_geom(type=mujoco.mjtGeom.mjGEOM_MESH, meshname=f"hull_{link.name}", group=3, contype=1, conaffinity=1, density=0)


def _wheels(links: list[Link], axes: dict[str, Axis]) -> bool:
    return any(a.servo and a.limits is None and not a.slides and not a.closed and abs(axis[2]) < 0.5
               for link in links for j, _, axis in link.joints for a in [axes[j.name]])


def from_design(links: list[Link], axes: list[Axis], stand_mm: float | None) -> tuple[Any, dict[str, Any]]:
    """-> (the MjSpec, facts: stand_mm, mass_kg)."""
    by_name = {a.name: a for a in axes}
    stand = (STAND_MM if _wheels(links, by_name) else 0.0) if stand_mm is None else float(stand_mm)
    low = min(p.tris[..., 2].min() for x in links for p in x.parts)
    lift = (stand - min(0.0, low)) / 1000
    spec = mujoco.MjSpec()
    spec.compiler.degree = False
    spec.option.timestep, spec.option.integrator = 0.002, mujoco.mjtIntegrator.mjINT_IMPLICITFAST
    keep = min(1.0, TRIANGLES / sum(len(p.tris) for x in links for p in x.parts))
    origins = {BASE: np.zeros(3), STATIC: np.array([0, 0, -lift])}
    bodies: dict[str, Any] = {}
    mass = 0.0
    for link in links:
        if link.name == STATIC:
            _geoms(spec, spec.worldbody, link, origins[STATIC], keep)
            continue
        origin = origins[link.name] = link.joints[0][1] / 1000 if link.joints else np.zeros(3)
        parent = bodies.get(link.parent or "", spec.worldbody)
        offset = origin - origins[link.parent] if link.parent else np.array([0, 0, lift])
        body = parent.add_body(name=f"{link.name}_1" if len(link.joints) > 1 else link.name, pos=offset)
        for k, (j, point, axis) in enumerate(link.joints):
            if k:  # hwc/1 moves a body by one joint: a link on several is a chain, the last body carrying the parts
                _massless(body)
                body = body.add_body(name=link.name if k == len(link.joints) - 1 else f"{link.name}_{k + 1}")
            a = by_name[j.name]
            kind = mujoco.mjtJoint.mjJNT_SLIDE if a.slides else mujoco.mjtJoint.mjJNT_HINGE
            extra = {"range": [a.to_si(v) for v in a.limits], "limited": True} if a.limits else {}
            body.add_joint(name=a.name, type=kind, axis=axis, pos=point / 1000 - origin, ref=a.to_si(j.value), **extra)
        bodies[link.name] = body
        mass += _inertial(body, link, origin) or _massless(body)
        _geoms(spec, body, link, origin, keep)
    spec.worldbody.add_geom(name="floor", type=mujoco.mjtGeom.mjGEOM_PLANE, size=[1, 1, 0.01], contype=0, conaffinity=1,
                            rgba=[0.16, 0.17, 0.2, 1])
    guessed = sorted({p.title.split()[0] for x in links if x.name != STATIC for p in x.parts if p.guessed})
    return spec, {"stand_mm": stand, "mass_kg": round(mass, 3), "guessed_mass": guessed}


def _massless(body: Any) -> float:
    body.mass, body.inertia, body.ipos, body.explicitinertial = 0.01, [1e-6] * 3, [0, 0, 0], True
    return 0.0


def _urdf(path: Path) -> Any:
    """MuJoCo drops a URDF's <visual> unless the file itself says otherwise: nothing would be left to draw."""
    text = path.read_text()
    if "discardvisual" not in text:
        text = re.sub(r"(<robot\b[^>]*>)", r'\1<mujoco><compiler discardvisual="false"/></mujoco>', text, count=1)
    child = mujoco.MjSpec.from_string(text)
    child.modelfiledir = str(path.parent)
    return child


def from_model(path: Path) -> Any:
    """An MJCF or URDF of the machine's own, under a body named base."""
    child = _urdf(path) if path.suffix == ".urdf" else mujoco.MjSpec.from_file(str(path))
    child.meshdir = str((path.parent / child.meshdir).resolve())
    if path.suffix != ".urdf" and child.body(BASE) is not None:
        return child
    child.compile()
    doc = ElementTree.fromstring(child.to_xml())  # not spec.attach: what it writes of a URDF does not load again
    world = doc.find("worldbody")
    assert world is not None
    base = ElementTree.Element("body", name=BASE)
    for item in list(world):
        if item.tag in ("body", "site") or item.tag == "geom" and item.get("type") != "plane":
            world.remove(item)
            base.append(item)
    world.append(base)
    spec = mujoco.MjSpec.from_string(ElementTree.tostring(doc, encoding="unicode"))
    spec.meshdir, spec.texturedir = child.meshdir, str((path.parent / child.texturedir).resolve())
    return spec


def model_axes(spec: Any, table: Mapping[str, Any]) -> list[Axis]:
    m = spec.compile()
    axes = []
    for i in range(m.njnt):
        j = m.joint(i)
        if int(m.jnt_type[i]) not in (int(mujoco.mjtJoint.mjJNT_HINGE), int(mujoco.mjtJoint.mjJNT_SLIDE)):
            continue
        slides = bool(m.jnt_type[i] == mujoco.mjtJoint.mjJNT_SLIDE)
        unit = (lambda v: v * 1000) if slides else math.degrees
        lo, hi = (round(unit(float(v)), 3) for v in m.jnt_range[i])
        limits = (lo, hi) if m.jnt_limited[i] else None
        axes.append(Axis(j.name, slides, limits, 0.0, servo="assumed", label=j.name.replace("_", " ").capitalize()))
    if stray := [n for n in table if n not in {a.name for a in axes}]:
        raise ConfigError("hwc.json", [Problem(f"sim.joints.{stray[0]}", "is no joint of the model", f"joints: {', '.join(a.name for a in axes)}")])
    for a in axes:
        _override(a, table.get(a.name, {}))
        _finish(a, table.get(a.name, {}))
    return axes


def _drive(spec: Any, axes: list[Axis]) -> None:
    """A position servo on every driven joint that has none, and the equality of every geared pair."""
    have = {a.target for a in spec.actuators}
    for a in axes:
        if a.follows:
            lead, ratio = a.follows

            spec.add_equality(type=mujoco.mjtEq.mjEQ_JOINT, objtype=mujoco.mjtObj.mjOBJ_JOINT, name1=a.name, name2=lead,
                              data=[0, ratio] + [0] * 10)
        joint = spec.joint(a.name)
        if not a.servo:
            if a.closed:  # free to follow, a little friction of its bearing (estimate)
                joint.damping, joint.armature = [1.0 if a.slides else 0.01, 0, 0], 1e-5
            elif not a.follows:
                joint.stiffness, joint.damping = [5.0 if a.slides else 2.0, 0, 0], [0.2, 0, 0]  # held where posed (estimate)
                joint.springref = a.to_si(a.home)
            continue
        if a.name in have:
            continue
        servo = SERVOS[a.servo]
        joint.damping, joint.armature = [a.effort / (servo["speed_rad_s"] / a.gear) * 0.5, 0, 0], servo["armature"]
        joint.frictionloss = 0.02 * a.effort
        act = spec.add_actuator(name=a.name, target=a.name, trntype=mujoco.mjtTrn.mjTRN_JOINT)
        act.set_to_position(kp=a.effort / math.radians(SAG_DEG), dampratio=1.0)
        act.forcerange, act.forcelimited = [-a.effort, a.effort], True


def machine_joints(axes: list[Axis]) -> list[dict[str, Any]]:
    """The driven joints in wire units (rad, mm), as the server's command layer takes them."""
    out = []
    for a in axes:
        if not a.servo:
            continue
        unit = (lambda v: v) if a.slides else math.radians
        lo, hi = a.limits or (-1e6, 1e6)
        out.append({"name": a.name, "label": a.label, "slides": a.slides, "lo": round(unit(lo), 6), "hi": round(unit(hi), 6), "park": round(unit(a.park), 6),
                    "vmax": round(unit(a.vmax), 6), "amax": round(unit(a.amax), 6),
                    "effort": round(a.effort, 4), "servo": SERVOS[a.servo]["name"], "assumed": a.servo == "assumed"})
    return out


class NoJoints(ConfigError):
    """The design has nothing that moves, and the settings declare nothing: the folder is right, the joints are to write."""

    def __init__(self, problems: list[Problem], suggested: dict[str, dict]):
        super().__init__("design", problems)
        self.suggested = suggested


def _no_joints(doc: dict) -> NoJoints:
    lines, suggested = candidates(doc, SERVOS)
    example = '{"sim": {"joints": {"first_joint": {"parts": ["link_a*"], "point": [x, y, z], "axis": [0, 1, 0], "limits": [-45, 45]}}}}'
    fix = f"add to hwc.json sim: {example} (\"parent\": another declared joint; \"slides\": true; \"servo\": one of {', '.join(SERVOS)}), then run hwc sim"
    return NoJoints([Problem("joints", "the design has no moving joint: declare in hwc.json what moves\n" + "\n".join(lines), fix)], suggested)


def compose(project: Project) -> tuple[Any, list[Axis], dict[str, Any]]:
    """-> (the MjSpec, its axes, facts); pure."""
    table = project.config["sim"]
    joints = table.get("joints", {})
    loops: list[Loop] = []
    if "design" in table:
        doc, omit = load(project.root / table["design"]), tuple(table.get("omit", ()))
        if declared := {n: t for n, t in joints.items() if "parts" in t}:
            doc = declare(doc, declared)
        arrange = resolve(table["arrange"], project.root) if "arrange" in table else None
        links, loops = arrange(doc, lambda d: read(d, omit)) if arrange else read(doc, omit)
        if not any(x.joints for x in links):
            raise _no_joints(doc)
        axes = axes_of(links, joints, joints_in(links, loops))
        if loops:
            axes = float_handles(links, loops, axes, lambda ls, xs: from_design(ls, xs, table.get("stand_mm"))[0], Axis)
        spec, facts = from_design(links, axes, table.get("stand_mm"))
        close(spec, links, loops)
    else:
        spec = from_model(project.root / table["model"])
        axes, facts = model_axes(spec, joints), dict[str, Any](stand_mm=0)
    _drive(spec, axes)
    if "design" in table:
        exclude_touching(spec, axes, loops)
    if loops:
        facts["loops"] = {**settle(spec, loops, {a.name: a.to_si(a.home) for a in axes}), "assumed_limits": sum(a.swing for a in axes)}
    return spec, axes, facts


def _view(spec: Any, home: Mapping[str, float]) -> list[Any]:
    """The page's home view [az, el, dist mm, [x, y, z] mm] that holds the whole machine at its home pose."""
    m = spec.compile()
    d = mujoco.MjData(m)
    for name, q in home.items():
        d.qpos[m.joint(name).qposadr[0]] = q
    mujoco.mj_forward(m, d)
    geoms = m.geom_type != mujoco.mjtGeom.mjGEOM_PLANE
    turn = d.geom_xmat[geoms].reshape(-1, 3, 3)
    centre = d.geom_xpos[geoms] + np.einsum("nij,nj->ni", turn, m.geom_aabb[geoms, :3])
    half = np.einsum("nij,nj->ni", np.abs(turn), m.geom_aabb[geoms, 3:])
    lo, hi = (centre - half).min(axis=0), (centre + half).max(axis=0)
    radius = float(np.linalg.norm(hi - lo)) / 2
    return [-55, 16, round(radius * 3400), [round(float(v) * 1000) for v in (lo + hi) / 2]]


def inputs(project: Project) -> str:
    """A hash of what the scene is made from: the settings, the design or model, and this code."""
    table = project.config["sim"]
    named = project.root / table.get("design", table.get("model", ""))
    files = [named] if "design" in table else sorted(f for f in named.parent.rglob("*") if f.is_file())
    h = hashlib.sha256(json.dumps(table, sort_keys=True).encode())
    for f in [*files, *sorted(Path(__file__).parent.glob("*.py")), Path(__file__).with_name("servos.json")]:
        h.update(f.read_bytes())
    return h.hexdigest()[:16]


def make(project: Project) -> dict[str, Any]:
    """Writes the scene hwc.json names, the home file and <assets>/sim/machine.json; -> the machine.json document."""
    spec, axes, facts = compose(project)
    out = project.assets / "sim"
    out.mkdir(parents=True, exist_ok=True)
    (out / "robot.xml").write_text(spec.to_xml())
    home = {"units": {"joints": "rad", "base.p": "m"}, "joints": {a.name: round(a.to_si(a.home), 6) for a in axes}}
    for a in axes:  # a geared joint stands where its leader puts it
        if a.follows and a.follows[0] in home["joints"]:
            home["joints"][a.name] = round(home["joints"][a.follows[0]] * a.follows[1], 6)
    (out / "home.json").write_text(json.dumps(home, indent=1) + "\n")
    note = "On a stand. Balancing is not simulated." if facts["stand_mm"] else ""
    title = project.config["sim"].get("title") or project.id.capitalize()
    doc = {"view": _view(spec, home["joints"]), "title": title, "joints": machine_joints(axes), "passive": [a.name for a in axes if not a.servo], "note": note, "inputs": inputs(project), **facts}
    (out / "machine.json").write_text(json.dumps(doc, indent=1) + "\n")
    return doc
