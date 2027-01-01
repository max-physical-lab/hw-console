"""What a machine's live session gives the control layer, checked when it is built (`check`): a member left out is a guard that silently does
nothing, so it stops the start."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Protocol

from hwc.serve.control.lease import Lease
from hwc.serve.control.stops import StopAdmission
from hwc.serve.control.work import Work
from hwc.serve.policy import Policy


class Machine(Protocol):
    lease: Lease
    policy: Policy
    stops: StopAdmission

    @property
    def work(self) -> Work:
        """The Work of the thread that asks (hwc.serve.control.admission.stamp)."""
        ...

    def _out(self, msg: dict) -> None:
        """A message to the pages (`to`: one of them)."""

    def run_command(self, page: Any, msg: dict) -> object:
        """Run an admitted command on this thread (hwc.serve.control.reads)."""

    def hold(self, why: str) -> object:
        """The drives stay enabled where they stand; `why` is told."""

    def end_motion(self, why: str, keep: Callable[[int | None], bool]) -> None:
        """The motion under way stops and the machine holds, unless `keep(the page that started it)`."""

    def pin_hold(self, why: str) -> None:
        """The machine is not to be wound down by itself, and why."""

    def unpin_hold(self, why: str) -> None:
        """The pin `why` no longer holds the machine (any other stays)."""


MEMBERS = ("lease", "policy", "stops", "_out", "run_command", "hold", "end_motion", "pin_hold", "unpin_hold")  # (`work` is a property)


def check(live: object) -> None:
    """TypeError: what `live` lacks of `Machine`."""
    missing = [name for name in MEMBERS if getattr(live, name, None) is None]
    if not hasattr(type(live), "work") and "work" not in vars(live):
        missing.append("work")
    if missing:
        raise TypeError(f"{type(live).__name__} is not a Machine of hwc.serve.control: no {', '.join(missing)}")
    lease: Any = getattr(live, "lease")  # noqa: B009 (typed object: the members were just looked at)
    if lease.table is None or lease.holds is None:
        raise TypeError("the control layer needs a Lease with a command table and a hold: this one is Lease.without_table")
