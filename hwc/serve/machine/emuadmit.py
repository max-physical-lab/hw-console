"""An emulated machine's admission while its time is paused: sim.pause is acted on at admission (the command thread may be waiting behind a
slow command). While paused only the rows a paused simulation takes go (VerbTable.taken), and one of them that drives (Stop, Release) ends the
pause first: it must reach the drives, and a paused emulator's firmware does not run. A real machine's time is the world's: none of this."""

from __future__ import annotations

from typing import Protocol

from hwc.serve.policy import Policy
from hwc.serve.verbs import EMU
from hwc.serve.verbtable import VerbTable


class Pausable(Protocol):
    scale: float  # 0: paused

    def pause(self, on: bool) -> None: ...


def admit(clock: Pausable, table: VerbTable, policy: Policy, msg: dict) -> bool | str:
    """After the common admission: True (queue it) or "acted" (a pause: done); ValueError: refused (why)."""
    key = policy.key(msg)
    if key in policy.pausing:
        if not isinstance(msg.get("on"), bool):
            raise ValueError("on is true or false")
        clock.pause(msg["on"])
        return "acted"
    if clock.scale > 0:
        return True
    if key not in table.taken(EMU):
        raise ValueError("the simulation is paused: Resume first")
    if (v := table.find(msg)) is not None and v.drives:
        clock.pause(False)  # (Stop and Release are never held back by a pause)
    return True
