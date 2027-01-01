"""hwc.client's wait for a power action (`Client.power`, hwc.client.powerwait). A machine that is enabled from a fault keeps saying that fault
until it answers, so the wait is over on `on`, on another fault, or when the hub's count of processed Enables has risen: a fault of the same text
is then a new one, said as a refusal, and a slow Enable is never taken for a refusal, however long it takes."""

from __future__ import annotations

from typing import cast

import pytest

from hwc.client.api import Client
from hwc.client.powerwait import stop_answered
from hwc.serve.refused import Refused

FAULT = "injected: a test fault"


def frame(state: str, fault: str | None, acked: int | None = 5) -> dict:
    link = None if acked is None else {"enables_acked": acked}
    return {"t": 1.0, "power_can": {"enable": None}, "host": {"power": {"state": state, "fault": fault}, "link": link}}


class Hub:
    """A client whose frames are `later` (in order) after the command: `until` is asked on the frame the Enable was sent on, then on each later
    one, as the client's wait does."""

    who = None
    power_wait: dict[str, float] = {}

    def __init__(self, later: list[dict], start: dict | None = None):
        self._frame, self.later, self.asked = start or frame("fault", FAULT), later, []

    def wait_for(self, pred, timeout=20.0):
        return pred(self._frame)

    def command(self, msg, until=None, timeout=5.0):
        assert until is not None
        self.asked.append(until())  # (the frame the Enable was sent on)
        for f in self.later:
            self._frame = f
            self.asked.append(until())
            if self.asked[-1]:
                return
        raise TimeoutError(f"{msg} did not take effect within {timeout:g} s")


def enable(later: list[dict], start: dict | None = None) -> Hub:
    hub = Hub(later, start)
    Client.power(cast(Client, hub), "enable")
    return hub


def test_an_enable_from_a_fault_is_over_when_the_machine_is_on_not_on_the_fault_it_left():
    hub = enable([frame("fault", FAULT), frame("fault", FAULT), frame("on", None, acked=6)])
    assert hub.asked == [False, False, False, True]


def test_an_enable_from_a_fault_that_faults_by_another_cause_is_refused_at_once_with_it():
    with pytest.raises(Refused, match="drive 3 stalled"):
        enable([frame("fault", "drive 3 stalled", acked=6)])


def test_an_enable_that_faults_again_with_the_same_text_is_refused_once_the_count_says_it_was_processed_not_timed_out():
    hub = Hub([frame("fault", FAULT), frame("fault", FAULT), frame("fault", FAULT, acked=6)])
    with pytest.raises(Refused, match=FAULT):
        Client.power(cast(Client, hub), "enable")
    assert hub.asked == [False, False, False, True]


@pytest.mark.parametrize(("left", "then"), [(FAULT, None), (None, FAULT)], ids=["the text goes first", "the text comes late"])
def test_a_fault_whose_text_is_not_there_is_not_another_fault(left: str | None, then: str | None):
    """A hub may tell a fault's text apart from the state, so on some frames the machine is in a fault without one."""
    hub = enable([frame("fault", then), frame("on", None, acked=6)], start=frame("fault", left))
    assert hub.asked == [False, False, True]


def test_a_slow_enable_is_never_taken_for_a_refusal_however_many_frames_say_the_old_fault():
    """Not a time bound: 10 000 frames of the same fault and the same count, then the machine is on."""
    hub = enable([frame("fault", FAULT)] * 10_000 + [frame("on", None, acked=6)])
    assert not any(hub.asked[:-1]) and hub.asked[-1]


def test_a_hub_that_does_not_count_answers_on_on_or_on_another_fault_only():
    old = frame("fault", FAULT, acked=None)
    assert enable([old, frame("on", None, acked=None)], start=old).asked == [False, False, True]
    with pytest.raises(Refused, match="drive 3 stalled"):
        enable([old, frame("fault", "drive 3 stalled", acked=None)], start=old)


def test_enable_waits_for_a_machine_still_settling():
    """Right after a Stop the frames refuse Enable as `moving`: the command waits for the rest, then goes."""
    moving, rest = (
        {"power_can": {"enable": "moving"}},
        {"power_can": {"enable": None}, "host": {"power": {"state": "on"}}},
    )

    class Settling:
        who = None
        power_wait: dict[str, float] = {}

        def __init__(self):
            self._frame, self.sent = moving, []

        def command(self, msg, until=None, timeout=5.0):
            assert self._frame is rest  # (nothing was sent while it moved)
            self.sent.append(msg)

        def wait_for(self, pred, timeout=20.0):
            assert not pred(self._frame)
            self._frame = rest
            return pred(rest)

    hub = Settling()
    Client.power(cast(Client, hub), "enable")
    assert hub.sent == [{"type": "power", "action": "enable"}]


def test_a_stop_is_answered_by_stopped_or_by_nothing_left_to_stop():
    """A Stop the hub took on a machine with nothing driven (released, or the motor supply off) is over at once: the state never becomes
    `stopped` there. A driven or faulted machine still waits for `stopped`."""
    assert stop_answered(frame("stopped", None))
    assert stop_answered(frame("off", None))
    assert stop_answered({**frame("fault", "motor power off (the host)"), "motor_supply": "off"})
    assert not stop_answered({**frame("on", None), "motor_supply": "on"})
    assert not stop_answered({**frame("fault", FAULT), "motor_supply": "on"})
