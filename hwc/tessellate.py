"""MuJoCo primitive geoms as triangle meshes in the geom's own frame (metres, outward CCW triangles).

Pure numpy. Curved shapes carry analytic vertex normals; planes and boxes are flat. UV mapping imitates MuJoCo's
(plane exact, box one tile per face, curved surfaces wrap longitude/arc length): close, not pixel-identical."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

N_LON = 40  # segments around a cylinder / capsule / sphere axis
N_CAP = 10  # rings per hemisphere cap
ENDLESS_HALF = 5.0  # m: half-size of the patch that stands for a plane whose MJCF size is 0 (endless)


@dataclass
class Tess:
    V: np.ndarray  # (n, 3) float64
    F: np.ndarray  # (m, 3) int
    N: np.ndarray | None  # (n, 3) unit normals, or None (the viewer shades flat)
    UV: np.ndarray  # (n, 2), repeat applied


def _revolve(profile: np.ndarray, normals: np.ndarray, repeat: tuple[float, float]) -> Tess:
    """Surface of revolution about +z. `profile` (k, 2) = (rho, z) bottom to top, `normals` (k, 2) = (n_rho, n_z)."""
    k = len(profile)
    phi = np.linspace(0.0, 2 * np.pi, N_LON + 1)
    c, s = np.cos(phi), np.sin(phi)
    rho, z = profile[:, 0][:, None], profile[:, 1][:, None]
    V = np.stack([rho * c, rho * s, np.broadcast_to(z, (k, N_LON + 1))], axis=-1).reshape(-1, 3)
    N = np.stack([normals[:, 0][:, None] * c, normals[:, 0][:, None] * s, np.broadcast_to(normals[:, 1][:, None], (k, N_LON + 1))], axis=-1).reshape(-1, 3)
    arc = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(profile, axis=0).T))])
    u = np.broadcast_to(np.linspace(0, 1, N_LON + 1) * repeat[0], (k, N_LON + 1))
    v = np.broadcast_to((arc / max(arc[-1], 1e-12) * repeat[1])[:, None], (k, N_LON + 1))
    idx = np.arange(k * (N_LON + 1)).reshape(k, N_LON + 1)
    a, b, c2, d = idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel(), idx[1:, 1:].ravel(), idx[1:, :-1].ravel()
    F = np.concatenate([np.stack([a, b, c2], 1), np.stack([a, c2, d], 1)])
    return Tess(V, F, N, np.stack([u.ravel(), v.ravel()], 1))


def _hemisphere(r: float, z0: float, sign: float) -> tuple[np.ndarray, np.ndarray]:
    t = np.linspace(0.0, np.pi / 2, N_CAP + 1)
    pts = np.stack([r * np.sin(t), z0 + sign * r * np.cos(t)], 1)
    nrm = np.stack([np.sin(t), sign * np.cos(t)], 1)
    return pts, nrm


def sphere(radii: np.ndarray, repeat: tuple[float, float]) -> Tess:
    """UV sphere; three different radii make an ellipsoid (normals follow the gradient p / r^2)."""
    t = np.linspace(0.0, np.pi, 2 * N_CAP + 1)
    prof = np.stack([np.sin(t), -np.cos(t)], 1)  # unit sphere, south pole first
    out = _revolve(prof, prof.copy(), repeat)
    out.V = out.V * radii
    n = out.N / radii if out.N is not None else None
    out.N = n / np.linalg.norm(n, axis=1, keepdims=True) if n is not None else None
    return out


def cylinder(r: float, hh: float, repeat: tuple[float, float]) -> Tess:
    prof = np.array([[0, -hh], [r, -hh], [r, -hh], [r, hh], [r, hh], [0, hh]], float)
    nrm = np.array([[0, -1], [0, -1], [1, 0], [1, 0], [0, 1], [0, 1]], float)
    return _revolve(prof, nrm, repeat)


def capsule(r: float, hh: float, repeat: tuple[float, float]) -> Tess:
    lo, nlo = _hemisphere(r, -hh, -1.0)
    hi, nhi = _hemisphere(r, hh, 1.0)
    return _revolve(np.concatenate([lo, hi[::-1]]), np.concatenate([nlo, nhi[::-1]]), repeat)


def box(half: np.ndarray, repeat: tuple[float, float]) -> Tess:
    """Six faces of four own vertices each, so the normals stay hard; every face holds one full texture tile."""
    V, F, N, UV = [], [], [], []
    for axis in range(3):
        u_ax, v_ax = (axis + 1) % 3, (axis + 2) % 3
        for sign in (-1.0, 1.0):
            base = len(V)
            for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = np.zeros(3)
                p[axis], p[u_ax], p[v_ax] = sign * half[axis], du * half[u_ax], dv * half[v_ax]
                V.append(p)
                UV.append(((du + 1) / 2 * repeat[0], (dv + 1) / 2 * repeat[1]))
                n = np.zeros(3)
                n[axis] = sign
                N.append(n)
            F += [(base, base + 1, base + 2), (base, base + 2, base + 3)] if sign > 0 else [(base, base + 2, base + 1), (base, base + 3, base + 2)]
    return Tess(np.array(V), np.array(F), np.array(N), np.array(UV))


def plane(sx: float, sy: float, repeat: tuple[float, float], uniform: bool) -> tuple[Tess, bool]:
    """A rectangle at z=0 facing +z. A zero size (endless plane) becomes an ENDLESS_HALF patch; the flag says so."""
    endless = sx <= 0 or sy <= 0
    if endless:
        sx = sy = ENDLESS_HALF
    corners = np.array([[-sx, -sy], [sx, -sy], [sx, sy], [-sx, sy]])
    if uniform:  # texrepeat = tiles per metre
        uv = corners * np.array(repeat)
    else:  # texrepeat = tiles across the whole plane
        uv = (corners / np.array([sx, sy]) * 0.5 + 0.5) * np.array(repeat)
    V = np.concatenate([corners, np.zeros((4, 1))], 1)
    return Tess(V, np.array([[0, 1, 2], [0, 2, 3]]), np.tile([0.0, 0.0, 1.0], (4, 1)), uv), endless


def signed_volume(t: Tess) -> float:
    """> 0 for a closed mesh with outward CCW faces (the unit test of the winding)."""
    a, b, c = (t.V[t.F[:, i]] for i in range(3))
    return float(np.einsum("ij,ij->", a, np.cross(b, c)) / 6)
