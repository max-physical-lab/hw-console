"""`hwc new` on a made-up two-joint design: the folder it makes, the scene `hwc build` derives, a re-import's diff."""

import base64
import json

import numpy as np

from hwc.ops.describe import git_describe, parse_describe
from hwc.sim.new import new

CORNERS = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], dtype="<f4")
FACES = [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]


def _box(name: str, file: str, size: tuple[int, int, int], at: tuple[int, int, int], grams: float) -> tuple[dict, dict]:
    points = (CORNERS * size + at).astype("<f4")
    shape = {"positions": base64.b64encode(points.tobytes()).decode(), "indices": base64.b64encode(np.array(FACES, "<u4").tobytes()).decode()}
    body = {"id": f"main.asm#{name}", "path": [name], "file": file, "shape": name, "matrix": np.eye(4).ravel().tolist(), "color": "#808080", "grams": grams}
    return body, shape


def _design(top: float) -> dict:
    boxes = [_box("foot", "foot", (100, 100, 20), (-50, -50, 0), 400), _box("motor", "sts3215", (40, 20, 40), (-20, -10, 20), 60),
             _box("arm", "arm", (20, 20, 100), (-10, -10, 60), 80), _box("tip", "tip", (20, 20, 40), (-10, -10, 160), 20)]  # fmt: skip
    joints = [{"name": "Shoulder", "slides": False, "value": 0, "limits": [-90, top], "axis": [[0, 0, 60], [0, 1, 0]]},
              {"name": "Lift", "slides": True, "value": 0, "limits": [0, 30], "axis": [[0, 0, 160], [0, 0, 1]]}]  # fmt: skip
    pairs = [((0, 1), 0, 0), ((1, 2), 0, 1), ((2, 3), 1, 2)]
    linkage = {"joints": [{"ends": [{"body": a}, {"body": b}], "hinges": {"start": s, "end": e}} for (a, b), s, e in pairs], "hinges": []}
    return {"format": "built 1", "bodies": [b for b, _ in boxes], "shapes": {b["shape"]: s for b, s in boxes}, "joints": joints,
            "plan": {"bodies": [[b["shape"], 0] for b, _ in boxes], "linkage": linkage}}  # fmt: skip


def test_new_then_reimport(tmp_path):
    source = tmp_path / "export.json"
    source.write_text(json.dumps(_design(90)))
    root = tmp_path / "lamp"
    ok, lines = new("lamp", source, root=root, rev="0" * 12)
    assert ok, lines
    facts = json.loads((root / "assets" / "sim" / "machine.json").read_text())
    assert [j["name"] for j in facts["joints"]] == ["shoulder"]  # the slide has no motor: held
    assert facts["passive"] == ["lift"] and not facts["joints"][0]["assumed"]
    assert (root / "assets" / "robot.json").is_file()
    source.write_text(json.dumps(_design(45)))
    ok, lines = new("lamp", source, root=root)
    assert ok and any(line.startswith("shoulder: hi") for line in lines), lines


def test_a_shipped_release_names_its_commit(tmp_path):
    (tmp_path / "COMMIT").write_text("0123456789abcdef0123\n")
    assert parse_describe(git_describe(tmp_path)) == ("0123456789ab", False)
