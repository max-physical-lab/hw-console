"""Brownian noise about home: 1/f² noise low-passed at `fc` Hz, a seeded path that is the same for the same seed, faded in and out over `ramp` s,
each axis's peak `amp`. The noise is sampled every NOISE_DT and the path between the samples is a cubic spline (C²: its acceleration is the samples' own)."""

from __future__ import annotations

import numpy as np
from scipy.interpolate import CubicSpline

from ..schema import Param
from ..script import Script
from ..shape import check_ramp, fade, peaks
from . import Axis, generator, said, units

NAME, VERSION = "brown", 1
DOC = "Brownian noise low-passed at fc Hz, seeded, faded in and out"
NOISE_DT = 0.01  # s: the noise's own sampling (interpolated between)


def sequence(
    shape: tuple[int, ...], T: int, beta: float, rng: np.random.Generator
) -> np.ndarray:
    """(*shape, T) 1/f^β noise, each sequence zero-mean and unit variance."""
    f = np.fft.rfftfreq(T)
    f[0] = f[1]
    z = (
        rng.standard_normal((*shape, len(f)))
        + 1j * rng.standard_normal((*shape, len(f)))
    ) * f ** (-beta / 2.0)
    x = np.fft.irfft(z, n=T, axis=-1)
    x -= x.mean(-1, keepdims=True)
    return x / np.maximum(x.std(-1, keepdims=True), 1e-12)


def _sampled(x: np.ndarray, secs: float):
    """The path through a noise script's samples (NOISE_DT apart), smooth (a cubic spline: C², its acceleration the samples' own). Not a straight
    line between them: its velocity steps at every sample, which a speed rule's second difference at the tick reads as a step over its own spacing,
    far above the path's acceleration, and which the drives are sent as a kink every sample."""
    spline = CubicSpline(np.linspace(0.0, secs, len(x)), x, axis=0)
    return lambda u: np.asarray(spline(min(max(float(u), 0.0), secs)), float)


def brown(
    amp, fc: float, secs: float, seed: int = 0, ramp: float = 2.0, *, n_axes: int
) -> Script:
    from scipy import (
        signal,
    )  # lazy: scipy.signal (+ scipy.stats, ~64 MB) stays off the hub's startup; only a brown-noise routine needs it

    check_ramp(secs, ramp)
    if not 0 < fc < 0.5 / NOISE_DT:
        raise ValueError(f"brown fc {fc!r}: want 0 < fc < {0.5 / NOISE_DT:g} Hz")
    n = int(round(secs / NOISE_DT)) + 1
    x = signal.sosfiltfilt(
        signal.butter(2, fc, fs=1 / NOISE_DT, output="sos"),
        sequence((n_axes,), n, 2.0, np.random.default_rng(seed)).T,
        axis=0,
    )
    x = (x - x.mean(0)) * np.array([fade(i * NOISE_DT, secs, ramp) for i in range(n)])[
        :, None
    ]
    m = np.abs(
        CubicSpline(np.linspace(0.0, secs, n), x, axis=0)(np.linspace(0.0, secs, 8 * n))
    ).max(0)  # (the path's peak, between samples too)
    x = x / np.where(m > 0, m, 1.0) * peaks(amp, n_axes)
    return Script(f"brown ≤{fc:g} Hz, {secs:g} s, seed {seed}", _sampled(x, secs), secs)


def f_max(p: dict) -> float:
    return p["fc"]


def make(axes: tuple[Axis, ...]):
    params = (
        Param(
            "amp",
            "vec",
            [a.amp for a in axes],
            units(axes),
            0.0,
            max(a.amp_max for a in axes),
            f"each axis's peak ({said(axes)}); one number is every axis",
        ),
        Param("fc", "num", 0.5, "Hz", 0.01, 49.0, "the noise's low-pass corner"),
        Param("secs", "num", 30.0, "s", 1.0, 600.0, "length"),
        Param("seed", "int", 0, "", 0, 2**31 - 1, "the same seed is the same path"),
        Param(
            "ramp",
            "num",
            2.0,
            "s",
            0.1,
            300.0,
            "fade in and out (at most half the length)",
        ),
    )

    def build(p: dict) -> Script:
        return brown(
            p["amp"], p["fc"], p["secs"], p["seed"], p["ramp"], n_axes=len(axes)
        )

    return generator(NAME, VERSION, DOC, params, build, f_max)
