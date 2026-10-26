"""A small deterministic GLB 2.0 writer: one node per mesh, identity node transforms, PBR materials, embedded PNG textures.

Same input, same bytes: JSON is sorted and compact, buffers are laid out in input order, nothing carries a timestamp
or a generator version."""

from __future__ import annotations

import json
import struct
import zlib
from dataclasses import dataclass

import numpy as np

FLOAT, UINT16, UINT32 = 5126, 5123, 5125
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963


@dataclass(frozen=True)
class Material:
    name: str
    color: tuple[float, float, float, float]  # glTF baseColorFactor: linear RGB, alpha
    metallic: float
    roughness: float
    specular: float  # KHR_materials_specular factor
    texture: int | None  # index into the images list
    double_sided: bool


@dataclass
class Mesh:
    id: str
    V: np.ndarray  # (n, 3) world coordinates, mm
    F: np.ndarray  # (m, 3)
    N: np.ndarray | None
    UV: np.ndarray | None
    material: int  # index into the materials list


def png(rgb: np.ndarray) -> bytes:
    """8-bit PNG of an (h, w, 3|4) uint8 array, Sub-filtered, fixed zlib level: deterministic."""
    h, w, ch = rgb.shape
    rows = rgb.reshape(h, w * ch).astype(np.int16)
    sub = rows.copy()
    sub[:, ch:] -= rows[:, :-ch]
    raw = np.concatenate([np.ones((h, 1), np.uint8), (sub & 255).astype(np.uint8)], axis=1).tobytes()

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6 if ch == 4 else 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


class _Buf:
    def __init__(self) -> None:
        self.data = bytearray()
        self.views: list[dict] = []
        self.accessors: list[dict] = []

    def view(self, raw: bytes, target: int | None = None) -> int:
        while len(self.data) % 4:
            self.data.append(0)
        v: dict = {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(raw)}
        if target:
            v["target"] = target
        self.data += raw
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, arr: np.ndarray, ctype: int, kind: str, target: int, bounds: bool = False) -> int:
        a: dict = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype, "count": len(arr), "type": kind}
        if bounds:
            a["min"], a["max"] = (arr.min(0).tolist(), arr.max(0).tolist())
        self.accessors.append(a)
        return len(self.accessors) - 1


def _material(m: Material) -> dict:
    pbr: dict = {"baseColorFactor": [round(float(c), 6) for c in m.color], "metallicFactor": round(m.metallic, 6), "roughnessFactor": round(m.roughness, 6)}
    if m.texture is not None:
        pbr["baseColorTexture"] = {"index": m.texture}
    out: dict = {"name": m.name, "pbrMetallicRoughness": pbr, "extensions": {"KHR_materials_specular": {"specularFactor": round(m.specular, 6)}}}
    if m.color[3] < 1:
        out["alphaMode"] = "BLEND"
    if m.double_sided:
        out["doubleSided"] = True
    return out


def write(meshes: list[Mesh], materials: list[Material], images: list[bytes]) -> bytes:
    buf = _Buf()
    doc: dict = {"asset": {"version": "2.0", "generator": "hwc build", "extras": {"units": "mm", "up": "z"}}, "scene": 0,
                 "extensionsUsed": ["KHR_materials_specular"], "materials": [_material(m) for m in materials], "nodes": [], "meshes": []}
    for img in images:
        doc.setdefault("images", []).append({"bufferView": buf.view(img), "mimeType": "image/png"})
        doc.setdefault("textures", []).append({"source": len(doc["images"]) - 1, "sampler": 0})
    if images:
        doc["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
    for i, m in enumerate(meshes):
        attrs = {"POSITION": buf.accessor(m.V.astype("<f4"), FLOAT, "VEC3", ARRAY_BUFFER, bounds=True)}
        if m.N is not None:
            attrs["NORMAL"] = buf.accessor(m.N.astype("<f4"), FLOAT, "VEC3", ARRAY_BUFFER)
        if m.UV is not None and materials[m.material].texture is not None:
            attrs["TEXCOORD_0"] = buf.accessor(m.UV.astype("<f4"), FLOAT, "VEC2", ARRAY_BUFFER)
        small = len(m.V) < 65536
        idx = buf.accessor(m.F.astype("<u2" if small else "<u4").ravel(), UINT16 if small else UINT32, "SCALAR", ELEMENT_ARRAY_BUFFER)
        doc["meshes"].append({"name": m.id, "primitives": [{"attributes": attrs, "indices": idx, "material": m.material, "mode": 4}]})
        doc["nodes"].append({"name": m.id, "mesh": i})
    doc["scenes"] = [{"nodes": list(range(len(meshes)))}]
    doc["buffers"] = [{"byteLength": len(buf.data)}]
    doc["bufferViews"], doc["accessors"] = buf.views, buf.accessors
    js = json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    bn = bytes(buf.data) + b"\0" * (-len(buf.data) % 4)
    return struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bn)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(bn), 0x004E4942) + bn
