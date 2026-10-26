# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""The FK gate of `hwc build`: the *built files* against MuJoCo.

For random joint vectors (and a random free-base pose) the pose of every robot body and the position of every glb vertex
of the robot are computed twice: by `hwc.kin.fk` from robot.json applied to the vertices read back from model.glb, and by
`mj_forward` (xpos / xmat) on the compiled MJCF. The largest difference is the number the build reports and the tests pin
(TOL_M = 1e-6 m). It reads robot.json and the glb, never the importer's intermediate arrays."""

from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Any

import mujoco
import numpy as np

from hwc import kin
from hwc.project import Project

TOL_M = 1e-6
TRIALS = 24


def read_glb(path: Path) -> dict[str, np.ndarray]:
    """node name -> (n, 3) float64 vertices as stored (mm, world coordinates at qpos0)."""
    raw = path.read_bytes()
    magic, _, length = struct.unpack_from("<III", raw)
    assert magic == 0x46546C67 and length == len(raw), f"{path} is not a GLB 2.0 file"
    jlen, _ = struct.unpack_from("<II", raw, 12)
    doc = json.loads(raw[20:20 + jlen])
    bin_off = 20 + jlen + 8
    out = {}
    for node in doc["nodes"]:
        acc = doc["accessors"][doc["meshes"][node["mesh"]]["primitives"][0]["attributes"]["POSITION"]]
        view = doc["bufferViews"][acc["bufferView"]]
        out[node["name"]] = np.frombuffer(raw, "<f4", acc["count"] * 3, bin_off + view["byteOffset"] + acc.get("byteOffset", 0)).reshape(-1, 3).astype(np.float64)
    return out


def _random_q(robot: dict[str, Any], rng: np.random.Generator) -> np.ndarray:
    q = []
    for j in robot["joints"]:
        lo, hi = j["range"] if j["range"] else ((-1.0, 1.0) if j["type"] == "hinge" else (-20.0, 20.0))
        q.append(rng.uniform(max(lo, -3.0 if j["type"] == "hinge" else -1e9), min(hi, 3.0 if j["type"] == "hinge" else 1e9)))
    return np.array(q)


def run(project: Project, trials: int = TRIALS, seed: int = 0) -> dict[str, Any]:
    robot = json.loads(project.robot_json.read_text())
    nodes = read_glb(project.assets / "model.glb")
    m = mujoco.MjModel.from_xml_path(str(project.scenes["default"]))
    d = mujoco.MjData(m)
    mujoco.mj_forward(m, d)
    bid = [mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, b["name"]) for b in robot["kin"]["bodies"]]
    x0, R0 = d.xpos.copy(), d.xmat.copy().reshape(-1, 3, 3)
    adr = [int(m.jnt_qposadr[mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_JOINT, j["name"])]) for j in robot["joints"]]
    free = robot["kin"]["base"]["kind"] == "free"
    free_adr = int(m.jnt_qposadr[np.flatnonzero(m.jnt_type == mujoco.mjtJoint.mjJNT_FREE)[0]]) if free else -1
    rng = np.random.default_rng(seed)
    err = {"vertex_m": 0.0, "pose_m": 0.0, "rot": 0.0}
    n_vert = 0
    for _ in range(trials):
        q = _random_q(robot, rng)
        mujoco.mj_resetData(m, d)
        for i, j in enumerate(robot["joints"]):
            d.qpos[adr[i]] = q[i] / (1000.0 if j["type"] == "slide" else 1.0)
        base = None
        if free:
            p = d.qpos[free_adr:free_adr + 3] = rng.uniform(-0.3, 0.3, 3)
            quat = d.qpos[free_adr + 3:free_adr + 7] = (v := rng.normal(size=4)) / np.linalg.norm(v)
            base = kin.base_T(p * 1000.0, quat)
        mujoco.mj_forward(m, d)
        T = kin.fk(robot, q, base)
        x1, R1 = d.xpos, d.xmat.reshape(-1, 3, 3)
        for k, b in enumerate(robot["kin"]["bodies"]):
            want = np.eye(4)
            want[:3, :3], want[:3, 3] = R1[bid[k]], x1[bid[k]] * 1000.0
            have = T[k] @ np.block([[R0[bid[k]], x0[bid[k]][:, None] * 1000.0], [np.zeros((1, 3)), np.ones((1, 1))]])
            err["rot"] = max(err["rot"], float(np.abs(have[:3, :3] - want[:3, :3]).max()))
            err["pose_m"] = max(err["pose_m"], float(np.abs(have[:3, 3] - want[:3, 3]).max()) / 1000.0)
            for pid in b["ids"]:
                V0 = nodes[pid]
                expect = (V0 - x0[bid[k]] * 1000.0) @ R0[bid[k]] @ R1[bid[k]].T + x1[bid[k]] * 1000.0
                got = V0 @ T[k][:3, :3].T + T[k][:3, 3]
                err["vertex_m"] = max(err["vertex_m"], float(np.abs(got - expect).max()) / 1000.0)
                n_vert += len(V0)
    return {"trials": trials, "bodies": len(bid), "vertices_per_trial": n_vert // max(trials, 1), "max_vertex_err_m": err["vertex_m"],
            "max_pose_err_m": err["pose_m"], "max_rot_err": err["rot"], "tol_m": TOL_M, "ok": max(err["vertex_m"], err["pose_m"]) <= TOL_M and err["rot"] <= 1e-8}
