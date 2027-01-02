"""The journal of a machine's Move jobs (hwc.serve.machine.jobs), the emulated machine's time and the writes a shutdown waits for."""

from __future__ import annotations

import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from hwc.serve.machine.emuadmit import admit
from hwc.serve.machine.emurate import RateGovernor
from hwc.serve.machine.jobs import JobRefused, Journal
from hwc.serve.machine.lastwrites import LastWrites
from tests.toy_verbs import table


def journal(path: Path) -> Journal:
    return Journal(path, git="abc", tol=lambda go: 0.5, lost="where it stopped is not known")


def go():
    return SimpleNamespace(job=None, park=False, cut=None, dropped=None)


def test_a_job_is_looked_up_across_a_restart_with_how_it_ended(tmp_path: Path):
    j, a, b = journal(tmp_path / "jobs.jsonl"), go(), go()
    j.intent(a, {"page": 1}, [1.0, 2.0], "d", False)
    j.placed(a, object())
    j.ended(a, {"outcome": "reached", "t": 1.0}, stopped=False, pose=[1.0, 2.0])
    j.intent(b, {"page": 1}, [1.0, 2.0], "d", False)
    j.placed(b, object())
    assert j.close("the hub shut down") is None
    later = journal(tmp_path / "jobs.jsonl")
    first, second = later.record(a.job), later.record(b.job)
    assert (first["status"], first["outcome"], first["evidence"][-1]["tol"], first["evidence"][0]["git"]) == ("ended", "reached", 0.5, "abc")
    assert (second["outcome"], second["evidence"][-1]["why"]) == ("stale", "the hub shut down: where it stopped is not known")


def test_a_go_whose_intent_cannot_be_saved_is_refused(tmp_path: Path):
    (tmp_path / "file").write_text("")
    with pytest.raises(JobRefused, match="journal_unsaved"):
        journal(tmp_path / "file" / "jobs.jsonl").intent(go(), {}, [0.0], "d", False)


def test_a_power_row_leaves_out_a_part_it_was_not_for(tmp_path: Path):
    j = journal(tmp_path / "jobs.jsonl")
    j.power("enable", {}, "ok", leg=None)
    j.power("clear", {}, "ok", leg=0)
    assert ["leg" in r for r in j.recent(5)["power"]] == [True, False]


def test_an_unused_emulated_machine_slows_and_a_claim_gives_the_rate_back():
    class Time:
        k = scale = 1.0

        def govern(self, scale):
            self.scale = scale

        def held(self):
            return False

        def capacity(self):
            return None

    clock, live = Time(), SimpleNamespace(lease=SimpleNamespace(holder=None), started_by=None)
    g = RateGovernor(live, clock=lambda: clock, resting=lambda: True, idle_s=0.0)
    g.look(0.0)
    assert clock.scale == g.k and live.idle_slowed
    live.lease.holder = 1
    g.look(1.0)
    assert clock.scale == 1.0 and not live.idle_slowed


def test_a_paused_emulator_takes_a_stop_only_after_its_time_runs_again():
    rows = table(2)

    class Paused:
        scale = 0.0

        def pause(self, on: bool) -> None:
            self.scale = 0.0 if on else 1.0

    time = Paused()
    assert admit(time, rows, rows.policy_for("emu"), {"type": "power", "action": "stop"}) is True and time.scale == 1.0


def test_the_last_writes_are_waited_for_and_none_starts_after():
    writes, wrote, let = LastWrites("w"), [], threading.Event()
    writes.run(lambda: (let.wait(2), wrote.append("a")))
    threading.Timer(0.05, let.set).start()
    writes.close(2.0)
    writes.run(lambda: wrote.append("b"))
    assert wrote == ["a", "b"]
