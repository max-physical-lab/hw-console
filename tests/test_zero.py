"""The zero a person set does not outlive a whole turn the motors lost (`hwc.serve.machine.zero`)."""

from pathlib import Path
from types import SimpleNamespace

from hwc.serve.machine.zero import Zero


def test_a_lost_turn_forgets_the_zero_every_time(tmp_path: Path) -> None:
    zero, link = Zero(tmp_path / "zero.json", 2), SimpleNamespace(jumps=0)

    def look() -> bool:
        zero.watch("on", True, True, link)
        return zero.known

    look()
    zero.set([10.0, 20.0])
    assert look() and zero.why is None
    link.jumps = 1
    assert not look() and zero.why == "a motor turn was lost"
    assert (
        not Zero(tmp_path / "zero.json", 2).at.any()
        and not (tmp_path / "zero.json").exists()
    )
    zero.set([10.0, 20.0])  # set again, and a second loss before anything else happens
    assert look() and zero.why is None
    link.jumps = 2
    assert not look()
    zero.set([10.0, 20.0])
    link = SimpleNamespace(jumps=0)  # a new link counts from 0: no loss by itself
    assert look()
    link = SimpleNamespace(
        jumps=2
    )  # ... and what a new one counted is one, whatever the old one stood at
    assert not look()
