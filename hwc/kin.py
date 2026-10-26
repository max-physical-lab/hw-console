"""Reference forward kinematics from robot.json, exactly the semantics frozen in robot.schema.json (mm, rad):

    T(body k) = T_base_delta . screw(J1, q1 - qpos0_1) ... screw(Jk, qk - qpos0_k)

Every joint J is a line (point, dir) in qpos0 world coordinates; a body without a joint rides on its parent. A root with
attach "base" starts from T_base_delta, one with attach "world" from the identity (as web/shared/kin/fk.js).
The returned matrices act on points expressed in qpos0 world coordinates (mesh vertices in model.glb).
T_base_delta = T(base pose) . T(base.qpos0)^-1 for a free base, identity for a fixed one. Python/numpy only, no mujoco."""

from __future__ import annotations

from typing import Any

import numpy as np


def quat_matrix(q: Any) -> np.ndarray:
    w, x, y, z = (a := np.asarray(q, float)) / np.linalg.norm(a)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def pose_T(pose: dict[str, Any]) -> np.ndarray:
    """4x4 from a robot.json pose {"R": row-major 9, "t": mm}."""
    T = np.eye(4)
    T[:3, :3] = np.asarray(pose["R"], float).reshape(3, 3)
    T[:3, 3] = pose["t"]
    return T


def base_T(p_mm: Any, quat: Any) -> np.ndarray:
    """The wire's base pose (position in mm, quaternion [w, x, y, z]) as a 4x4."""
    T = np.eye(4)
    T[:3, :3] = quat_matrix(quat)
    T[:3, 3] = p_mm
    return T


def screw(kind: str, point: Any, direction: Any, theta: float) -> np.ndarray:
    """Rotation by theta (rad) about the line, or translation by theta (mm) along it."""
    d = np.asarray(direction, float)
    d = d / np.linalg.norm(d)
    T = np.eye(4)
    if kind == "slide":
        T[:3, 3] = d * theta
        return T
    K = np.array([[0, -d[2], d[1]], [d[2], 0, -d[0]], [-d[1], d[0], 0]])
    R = np.eye(3) + np.sin(theta) * K + (1 - np.cos(theta)) * (K @ K)
    T[:3, :3] = R
    T[:3, 3] = np.asarray(point, float) - R @ np.asarray(point, float)
    return T


def base_delta(robot: dict[str, Any], base: np.ndarray | None) -> np.ndarray:
    """T_base_delta for the base pose `base` (4x4, mm); None means the home pose."""
    b = robot["kin"]["base"]
    if b["kind"] == "fixed":
        return np.eye(4)
    if b["kind"] != "free":
        raise NotImplementedError("hwc.kin implements base kinds 'fixed' and 'free'; 'euler6' poses are decoded by the wire reader")
    return (pose_T(b["home"]) if base is None else base) @ np.linalg.inv(pose_T(b["qpos0"]))


def fk(robot: dict[str, Any], q: Any, base: np.ndarray | None = None) -> np.ndarray:
    """(n_bodies, 4, 4) transforms in kin.bodies order. `q` is in joints order: rad for hinge, mm for slide."""
    joints = robot["joints"]
    out = np.empty((len(robot["kin"]["bodies"]), 4, 4))
    delta = base_delta(robot, base)
    for k, body in enumerate(robot["kin"]["bodies"]):
        T = out[body["parent"]] if body["parent"] >= 0 else delta if body["attach"] == "base" else np.eye(4)  # a "world" root stays put
        j = body["joint"]
        if j is not None:
            jn = joints[j["index"]]
            T = T @ screw(jn["type"], j["point"], j["dir"], float(q[j["index"]]) - jn["qpos0"])
        out[k] = T
    return out
