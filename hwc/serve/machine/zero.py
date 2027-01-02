"""The zero a person set on axes that find only a part of a turn by themselves: after a cold start their angle 0 is wherever they stood, so no
move to an angle may trust it. The zero holds while the drives keep their power (a host or a controller that restarts finds the same
angles) and is forgotten once the supply was off, an axis lost its angle under a live link, or the link counted a whole turn the motors lost (in
any state, tripped or not: the angles read no longer stand where the zero was set). The record is a file, so a host restart finds it; it
counts only after the supply was seen on."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import ArrayLike

from hwc.ops import durable


class Zero:
    def __init__(self, path: str | Path, n: int):
        self._path, self._n = Path(path), n
        self._live = False  # the record is of the angles read now
        self._link, self._jumps = (
            None,
            0,
        )  # the link last looked at and the turns it had counted
        self.why: str | None = None  # why a zero that was set is gone
        try:
            kept = np.array(json.loads(self._path.read_text())["zero"], float)
        except (OSError, ValueError, TypeError, KeyError):
            kept = None
        self._kept = (
            kept
            if kept is not None and kept.shape == (n,) and np.all(np.isfinite(kept))
            else None
        )

    @property
    def known(self) -> bool:
        return self._live

    @property
    def at(self) -> np.ndarray:
        """The angles that are zero (pose units); all 0 where none is set: the power-up pose."""
        return (
            self._kept.copy()
            if self._live and self._kept is not None
            else np.zeros(self._n)
        )

    def set(self, pose: ArrayLike) -> None:
        self._kept, self._live, self.why = np.array(pose, float), True, None
        durable.replace_file(
            self._path, json.dumps({"zero": self._kept.tolist()}).encode()
        )

    def forget(self) -> None:
        if self._kept is not None:
            self._kept = None
            self._path.unlink(missing_ok=True)
        self._live = False

    def watch(
        self, supply: str | None, linked: bool, read: bool, link: Any = None
    ) -> None:
        """One look: `supply` as the board says it ("on" | "off" | None: not heard), whether the link is up and every axis is read, and
        the link itself, whose `jumps` counts the whole turns lost since it was made."""
        if link is not None:
            if link is not self._link:
                self._link, self._jumps = link, 0
            if link.jumps != self._jumps:
                self._jumps = link.jumps
                if self._kept is not None:
                    self.why = "a motor turn was lost"
                    self.forget()
        if supply == "off":
            self.forget()
        elif not linked:
            self._live = False  # (what comes back is looked at again)
        elif not read:
            if self._live:
                self.forget()  # an angle lost under a live link: its drive may have restarted
        elif supply == "on" and self._kept is not None:
            self._live = True
