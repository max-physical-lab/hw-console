# pyright: reportAttributeAccessIssue=false
"""The pages' forward chain is MuJoCo's: for random joints (and a random free base) every body of the toy robots,
placed by hwc/web/shared/kin/fk.js from robot.json, is where mj_forward puts it.

A body's frame now = T_body · (its frame at qpos0): the meshes are exported at qpos0, so T maps the exported world
onto the posed one. robot.json is rounded (1e-4 mm points, 1e-6 axes: tests/toy_robot.py), hence the tolerances."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import mujoco
import numpy as np
import pytest

from hwc.mj import Scene
from tests.toy_robot import toy

ROOT = Path(__file__).resolve().parent.parent
POS_TOL_MM = 5e-3
ROT_TOL = 5e-6


def _bodies(scene: Scene, robot: dict) -> list[int]:
    return [mujoco.mj_name2id(scene.model, mujoco.mjtObj.mjOBJ_BODY, b["name"]) for b in robot["kin"]["bodies"]]


def _node(robot_path: Path, cases: list[dict]) -> list[list[dict]]:
    out = subprocess.run(["node", str(ROOT / "tests" / "fk_toy.mjs"), str(robot_path), json.dumps(cases)], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def _random_quat(rng) -> np.ndarray:
    q = rng.normal(size=4)
    return q / np.linalg.norm(q)


@pytest.mark.parametrize("name", ["arm2", "biped_lite"])
def test_the_pages_chain_is_mujocos(name, tmp_path):
    project, robot = toy(name, tmp_path)
    scene = Scene(project)
    ids = _bodies(scene, robot)
    m, d = scene.model, scene.data
    mujoco.mj_resetData(m, d)  # qpos0: the frame the meshes were exported in
    mujoco.mj_forward(m, d)
    x0 = [(d.xpos[i].copy(), d.xmat[i].reshape(3, 3).copy()) for i in ids]
    rng = np.random.default_rng(7)
    free = robot["kin"]["base"]["kind"] == "free"
    cases, truth = [], []
    for _ in range(6):
        lo = np.array([j["range"][0] if j["range"] else -1.0 for j in robot["joints"]])
        hi = np.array([j["range"][1] if j["range"] else 1.0 for j in robot["joints"]])
        q = rng.uniform(lo, hi)
        case: dict = {"q": q.tolist()}
        mujoco.mj_resetData(m, d)
        scene.set_q(q)
        if free:
            assert scene._base is not None
            p, quat = rng.uniform(-0.3, 0.3, 3) + [0, 0, 0.3], _random_quat(rng)
            d.qpos[scene._base:scene._base + 7] = [*p, *quat]
            case["base"] = {"p": (p * 1000).tolist(), "quat": quat.tolist()}
        mujoco.mj_forward(m, d)
        truth.append([(d.xpos[i].copy(), d.xmat[i].reshape(3, 3).copy()) for i in ids])
        cases.append(case)
    path = tmp_path / "robot.json"
    path.write_text(json.dumps(robot))
    pages = _node(path, cases)
    worst_p = worst_r = 0.0
    for page, posed in zip(pages, truth, strict=True):
        for T, (p_now, R_now), (p0, R0) in zip(page, posed, x0, strict=True):
            R, t = np.reshape(T["R"], (3, 3)), np.array(T["t"])
            worst_r = max(worst_r, float(np.abs(R @ R0 - R_now).max()))
            worst_p = max(worst_p, float(np.abs(R @ (p0 * 1000) + t - p_now * 1000).max()))
    print(f"{name}: worst position error {worst_p:.2e} mm, rotation {worst_r:.2e}")
    assert worst_p < POS_TOL_MM and worst_r < ROT_TOL, (worst_p, worst_r)
