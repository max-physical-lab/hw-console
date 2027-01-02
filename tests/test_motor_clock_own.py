"""A hub writes the link clock's segment whoever made the file (an emulator that started first)."""

from hwc.motor.clock import Clock, shared_clock


def test_a_hub_takes_over_a_clock_its_emulator_made_without_restarting_the_time(tmp_path):
    made = Clock(path=shared_clock())
    before = made.now()
    hub = Clock(path=made.path, own=True)
    assert hub.owner and not Clock(path=made.path).owner
    assert hub.now() >= before
