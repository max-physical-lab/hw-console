# pyright: reportAttributeAccessIssue=false
"""Closed loops of a design in MuJoCo: each closing hinge is two `connect` equalities between sites on its axis, which the
tree's passive joints then follow. No solver of our own: MuJoCo's constraint solver holds the loops."""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping
from typing import Any

import mujoco
import numpy as np

from hwc.project import ConfigError
from hwc.schemas import Problem
from hwc.sim.design import BASE, Joint, Link, Loop, name_of

HALF_M = 0.02  # the two points of a closing hinge, either side of its middle
SOLREF, SOLIMP = [0.004, 1.0], [0.95, 0.99, 0.001, 0.5, 2.0]  # 2 timesteps: as stiff as the step allows
SETTLE_S = 2.0
OPEN_MM = 2.0  # a loop that stands further apart than this at rest is not held


def _refused(message: str, fix: str) -> ConfigError:
    return ConfigError("design", [Problem("loops", message, fix)])


def _paths(links: list[Link]) -> dict[str, set[str]]:
    """link -> the joints between it and the base."""
    out: dict[str, set[str]] = {}
    for link in links:  # parents come first
        out[link.name] = out.get(link.parent or "", set()) | {j.name for j, _, _ in link.joints}
    return out


def joints_in(links: list[Link], loops: list[Loop]) -> frozenset[str]:
    paths = _paths(links)
    return frozenset().union(*[paths[x.a] ^ paths[x.b] for x in loops])


def _origin(link: Link) -> np.ndarray:
    return link.joints[0][1] / 1000 if link.joints else np.zeros(3)


def _sites(k: int) -> list[tuple[str, str]]:
    return [(f"loop{k}{side}_a", f"loop{k}{side}_b") for side in (0, 1)]


def close(spec: Any, links: list[Link], loops: list[Loop]) -> None:
    by = {x.name: x for x in links}
    for k, loop in enumerate(loops):
        for (first, second), sign in zip(_sites(k), (-1, 1), strict=True):
            point = loop.point / 1000 + sign * HALF_M * loop.axis
            for site, link in ((first, by[loop.a]), (second, by[loop.b])):
                body = spec.body(link.name)
                body.add_site(name=site, pos=point - _origin(link), size=[0.001] * 3, group=4)
            spec.add_equality(type=mujoco.mjtEq.mjEQ_CONNECT, objtype=mujoco.mjtObj.mjOBJ_SITE, name=f"loop{k}_{(sign + 1) // 2}",
                              name1=first, name2=second, solref=SOLREF, solimp=SOLIMP)


def _mobility(model: Any, loops: list[Loop]) -> int:
    """In how many independent ways the closed machine can move, from where it is built."""
    data = mujoco.MjData(model)
    mujoco.mj_forward(model, data)
    rows = []
    for k in range(len(loops)):
        for pair in _sites(k):
            jac = [np.zeros((3, model.nv)), np.zeros((3, model.nv))]
            for name, j in zip(pair, jac, strict=True):
                mujoco.mj_jacSite(model, data, j, None, model.site(name).id)
            rows.append(jac[0] - jac[1])
    return model.nv - int(np.linalg.matrix_rank(np.concatenate(rows), tol=1e-6))


def float_handles(links: list[Link], loops: list[Loop], axes: list[Any], build: Callable[[list[Link], list[Any]], Any],
                  axis: Callable[..., Any]) -> list[Any]:
    """A design poses a closed machine with a joint no motor and no bearing stands behind (a platform's "heave"). With it
    the motors would fight, so what it carries floats instead: six joints nothing drives. -> the axes, `links` changed."""
    paths = _paths(links)
    driven = {a.name for a in axes if a.servo}
    for loop in loops:
        if not (paths[loop.a] ^ paths[loop.b]) & driven:
            raise _refused(f"the loop closed at {loop.a} - {loop.b} has no motor", "show the motor in the design, or name it in sim.joints")

    def moves() -> int:
        spec = build(links, axes)
        close(spec, links, loops)
        return _mobility(spec.compile(), loops)

    if (free := moves()) >= len(driven):
        return axes
    ends = {x.a for x in loops} | {x.b for x in loops}
    for link in links:
        if link.parent == BASE and link.name in ends and len(link.joints) == 1 and link.joints[0][0].name not in driven:
            handle = link.joints[0][0].name
            axes = [a for a in axes if a.name != handle]
            points = np.concatenate([p.tris.reshape(-1, 3) for p in link.parts])
            middle, stem = (points.min(0) + points.max(0)) / 2, name_of(link.parts[0].unit)
            link.joints = []
            for slides, prefix in ((True, ""), (False, "r")):
                for letter, unit in zip("xyz", np.eye(3), strict=True):
                    name = f"{stem}_{prefix}{letter}"
                    link.joints.append((Joint(name, slides, 0.0, None, None), middle, unit))
                    axes.append(axis(name, slides, None, 0.0, closed=True))
    if (free := moves()) < len(driven):
        raise _refused(f"{len(driven)} motors on a mechanism that moves {free} ways: they would fight", "make the extra ones passive in sim.joints")
    return axes


def settle(spec: Any, loops: list[Loop], home: Mapping[str, float]) -> dict[str, Any]:
    """Holds the home pose for a while under gravity. -> how far the loops stand open and how fast it simulates."""
    model = spec.compile()
    data = mujoco.MjData(model)
    for name, q in home.items():
        data.qpos[model.joint(name).qposadr[0]] = q
    for a in range(model.nu):
        data.ctrl[a] = data.qpos[model.jnt_qposadr[model.actuator_trnid[a, 0]]]
    pairs = [[model.site(n).id for n in pair] for k in range(len(loops)) for pair in _sites(k)]
    began = time.perf_counter()
    mujoco.mj_step(model, data, nstep=round(SETTLE_S / model.opt.timestep))
    rate = SETTLE_S / (time.perf_counter() - began)
    mujoco.mj_forward(model, data)
    apart = max(float(np.linalg.norm(data.site_xpos[a] - data.site_xpos[b])) for a, b in pairs) * 1000
    if not apart <= OPEN_MM:
        raise _refused(f"the home pose does not hold: a loop stands {apart:.1f} mm open under gravity", "check the motors' strength and the masses")
    return {"count": len(loops), "residual_mm": round(apart, 3), "realtime": round(rate, 1)}
