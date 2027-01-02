"""Numbers a tap keeps per sample, in buffers: a Python object per sample is work for the collector and for every save that copies it."""

from __future__ import annotations

from array import array

import numpy as np


class Floats:
    """Numbers filled as they come, in an `array` ('d': 8 bytes each): a row is its bytes, appended whole. `arr(width)` is the run's copy,
    shaped (n, width) for a row column (width 0: flat)."""

    def __init__(self) -> None:
        self.a = array("d")

    def add(self, x) -> None:
        self.a.frombytes(np.asarray(x, float).tobytes())  # (one number, or a row: the caller's column width)

    def arr(self, width: int = 0) -> np.ndarray:
        out = np.array(self.a, float)
        return out.reshape(-1, width) if width else out

    def __len__(self) -> int:
        return len(self.a)
