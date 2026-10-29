"""Procedural ground and prop textures: numpy only, deterministic (each recipe seeds from its own name), written with hwc.glb.png.

RECIPES[name](rng) -> (N, N, 3) float RGB 0..255; `write(names, dst)` renders the ones a scene uses into `dst/<name>.png`.
"""

from __future__ import annotations

import pathlib
import zlib
from collections.abc import Callable

import numpy as np

from hwc.glb import png

N = 512
Rng = np.random.Generator


def blur(x: np.ndarray, sigma: float | tuple[float, float]) -> np.ndarray:
    """Wrap-around Gaussian blur by FFT; sigma in px (one value, or per axis (rows, cols))."""
    sy, sx = (sigma, sigma) if isinstance(sigma, int | float) else sigma
    fy, fx = np.fft.fftfreq(x.shape[0])[:, None], np.fft.fftfreq(x.shape[1])[None, :]
    return np.fft.ifft2(np.fft.fft2(x) * np.exp(-2 * np.pi**2 * ((sy * fy) ** 2 + (sx * fx) ** 2))).real  # pyright: ignore[reportAttributeAccessIssue]


def noise(rng: Rng, sigma: float | tuple[float, float]) -> np.ndarray:
    x = blur(rng.standard_normal((N, N)), sigma)
    return (x - x.mean()) / (x.std() + 1e-9)


def oak(rng: Rng) -> np.ndarray:
    """8 planks across, stretched grain, per-plank tone, dark seams."""
    planks, pw = np.zeros((N, N, 3)), N // 8
    grain, fine = noise(rng, (1.2, 22)), noise(rng, 1.0) * 0.25
    for i in range(8):
        base = np.array([176, 128, 82]) * rng.uniform(0.85, 1.12)
        sl = slice(i * pw, (i + 1) * pw)
        planks[sl] = base + grain[sl, :, None] * np.array([14, 11, 8]) + fine[sl, :, None] * 8
        planks[i * pw : i * pw + 2] *= 0.45
    return planks.transpose(1, 0, 2)


def grass(rng: Rng) -> np.ndarray:
    g = 0.6 * noise(rng, 2) + 0.4 * noise(rng, 8) + 0.25 * noise(rng, 0.8)
    return np.array([86, 138, 62]) + g[..., None] * np.array([20, 24, 14])


def rug(rng: Rng) -> np.ndarray:
    yy, xx = np.mgrid[:N, :N] / N - 0.5
    ring = np.sin(np.hypot(xx, yy) * 2 * np.pi * 9) > 0.35
    out = np.where(ring[..., None], np.array([226, 214, 190]), np.array([92, 142, 148])).astype(float)
    return out + noise(rng, 0.7)[..., None] * 9


def stone(rng: Rng) -> np.ndarray:
    s = 0.7 * noise(rng, 5) + 0.3 * noise(rng, 1.5)
    return np.array([150, 148, 142]) + s[..., None] * 16


def wood2(rng: Rng) -> np.ndarray:
    return np.array([196, 150, 98]) + blur(rng.standard_normal((N, N)), (1.0, 14))[..., None] * np.array([16, 13, 9])


def terracotta(rng: Rng) -> np.ndarray:
    return np.array([196, 98, 62]) + (0.5 * noise(rng, 2.5))[..., None] * 12


def studio(rng: Rng) -> np.ndarray:
    """Light matte floor with a faint 1 m tile grid (one texture = one tile, so a walk reads as a walk)."""
    out = np.array([206, 208, 212]) + noise(rng, 3)[..., None] * 3 + noise(rng, 0.8)[..., None] * 1.5
    out[:2] -= 26
    out[:, :2] -= 26
    return out


def pitch(rng: Rng) -> np.ndarray:
    """Mown grass in stripes with a white centre circle and line (one texture = one 2 m x 2 m field of the pitch)."""
    g = 0.5 * noise(rng, 2) + 0.3 * noise(rng, 6) + 0.2 * noise(rng, 0.8)
    yy, xx = np.mgrid[:N, :N] / N
    stripe = (np.floor(xx * 4) % 2)[..., None]
    out = (np.array([70, 132, 58]) + stripe * np.array([8, 14, 6])) + g[..., None] * np.array([12, 16, 9])
    r = np.hypot(xx - 0.5, yy - 0.5)
    line = (np.abs(r - 0.28) < 0.006) | (np.abs(xx - 0.5) < 0.004)
    return np.where(line[..., None], np.array([236, 238, 232]), out)


RECIPES: dict[str, Callable[[Rng], np.ndarray]] = {
    f.__name__: f for f in (oak, grass, rug, stone, wood2, terracotta, studio, pitch)
}


def write(names: set[str] | list[str], dst: pathlib.Path) -> None:
    for name in sorted(set(names)):
        if name not in RECIPES:
            raise KeyError(f"unknown texture {name!r}; hwc.world.textures.RECIPES has {sorted(RECIPES)}")
    dst.mkdir(parents=True, exist_ok=True)
    for name in sorted(set(names)):
        rgb = np.clip(RECIPES[name](np.random.default_rng(zlib.crc32(name.encode()))), 0, 255).astype(np.uint8)
        (dst / f"{name}.png").write_bytes(png(rgb))
