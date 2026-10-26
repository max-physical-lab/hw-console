"""What `hwc build` puts in model.glb and robot.json, checked against the MJCF's own words (not against MuJoCo).

The expected vertices are computed here with plain numpy from the numbers written in the XML, using the documented
MJCF conventions; the FK gate in test_build.py covers MuJoCo-vs-robot.json."""

from __future__ import annotations

import json
import math

import numpy as np

from hwc import tessellate
from tests.builder import built, glb_json, read_glb

D = math.radians


def rx(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def ry(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def axis_angle(axis, a):
    k = np.asarray(axis, float) / np.linalg.norm(axis)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def zyx(e1, e2, e3):
    """<compiler eulerseq="zyx" angle="degree">: intrinsic z, then y, then x, angles in that order."""
    return rz(D(e1)) @ ry(D(e2)) @ rx(D(e3))


def matches(got, want, tol_mm=1e-3):
    """Same vertex set (order and duplicates are the mesh compiler's business)."""
    d = np.linalg.norm(got[:, None] - want[None], axis=2)
    return max(d.min(0).max(), d.min(1).max()) < tol_mm


def wedge():
    v = np.array([[0, 0, 0], [0.1, 0, 0], [0, 0.05, 0], [0, 0, 0.02], [0.1, 0, 0.02], [0, 0.05, 0.02]], float)
    return v


def test_arm_mesh_vertices_equal_the_obj_through_scale_pos_and_two_body_offsets(tmp_path):
    project, _ = built("arm2", tmp_path)
    cube = np.array([[x, y, z] for x in (-0.5, 0.5) for y in (-0.5, 0.5) for z in (-0.5, 0.5)], float)  # cube.obj: the unit cube
    want = cube * [0.02, 0.02, 0.2] + [0, 0, 0.05 + 0.05 + 0.1]  # scale, geom pos 0 0 0.1, bodies at z 0.05 and +0.05
    got = read_glb(project.assets / "model.glb")["link1-0"]
    assert matches(got, want * 1000)


def test_zoo_euler_axisangle_scale_and_body_chain(tmp_path):
    project, _ = built("zoo", tmp_path)
    nodes = read_glb(project.assets / "model.glb")
    root_R, root_p = zyx(10, 20, 30), np.array([0.1, -0.2, 0.5])
    # wedge_a: geom euler "0 0 90" under zyx = Rx(90), pos 0.1 0 0
    want_a = (wedge() @ zyx(0, 0, 90).T + [0.1, 0, 0]) @ root_R.T + root_p
    assert matches(nodes["root-1"], want_a * 1000)
    # wedge_b: root -> arm (pos .2 0 0, euler 0 0 45 = Rx 45) -> forearm (pos .3 0 0, axisangle 0 1 0 30) -> geom (scale 2 1 .5, pos, axisangle 1 1 0 60)
    arm_R, arm_p = root_R @ zyx(0, 0, 45), root_R @ [0.2, 0, 0] + root_p
    fore_R, fore_p = arm_R @ axis_angle([0, 1, 0], D(30)), arm_R @ [0.3, 0, 0] + arm_p
    want_b = (wedge() * [2, 1, 0.5] @ axis_angle([1, 1, 0], D(60)).T + [0.05, 0.05, 0]) @ fore_R.T + fore_p
    assert matches(nodes["forearm-2"], want_b * 1000)


def test_ids_count_every_geom_of_the_body_and_hidden_ones_leave_no_node(tmp_path):
    project, _ = built("zoo", tmp_path)
    nodes = read_glb(project.assets / "model.glb")
    assert "root-0" in nodes and "root-1" in nodes
    assert "root-2" not in nodes and "root-3" not in nodes  # group 3 shell, alpha 0 ghost: numbers stay reserved
    robot = json.loads(project.robot_json.read_text())
    body = {b["name"]: b for b in robot["kin"]["bodies"]}
    assert body["root"]["ids"] == ["root-0", "root-1"] and body["forearm"]["ids"] == ["forearm-0", "forearm-1", "forearm-2"]
    cat = json.loads((project.assets / "catalog.json").read_text())["parts"]
    assert cat["forearm-2"] == {"name": "root/arm/forearm/wedge_b", "kind": "robot"}
    assert cat["root-0"]["name"] == "root/torso" and cat["tail-0"]["name"] == "root/tail/capsule"


def test_joint_table_units_ref_default_classes_and_home(tmp_path):
    project, _ = built("zoo", tmp_path)
    robot = json.loads(project.robot_json.read_text())
    j = {x["name"]: x for x in robot["joints"]}
    assert [x["name"] for x in robot["joints"]] == ["arm_yaw", "elbow", "slide_y", "ref_hinge", "tail_pitch"]  # MJCF order
    assert math.isclose(j["arm_yaw"]["qpos0"], D(20)) and math.isclose(j["ref_hinge"]["qpos0"], D(35))
    assert j["arm_yaw"]["range"] == [-D(90), D(90)] or np.allclose(j["arm_yaw"]["range"], [-D(90), D(90)])
    assert j["slide_y"]["type"] == "slide" and j["slide_y"]["range"] == [-50.0, 50.0] and j["slide_y"]["home"] == 10.0  # mm
    assert np.allclose(j["tail_pitch"]["range"], [-D(40), D(40)])  # from <default class="soft">
    assert j["tail_pitch"]["home"] == 0.1 and j["elbow"]["actuator"] is None
    base = robot["kin"]["base"]
    assert np.allclose(base["home"]["t"], [100, -200, 550])
    assert np.allclose(np.array(base["home"]["R"]).reshape(3, 3), rz(D(45)), atol=1e-6)
    assert np.allclose(np.array(base["qpos0"]["R"]).reshape(3, 3), zyx(10, 20, 30), atol=1e-9)
    elbow = next(b for b in robot["kin"]["bodies"] if b["name"] == "forearm")["joint"]
    arm_R, arm_p = zyx(10, 20, 30) @ zyx(0, 0, 45), zyx(10, 20, 30) @ [0.2, 0, 0] + [0.1, -0.2, 0.5]
    fore_R, fore_p = arm_R @ axis_angle([0, 1, 0], D(30)), arm_R @ [0.3, 0, 0] + arm_p
    assert np.allclose(elbow["point"], (fore_R @ [0, 0.05, 0] + fore_p) * 1000, atol=1e-6)  # joint pos 0 0.05 0 in the forearm frame
    assert np.allclose(elbow["dir"], fore_R @ np.array([1, 1, 0]) / math.sqrt(2), atol=1e-9)


def test_materials_map_to_pbr(tmp_path):
    project, _ = built("zoo", tmp_path)
    doc = glb_json(project.assets / "model.glb")
    by = {m["name"]: m for m in doc["materials"]}

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    shiny = by["m_shiny"]
    pbr = shiny["pbrMetallicRoughness"]
    assert np.allclose(pbr["baseColorFactor"], [lin(0.8), lin(0.2), lin(0.1), 1.0], atol=1e-6)
    assert math.isclose(pbr["roughnessFactor"], 0.2) and math.isclose(pbr["metallicFactor"], 0.25)  # 1 - shininess, reflectance
    assert shiny["extensions"]["KHR_materials_specular"]["specularFactor"] == 1.0  # 2 x 0.9 clamped
    glass = by["m_glass"]
    assert glass["alphaMode"] == "BLEND" and math.isclose(glass["pbrMetallicRoughness"]["baseColorFactor"][3], 0.4)
    assert by["rgba_e5e51aff"]["pbrMetallicRoughness"]["roughnessFactor"] == 0.5  # a geom rgba without a material is named from its colour
    assert by["rgba_33994d80"]["alphaMode"] == "BLEND"  # <default class="soft"> geom rgba reached the tail capsule
    plane, pole = (m for m in doc["materials"] if m["name"] == "m_chk")
    assert plane["doubleSided"] and "doubleSided" not in pole  # only planes are two-sided
    assert "baseColorTexture" in plane["pbrMetallicRoughness"] and len(doc["images"]) == 1  # one PNG, shared


def test_textured_plane_uv_and_png_and_cylinder_wrap(tmp_path):
    project, _ = built("zoo", tmp_path)
    raw = (project.assets / "model.glb").read_bytes()
    doc = glb_json(project.assets / "model.glb")
    n = int.from_bytes(raw[12:16], "little")
    off = 20 + n + 8
    img = doc["bufferViews"][doc["images"][0]["bufferView"]]
    assert raw[off + img["byteOffset"]:off + img["byteOffset"] + 8] == b"\x89PNG\r\n\x1a\n"
    node = next(i for i, x in enumerate(doc["nodes"]) if x["name"] == "world-0")
    prim = doc["meshes"][doc["nodes"][node]["mesh"]]["primitives"][0]
    acc = doc["accessors"][prim["attributes"]["TEXCOORD_0"]]
    view = doc["bufferViews"][acc["bufferView"]]
    uv = np.frombuffer(raw, "<f4", acc["count"] * 2, off + view["byteOffset"]).reshape(-1, 2)
    assert uv.min() == 0 and uv.max() == 4  # texrepeat 4 4, texuniform false: 4 tiles across the whole plane


def test_scenes_share_parts_and_split_what_differs(tmp_path):
    project, r = built("zoo", tmp_path)
    robot = json.loads(project.robot_json.read_text())
    assert robot["scenes"]["default"]["static"] == ["world-0", "world-1"]
    assert robot["scenes"]["yard"]["static"] == ["crate-0", "world-1", "yard#world-0"]  # pole shared; the floor differs, so it has its own id
    assert any("endless" in w.message for w in r.warnings)
    nodes = read_glb(project.assets / "model.glb")
    assert set(nodes) >= {"yard#world-0", "world-0", "crate-0"} and len(nodes) == 15
    ys = nodes["yard#world-0"]
    assert ys[:, 0].max() == 5000 and ys[:, 0].min() == -5000  # endless plane: a 10 m patch


def test_primitives_are_closed_outward_and_have_the_right_volume():
    one = (1.0, 1.0)
    cases = {"sphere": (tessellate.sphere(np.full(3, 0.5), one), 4 / 3 * math.pi * 0.5**3),
             "ellipsoid": (tessellate.sphere(np.array([0.5, 0.25, 0.1]), one), 4 / 3 * math.pi * 0.5 * 0.25 * 0.1),
             "cylinder": (tessellate.cylinder(0.3, 0.2, one), math.pi * 0.3**2 * 0.4),
             "capsule": (tessellate.capsule(0.1, 0.3, one), math.pi * 0.1**2 * 0.6 + 4 / 3 * math.pi * 0.1**3),
             "box": (tessellate.box(np.array([0.1, 0.2, 0.3]), one), 0.2 * 0.4 * 0.6)}
    for name, (t, vol) in cases.items():
        got = tessellate.signed_volume(t)
        assert got > 0 and abs(got - vol) / vol < 0.03, f"{name}: volume {got} vs {vol}"
        if t.N is not None:  # normals are unit and point away from the centroid for these convex shapes
            assert np.allclose(np.linalg.norm(t.N, axis=1), 1.0, atol=1e-9)
            assert np.all(np.einsum("ij,ij->i", t.N, t.V - t.V.mean(0)) > -1e-9)
