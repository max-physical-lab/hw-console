"""The host's view of a machine's encoders: each drive's last read and its rate, from that drive's own timestamps."""

from __future__ import annotations

from dataclasses import dataclass
import math

import numpy as np

from hwc.motor.linkvocab import Status

AGE_MAX = 0.1  # s: a read is carried this far at its rate, no farther (Reading.at; the firmware's FW_READ_FRESH)


@dataclass(frozen=True)
class Reading:
    """The host's view of the encoders: per drive the last read (t, q) and
    the rate between its last two reads (NaN: it has not been read twice, so its speed is not known)."""

    t: np.ndarray
    q: np.ndarray
    qd: np.ndarray

    @classmethod
    def first(cls, t: np.ndarray, q: np.ndarray) -> Reading:
        """Each drive's first read."""
        return cls(t.copy(), q.copy(), np.full(len(q), np.nan))

    def at(self, t: float) -> np.ndarray:
        """Drive angles carried to time t: at most AGE_MAX s past the read (an older read is not carried further: a clock
        map that is off, or a drive that stopped answering, would otherwise send its last rate on for seconds), never back.
        A drive with no rate yet is not carried."""
        return self.q + np.where(np.isfinite(self.qd), self.qd, 0.0) * np.clip(t - self.t, 0.0, AGE_MAX)

    def update(self, st: Status) -> Reading:
        """With the reads in `st`; a drive not read yet (t NaN: a machine still
        booting) has no angle (NaN), its first read no rate."""
        qd = [
            ((q - q0) / (t - t0) if math.isfinite(t0) else math.nan) if math.isfinite(t) and not t <= t0 else qd0
            for t, q, t0, q0, qd0 in zip(
                st.t.tolist(), st.q.tolist(), self.t.tolist(), self.q.tolist(), self.qd.tolist(), strict=True
            )
        ]  # (per drive in floats: numpy's 6-wide ops cost ~4 µs)
        return Reading(st.t.copy(), st.q.copy(), np.array(qd))
