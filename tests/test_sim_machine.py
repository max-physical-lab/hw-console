"""`hwc new` on a made-up two-joint design: the folder it makes, the scene `hwc build` derives, a re-import's diff."""

import base64
import json

import numpy as np
import pytest

from hwc.ops.describe import git_describe, parse_describe
from hwc.project import ConfigError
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


def _parallelogram(gap: float) -> dict:
    """Two cranks and a coupler, one motor; `gap` mm: how far the closing joint's two ends lie apart."""
    boxes = [_box("foot", "foot", (160, 40, 20), (-40, -20, 0), 400), _box("motor", "sts3215", (40, 20, 40), (-20, -10, 20), 60),
             _box("crank", "crank", (10, 10, 100), (-5, -5, 60), 30), _box("coupler", "coupler", (80, 10, 10), (0, -5, 155), 30),
             _box("rocker", "rocker", (10, 10, 100), (75, -5, 60), 30)]  # fmt: skip
    axis = [0, 1, 0]
    joints = [{"name": n, "slides": False, "value": 0, "limits": None, "axis": [at, axis]}
              for n, at in (("Drive", [0, 0, 60]), ("Elbow", [0, 0, 160]), ("Rocker", [80, 0, 60]))]  # fmt: skip
    pairs = [((0, 1), 0, 0), ((1, 2), 0, 1), ((2, 3), 1, 2), ((0, 4), 2, 3)]
    ends = [{"body": b, "frame": {"o": [80 + d, 0, 160], "z": axis}} for b, d in ((3, 0), (4, gap))]
    linkage = {"joints": [{"ends": [{"body": a}, {"body": b}], "hinges": {"start": s, "end": e}} for (a, b), s, e in pairs], "hinges": [],
               "closes": [[{"ends": ends}, "Turn"]]}  # fmt: skip
    return {"format": "built 1", "bodies": [b for b, _ in boxes], "shapes": {b["shape"]: s for b, s in boxes}, "joints": joints,
            "plan": {"bodies": [[b["shape"], 0] for b, _ in boxes], "linkage": linkage}, "physics": {"places": [np.eye(4).ravel().tolist()] * 5}}  # fmt: skip


def test_a_closed_loop_follows_its_motor(tmp_path):
    source = tmp_path / "export.json"
    source.write_text(json.dumps(_parallelogram(0.0)))
    ok, lines = new("linkage", source, root=tmp_path / "linkage", rev="0" * 12)
    assert ok, lines
    facts = json.loads((tmp_path / "linkage" / "assets" / "sim" / "machine.json").read_text())
    assert [j["name"] for j in facts["joints"]] == ["drive"] and set(facts["passive"]) == {"elbow", "rocker"}
    assert facts["loops"]["count"] == 1 and facts["loops"]["residual_mm"] < 0.5
    source.write_text(json.dumps(_parallelogram(1.0)))
    with pytest.raises(ConfigError, match="does not close"):
        new("open", source, root=tmp_path / "open", rev="0" * 12)


MJCF = """<mujoco><worldbody><body name="a" pos="0 0 .05"><joint name="shoulder" axis="0 1 0" range="-90 90"/><geom type="box" size=".01 .01 .05"/>
<body name="b" pos="0 0 .1"><joint name="lift" type="slide" axis="0 0 1" range="0 .03"/><geom type="box" size=".008 .008 .02"/></body></body></worldbody></mujoco>"""
URDF = """<robot name="arm"><link name="foot"/>
<link name="a"><inertial><mass value=".1"/><inertia ixx=".001" iyy=".001" izz=".001" ixy="0" ixz="0" iyz="0"/></inertial><visual><geometry><box size=".02 .02 .1"/></geometry></visual></link>
<link name="b"><inertial><mass value=".05"/><inertia ixx=".0001" iyy=".0001" izz=".0001" ixy="0" ixz="0" iyz="0"/></inertial><visual><geometry><box size=".01 .01 .04"/></geometry></visual></link>
<joint name="shoulder" type="revolute"><parent link="foot"/><child link="a"/><origin xyz="0 0 .05"/><axis xyz="0 1 0"/><limit lower="-1.5" upper="1.5" effort="2" velocity="3"/></joint>
<joint name="lift" type="prismatic"><parent link="a"/><child link="b"/><origin xyz="0 0 .1"/><axis xyz="0 0 1"/><limit lower="0" upper=".03" effort="5" velocity=".1"/></joint></robot>"""


