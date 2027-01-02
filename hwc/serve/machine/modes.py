"""What drives a machine: the modes its host asks for a pose each tick (`pose(t, host)`). Hold, Follow (a scripted trajectory) and
Stream (a re-targeted setpoint through a filter). A pose is the machine's own vector: its length and units are not known here."""

from __future__ import annotations

from collections.abc import Callable
import math
from typing import Any, Protocol, runtime_checkable

import numpy as np
from numpy.typing import ArrayLike


POSE_TTL_S = 0.05  # s a stream's target is good for: with no newer one by then the daemon brakes


class Hold:
    """Hold one pose. `label`: the session mode this hold stands for: "idle", or the run it was left by (a finished move is still
    `move` to the page until a Stop)."""

    frame = None  # (takes no camera frames)

    def __init__(self, pose: ArrayLike, label: str = "idle"):
        self.target, self.label = np.array(pose, float), label

    def pose(self, t: float, host: object) -> np.ndarray:
        return self.target


def at_rest(session: Any) -> bool:
    """The host drives nothing: it holds. Said by what the host does, not by the mode's name: a finished move's hold keeps the label
    `move`, and holding is how every piece of work ends. A brake to rest is a Hold too (brake.py)."""
    return isinstance(session.host.mode, Hold)


@runtime_checkable
class Ends(Protocol):
    """A mode that keeps why it ended, for what is told of its end: `cut`, what ended it before its time was up; `dropped`, why the
    daemon did not carry it out."""

    cut: str | None
    dropped: str | None


def cut(host: Any, why: str | None) -> None:
    """`why` (None: its own end) ends what `host` drives, which the caller is about to replace or hold: kept on a mode that keeps it,
    the first alone."""
    mode = host.mode
    if isinstance(mode, Ends) and mode.cut is None:
        mode.cut = why


class Follow:
    """A trajectory f(t − t0) -> pose, t0 = its first tick; holds f(duration) after."""

    frame = None  # (takes no camera frames)
    label = "idle"  # (no session mode: a tool's trajectory)

    def __init__(self, f: Callable[[float], ArrayLike], duration: float = math.inf):
        self.f, self.duration, self.t0 = f, duration, None

    def pose(self, t: float, host: object) -> np.ndarray:
        self.t0 = t if self.t0 is None else self.t0
        return np.asarray(self.f(min(t - self.t0, self.duration)), float)


class Filter(Protocol):
    """The machine's setpoint filter, as a `Stream` drives it."""

    x: Any  # where it is
    goal: Any  # what it follows
    omega: float  # its bandwidth, rad/s

    def reset(self, pose: Any) -> None: ...
    def set(self, pose: Any) -> None: ...
    def at(self, t: float) -> np.ndarray: ...
    def moving(self) -> bool: ...
    def take_refusal(self) -> str | None: ...


class Stream[F: Filter = Filter]:
    """The shaped setpoint follows the latest target at its filter's room, from where the filter starts, at host time `t0`."""

    frame = None  # (takes no camera frames)
    label = "stream"

    def __init__(self, filt: F, t0: float):
        self.t0 = t0
        self.filter: F = filt
        self.filter.reset(np.array(filt.x, float))

    def set(self, pose: ArrayLike) -> None:
        """The latest target: the filter takes it at its budget (stopped short where its limits leave no room: take_refusal)."""
        self.filter.set(pose)

    def pose(self, t: float, host: object) -> np.ndarray:
        return self.filter.at(t)

    def over(self, t: float) -> bool:
        return False  # a stream ends by a Stop, a target change or the machine leaving `on`, never by time

    def state(self, t: float) -> dict[str, Any]:
        """The frame's `stream`: the target it follows, whether it is still on its way, and its filter's bandwidth."""
        return {"target": self.filter.goal.tolist(), "moving": self.filter.moving(), "omega": self.filter.omega}

    def take_refusal(self) -> str | None:
        """Why the stream last stopped short of a limit (once), else None."""
        return self.filter.take_refusal()


@runtime_checkable
class Paced(Protocol):
    """A mode whose targets have to keep coming: `too_slow`, why no more are sent; `delivery`, told of each one."""

    too_slow: str | None

    def delivery(self, sent: bool, now: float) -> None: ...
    def pose(self, t: float, host: Any) -> np.ndarray: ...
