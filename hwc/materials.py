# pyright: reportAttributeAccessIssue=false
# (mujoco ships no .pyi; see hwc/mjmodel.py)
"""MJCF material -> glTF PBR, read from the compiled model (so <default> classes, builtin textures and files all resolve).

Mapping (documented, lossy):
  rgba                       -> baseColorFactor (MJCF colours are display-coded sRGB; glTF wants linear, so converted)
  1 - shininess              -> roughnessFactor (or the MJCF 3.3 `roughness` attribute when set)
  reflectance                -> metallicFactor  (or the MJCF `metallic` attribute when set)
  specular                   -> KHR_materials_specular, 2 x specular clamped to 1 (MJCF default 0.5 = neutral)
  2d <texture> on a geom     -> baseColorTexture + generated UVs; on a mesh geom its mean colour (mesh UVs are not imported)
A geom rgba different from MuJoCo's default (0.5 0.5 0.5 1) overrides the material rgba, as in MuJoCo's own renderer."""

from __future__ import annotations

from dataclasses import dataclass, field

import mujoco
import numpy as np

from hwc import glb

DEFAULT_RGBA = np.array([0.5, 0.5, 0.5, 1.0], dtype=np.float32)
ROLE_RGB = int(mujoco.mjtTextureRole.mjTEXROLE_RGB)
TEX_2D = int(mujoco.mjtTexture.mjTEXTURE_2D)


def _linear(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _hex(rgba: np.ndarray) -> str:
    return "".join(f"{round(float(c) * 255):02x}" for c in rgba)


@dataclass
class Spec:
    """What a geom looks like. `repeat`/`uniform` only matter when `texid` >= 0."""

    material: glb.Material
    texid: int
    repeat: tuple[float, float]
    uniform: bool


@dataclass
class Library:
    """Deduplicated materials and texture images over every scene of a build, in first-use order."""

    materials: list[glb.Material] = field(default_factory=list)
    images: list[bytes] = field(default_factory=list)
    _image_of: dict[tuple[int, int], int] = field(default_factory=dict)  # (id(model), texture id) -> image index

    def _image(self, m: mujoco.MjModel, texid: int) -> int:
        if (id(m), texid) not in self._image_of:
            w, h, ch = int(m.tex_width[texid]), int(m.tex_height[texid]), int(m.tex_nchannel[texid])
            adr = int(m.tex_adr[texid])
            data = glb.png(np.asarray(m.tex_data[adr:adr + w * h * ch], dtype=np.uint8).reshape(h, w, ch))
            if data not in self.images:
                self.images.append(data)
            self._image_of[(id(m), texid)] = self.images.index(data)
        return self._image_of[(id(m), texid)]

    @staticmethod
    def _mean_rgb(m: mujoco.MjModel, texid: int) -> np.ndarray:
        w, h, ch = int(m.tex_width[texid]), int(m.tex_height[texid]), int(m.tex_nchannel[texid])
        adr = int(m.tex_adr[texid])
        return np.asarray(m.tex_data[adr:adr + w * h * ch], dtype=np.float64).reshape(-1, ch)[:, :3].mean(0) / 255.0

    def index(self, mat: glb.Material) -> int:
        if mat not in self.materials:
            self.materials.append(mat)
        return self.materials.index(mat)

    def spec(self, m: mujoco.MjModel, geom: int, textured_ok: bool, double_sided: bool) -> Spec:
        """`textured_ok`: the geom type gets generated UVs (every primitive; not meshes)."""
        mid = int(m.geom_matid[geom])
        rgba = np.array(m.geom_rgba[geom], dtype=np.float64)
        name, rough, metal, spec = None, 0.5, 0.0, 1.0
        texid, repeat, uniform = -1, (1.0, 1.0), False
        if mid >= 0:
            if np.allclose(rgba, DEFAULT_RGBA):  # a geom rgba that differs from the default wins over the material's
                rgba = np.array(m.mat_rgba[mid], dtype=np.float64)
            name = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_MATERIAL, mid) or None
            rough = float(m.mat_roughness[mid]) if m.mat_roughness[mid] >= 0 else 1.0 - float(m.mat_shininess[mid])
            metal = float(m.mat_metallic[mid]) if m.mat_metallic[mid] >= 0 else float(m.mat_reflectance[mid])
            spec = min(1.0, 2.0 * float(m.mat_specular[mid]))
            t = int(m.mat_texid[mid, ROLE_RGB])
            if t >= 0 and int(m.tex_type[t]) == TEX_2D:
                texid, repeat, uniform = t, (float(m.mat_texrepeat[mid, 0]), float(m.mat_texrepeat[mid, 1])), bool(m.mat_texuniform[mid])
        rgb = _linear(rgba[:3])
        image = None
        if texid >= 0 and textured_ok:
            image = self._image(m, texid)
        elif texid >= 0:
            rgb = rgb * _linear(self._mean_rgb(m, texid))
            texid = -1
        r, g, b = (round(float(c), 6) for c in rgb)
        mat = glb.Material(name or f"rgba_{_hex(rgba)}", (r, g, b, round(float(rgba[3]), 6)),
                           round(float(np.clip(metal, 0, 1)), 6), round(float(np.clip(rough, 0.04, 1)), 6), round(spec, 6), image, double_sided)
        return Spec(mat, texid, repeat, uniform)