@pytest.mark.parametrize(("name", "text"), [("arm.xml", MJCF), ("arm.urdf", URDF)])
def test_new_from_a_model_of_its_own(tmp_path, name, text):
    (tmp_path / name).write_text(text)
    ok, lines = new("arm", tmp_path / name, root=tmp_path / "arm", rev="0" * 12)
    assert ok, lines
    facts = json.loads((tmp_path / "arm" / "assets" / "sim" / "machine.json").read_text())
    assert [(j["name"], j["slides"]) for j in facts["joints"]] == [("shoulder", False), ("lift", True)]


def test_a_design_without_joints_asks_for_them_and_takes_them(tmp_path):
    design = _design(90)
    design["plan"]["linkage"]["joints"] = [{"ends": [{"body": a}, {"body": b}], "hinges": {"start": 0, "end": 0}} for a, b in ((0, 1), (1, 2), (2, 3))]
    design["joints"] = []
    for body in design["bodies"]:
        body["grams"] = None
    source = tmp_path / "export.json"
    source.write_text(json.dumps(design))
    root = tmp_path / "lamp"
    with pytest.raises(ConfigError, match="declare in hwc.json"):
        new("lamp", source, root=root, rev="0" * 12)
    config = json.loads((root / "hwc.json").read_text())
    config["sim"]["joints"] = {"neck": {"parts": ["arm", "tip"], "point": [0, 0, 60], "axis": [0, 1, 0], "limits": [-30, 30]}}
    (root / "hwc.json").write_text(json.dumps(config))
    ok, lines = new("lamp", source, root=root)
    assert ok and any("no mass in the design" in line for line in lines), lines
    facts = json.loads((root / "assets" / "sim" / "machine.json").read_text())
    assert [j["name"] for j in facts["joints"]] == ["neck"]


def test_a_shipped_release_names_its_commit(tmp_path):
    (tmp_path / "COMMIT").write_text("0123456789abcdef0123\n")
    assert parse_describe(git_describe(tmp_path)) == ("0123456789ab", False)


def _rod(name: str, radius: float, length: float, at: tuple[float, float, float]) -> tuple[dict, dict]:
    """A 24-sided cylinder along x."""
    turns = np.linspace(0, 2 * np.pi, 24, endpoint=False)
    ring = np.stack([np.zeros(24), radius * np.cos(turns), radius * np.sin(turns)], axis=1)
    points = (np.concatenate([ring, ring + [length, 0, 0], [[0, 0, 0], [length, 0, 0]]]) + at).astype("<f4")
    faces = [f for i in range(24) for j in [(i + 1) % 24] for f in ((i, j, 24 + j), (i, 24 + j, 24 + i), (48, j, i), (49, 24 + i, 24 + j))]
    body, shape = _box(name, name, (1, 1, 1), (0, 0, 0), 20)
    shape = {"positions": base64.b64encode(points.tobytes()).decode(), "indices": base64.b64encode(np.array(faces, "<u4").tobytes()).decode()}
    return body, shape


def test_joints_are_suggested_from_coaxial_round_parts(tmp_path):
    parts = [_box("foot", "foot", (100, 60, 20), (-50, -30, 0), 400), _rod("bearing_608", 11, 7, (-20, 0, 60)),
             _rod("drive_shaft", 4, 60, (-30, 0, 60)), _rod("pulley", 15, 8, (20, 0, 60)), _rod("pan_head_screw", 3, 12, (-30, 0, 60))]  # fmt: skip
    design = {"format": "built 1", "bodies": [b for b, _ in parts], "shapes": {b["shape"]: s for b, s in parts}, "joints": [],
              "plan": {"bodies": [[b["shape"], 0] for b, _ in parts], "linkage": {"joints": [], "hinges": []}}}  # fmt: skip
    source = tmp_path / "export.json"
    source.write_text(json.dumps(design))
    with pytest.raises(ConfigError) as refused:
        new("belt", source, root=tmp_path / "belt", rev="0" * 12)
    said = refused.value.problems[0].message
    assert "pulley: centre [24, 0, 60], radius 15.0, axis [1, 0, 0]" in said and '"pulley": {' in said, said
    ok, lines = new("belt", source, root=tmp_path / "belt", accept=True)
    assert ok, lines
    joint = json.loads((tmp_path / "belt" / "hwc.json").read_text())["sim"]["joints"]["pulley"]
    assert sorted(joint["parts"]) == ["drive_shaft", "pulley"] and joint["axis"] == [1.0, 0.0, 0.0]
