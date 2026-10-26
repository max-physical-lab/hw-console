"""A robot built by `hwc build` and drawn by the page code (model.glb + catalog.json + robot.json through GLTFLoader,
organize, attachRobot, in node without a GPU): every mesh's matrix is its body's reference FK (hwc.kin) and the static
parts stay put. The glb's own materials are kept (hwc.catalog/1), the robot/static kinds come through."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

from hwc import kin
from tests.builder import built

ROOT = Path(__file__).resolve().parent.parent


def test_built_biped_is_drawn_where_the_reference_fk_puts_it(tmp_path):
    project, result = built("biped_lite", tmp_path)
    assert result.ok, [p.text() for p in result.errors]
    assets = project.root / project.assets
    robot = json.loads((assets / "robot.json").read_text())
    rng = np.random.default_rng(5)
    cases, want = [], []
    for _ in range(3):
        q = rng.uniform(0.0, 1.0, len(robot["joints"]))
        p, quat = rng.uniform(-200, 200, 3), rng.normal(size=4)
        quat /= np.linalg.norm(quat)
        cases.append({"q": q.tolist(), "base": {"p": p.tolist(), "quat": quat.tolist()}})
        want.append(kin.fk(robot, q, kin.base_T(p, quat)))
    out = subprocess.run(["node", str(ROOT / "tests" / "scene_built.mjs"), str(assets), json.dumps(cases)], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    got = json.loads(out.stdout)
    body_of = {pid: k for k, b in enumerate(robot["kin"]["bodies"]) for pid in b["ids"]}
    statics = set(robot["scenes"]["default"]["static"])
    assert set(got["kinds"]) == set(body_of) | statics | {"step-0"}  # the other scene's prop is in the model
    assert {got["kinds"][i] for i in body_of} == {"robot"} and {got["kinds"][i] for i in statics} == {"static"}
    assert got["hidden"] == ["step-0"], "only the other scene's prop is not drawn"
    assert got["opaque"] > 0, "the parts keep the glb's own colours"
    worst = 0.0
    for draw, ref in zip(got["draws"], want, strict=True):
        for pid, m in draw.items():
            M = np.array(m).reshape(4, 4).T  # three.js stores column-major
            T = ref[body_of[pid]] if pid in body_of else np.eye(4)
            worst = max(worst, float(np.abs(M - T).max()))
    print(f"worst matrix difference {worst:.2e}")
    assert worst < 1e-9
    assert len(got["follow"]) == len(cases)
