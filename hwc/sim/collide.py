# pyright: reportAttributeAccessIssue=false
"""Which links of a design meet: every link's convex hull collides with every other one's, but for the pairs that always
touch: a link and the one it hangs on, the two links of a loop's hinge, and any pair already in contact where the machine is
built, at home or parked."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import mujoco

HULL = "hull_"  # the name's start of a link's convex hull mesh


def _hulls(model: Any) -> dict[int, int]:
    """body -> its hull geom."""
    return {int(model.geom_bodyid[g]): g for g in range(model.ngeom)
            if model.geom_type[g] == mujoco.mjtGeom.mjGEOM_MESH and model.mesh(int(model.geom_dataid[g])).name.startswith(HULL)}


def _hung_on(model: Any, body: int, hulls: dict[int, int]) -> int:
    """The nearest body nearer the base that has a hull (0: none): a link on several joints has empty bodies between."""
    up = int(model.body_parentid[body])
    while up and up not in hulls:
        up = int(model.body_parentid[up])
    return up


def _touching(model: Any, axes: Sequence[Any], pose: str | None, hulls: dict[int, int]) -> set[tuple[int, int]]:
    """The pairs in contact with every joint at its axis' `pose` ("home", "park"; None: as the design was drawn)."""
    data = mujoco.MjData(model)
    if pose:
        at = {a.name: a.to_si(getattr(a, pose)) for a in axes}
        at |= {a.name: at[a.follows[0]] * a.follows[1] for a in axes if a.follows and a.follows[0] in at}
        for name, q in at.items():
            data.qpos[model.joint(name).qposadr[0]] = q
    mujoco.mj_forward(model, data)
    still = model.body_weldid
    return {(a, b) for a in hulls for b in hulls
            if a < b and still[a] != still[b] and mujoco.mj_geomDistance(model, data, hulls[a], hulls[b], 0.001, None) <= 0}


def exclude_touching(spec: Any, axes: Sequence[Any], loops: Sequence[Any]) -> list[tuple[str, str]]:
    """Adds to `spec` a contact exclusion for every pair that always touches; -> those pairs' body names."""
    model = spec.compile()
    hulls = _hulls(model)
    pairs = {(up, b) for b in hulls if (up := _hung_on(model, b, hulls))}
    pairs |= {(model.body(x.a).id, model.body(x.b).id) for x in loops}
    # a closed loop stands true only where it was drawn: other poses leave its passive joints astray
    for pose in (None,) if loops else (None, "home", "park"):
        pairs |= _touching(model, axes, pose, hulls)
    names = sorted({(model.body(a).name, model.body(b).name) for a, b in pairs})
    for a, b in names:
        spec.add_exclude(bodyname1=a, bodyname2=b)
    return names
