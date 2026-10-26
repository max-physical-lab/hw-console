"""The pages' FK (hwc/web/shared/kin/fk.js) is the reference FK (hwc.kin.fk) on robots built by `hwc build`:
fixed arm, free biped, and the feature zoo (degree and eulerseq, ref offsets, slide joints, tilted axes), at random
joints and a random free base, to 1e-9 (mm and unit rotation entries)."""

from __future__ import annotations

import json

import numpy as np
import pytest

from hwc import kin
from tests.builder import built
from tests.test_web_fk import _node

TOL = 1e-9


@pytest.mark.parametrize("fixture", ["arm2", "biped_lite", "zoo"])
def test_js_fk_is_the_reference_fk(fixture, tmp_path):
    project, result = built(fixture, tmp_path)
    assert result.ok, [p.text() for p in result.errors]
    path = project.root / project.assets / "robot.json"
    robot = json.loads(path.read_text())
    rng = np.random.default_rng(11)
    free = robot["kin"]["base"]["kind"] == "free"
    cases, want = [], []
    for _ in range(8):
        q = np.array([rng.uniform(*j["range"]) if j["range"] else rng.uniform(-1, 1) for j in robot["joints"]])
        case: dict = {"q": q.tolist()}
        base = None
        if free:
            p, quat = rng.uniform(-400, 400, 3), rng.normal(size=4)
            quat /= np.linalg.norm(quat)
            case["base"] = {"p": p.tolist(), "quat": quat.tolist()}
            base = kin.base_T(p, quat)
        cases.append(case)
        want.append(kin.fk(robot, q, base))
    kinds = {j["type"] for j in robot["joints"]}
    worst = 0.0
    for page, ref in zip(_node(path, cases), want, strict=True):
        for T, Tref in zip(page, ref, strict=True):
            R, t = np.reshape(T["R"], (3, 3)), np.array(T["t"])
            worst = max(worst, float(np.abs(R - Tref[:3, :3]).max()), float(np.abs(t - Tref[:3, 3]).max()))
    print(f"{fixture} ({', '.join(sorted(kinds))}, base {robot['kin']['base']['kind']}): worst difference {worst:.2e}")
    assert worst < TOL
    if fixture == "zoo":
        assert "slide" in kinds, "the zoo must keep a slide joint: the JS slide path is only checked here"
