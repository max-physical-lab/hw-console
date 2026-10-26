# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""Geoms of a compiled MJCF as world-coordinate meshes at qpos0. World poses and mesh vertices come from the compiled
model (`mj_forward` at qpos0: geom_xpos / geom_xmat and the already re-centred, scaled mesh_vert), so `pos`, `quat`,
`euler`, `axisangle`, `fromto`, `<compiler angle|eulerseq>`, `childclass`/`default` and mesh `scale` are MuJoCo's own."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

import mujoco
import numpy as np

from hwc import glb, tessellate
from hwc.materials import Library
from hwc.schemas import Problem

G = mujoco.mjtGeom
VISIBLE_GROUPS = (0, 1, 2)  # MuJoCo's default visible geom groups; group 3+ (collision shells) stays out of the viewer
PART_ID = re.compile(r"[A-Za-z0-9_#-]+")
_SKIPPED = {int(G.mjGEOM_HFIELD): "height field", int(G.mjGEOM_SDF): "sdf"}


@dataclass
class Part:
    id: str
    name: str  # hierarchical display name (catalog.json)
    body: str
    mesh: glb.Mesh
    key: str  # content hash: the same key in two scenes means the same part


def body_name(m: mujoco.MjModel, b: int) -> str:
    return "world" if b == 0 else mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b) or f"b{b}"


def _path(m: mujoco.MjModel, b: int) -> str:
    """Hierarchical body path from the top-level body down: `trunk/left_hip_yaw_link`."""
    names = []
    while b > 0:
        names.append(body_name(m, b).replace("/", "_"))
        b = int(m.body_parentid[b])
    return "/".join(reversed(names)) or "world"


def _tess(m: mujoco.MjModel, g: int, spec) -> tuple[tessellate.Tess, bool]:
    size, t = m.geom_size[g], int(m.geom_type[g])
    rep = spec.repeat
    if t == G.mjGEOM_PLANE:
        return tessellate.plane(float(size[0]), float(size[1]), rep, spec.uniform)
    if t == G.mjGEOM_SPHERE:
        return tessellate.sphere(np.full(3, size[0]), rep), False
    if t == G.mjGEOM_ELLIPSOID:
        return tessellate.sphere(np.array(size[:3], float), rep), False
    if t == G.mjGEOM_CAPSULE:
        return tessellate.capsule(float(size[0]), float(size[1]), rep), False
    if t == G.mjGEOM_CYLINDER:
        return tessellate.cylinder(float(size[0]), float(size[1]), rep), False
    if t == G.mjGEOM_BOX:
        return tessellate.box(np.array(size[:3], float), rep), False
    mid = int(m.geom_dataid[g])
    va, fa = int(m.mesh_vertadr[mid]), int(m.mesh_faceadr[mid])
    V = np.array(m.mesh_vert[va:va + int(m.mesh_vertnum[mid])], float)
    F = np.array(m.mesh_face[fa:fa + int(m.mesh_facenum[mid])], int)
    return tessellate.Tess(V, F, None, np.zeros((len(V), 2))), False


def _leaf(m: mujoco.MjModel, g: int) -> str:
    n = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_GEOM, g)
    if not n and m.geom_type[g] == G.mjGEOM_MESH:
        n = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_MESH, int(m.geom_dataid[g]))
    return (n or mujoco.mjtGeom(int(m.geom_type[g])).name.removeprefix("mjGEOM_").lower()).replace("/", "_")


def extract(m: mujoco.MjModel, d: mujoco.MjData, lib: Library, where: str) -> tuple[list[Part], list[Problem], list[str]]:
    """Every visible geom as a Part, in geom order. Returns (parts, errors, warnings)."""
    parts: list[Part] = []
    errors: list[Problem] = []
    notes: list[str] = []
    count: dict[int, int] = {}
    leaves = [_leaf(m, g) for g in range(m.ngeom)]
    for g in range(m.ngeom):
        b = int(m.geom_bodyid[g])
        k = count[b] = count.get(b, -1) + 1  # k counts all geoms of the body, so toggling a group never renumbers ids
        t = int(m.geom_type[g])
        if int(m.geom_group[g]) not in VISIBLE_GROUPS:
            continue
        if t in _SKIPPED:
            notes.append(f"{where}: {_SKIPPED[t]} geom {leaves[g]!r} in body {body_name(m, b)!r} is not imported (no mesh in the viewer)")
            continue
        pid = f"{body_name(m, b)}-{k}"
        if not PART_ID.fullmatch(pid) or len(pid) > 80:
            errors.append(Problem(f"{where}: body {body_name(m, b)!r}", f"part id {pid!r} must match [A-Za-z0-9_#-]+ (max 80): GLTFLoader strips '.', '[', ']', ':', '/' and spaces from node names", "rename the body to letters, digits, '_' and '-'"))
            continue
        textured = t != G.mjGEOM_MESH
        spec = lib.spec(m, g, textured, double_sided=t == G.mjGEOM_PLANE)
        if spec.material.color[3] <= 0:
            continue
        tess, endless = _tess(m, g, spec)
        if endless:
            notes.append(f"{where}: plane {leaves[g]!r} is endless in the MJCF (size 0); exported as a {2 * tessellate.ENDLESS_HALF:g} m square patch")
        if len(tess.F) == 0:
            continue
        R, p = np.asarray(d.geom_xmat[g]).reshape(3, 3), np.asarray(d.geom_xpos[g])
        V = (tess.V @ R.T + p) * 1000.0
        N = tess.N @ R.T if tess.N is not None else None
        mat = lib.index(spec.material)
        mesh = glb.Mesh(pid, V.astype(np.float32).astype(np.float64), tess.F, N, tess.UV if spec.material.texture is not None else None, mat)
        digest = hashlib.sha256(V.astype("<f4").tobytes() + tess.F.astype("<i4").tobytes() + repr(spec.material).encode()).hexdigest()
        name = f"{_path(m, b)}/{leaves[g]}" if b else f"world/{leaves[g]}"
        if sum(1 for h in range(m.ngeom) if m.geom_bodyid[h] == b and leaves[h] == leaves[g]) > 1:
            name += f"_{k}"
        parts.append(Part(pid, name, body_name(m, b), mesh, digest))
    return parts, errors, notes
