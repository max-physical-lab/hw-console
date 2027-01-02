"""The motor link's codec (hwc/motor/wire.py) on two toy machines of different size: every message comes back as it went, through a byte
stream cut anywhere, and a frame of one machine is not read as the other's."""

from pathlib import Path

import numpy as np
import pytest

from hwc.motor import fwcfg
from hwc.motor import linkvocab as v
from hwc.motor import wire
from hwc.motor.currents import CURRENT_DEFAULT
from hwc.motor.fwcfg import CORE, machine
from hwc.serve.refused import Refused

FIXTURES = Path(__file__).parent / "fixtures" / "motor"
MACHINES = [machine(FIXTURES / name / "machine.h") for name in ("pair", "six")]


def messages(n: int) -> list:
    return [
        v.PowerCmd(1, "enable"),
        v.PowerCmd(2, "reboot", n - 1),
        v.ConfigCmd(3, tuple(range(1, n + 1)), (1,) * n, (0,) * n, (CURRENT_DEFAULT,) * n),
        v.OriginCmd(4, (v.NO_TURN,) * (n - 1) + (2,)),
        v.MotionCmd(5, 7),
        v.FanCmd(6, 500),
        v.LightCmd(7, 100),
        v.MpwrCmd(8, v.MPWR_ON),
        v.AuxCmd(9, "PING,1"),
        v.AuxLine(10, "PONG,1"),
        v.Reply(11, True, "done"),
        v.FanState(3, 140, 140, False, 12),
        v.LightState(200, 13),
        v.MpwrState(True, 10, 0, 14),
    ]


def test_the_fixtures_differ_in_size():
    assert [(m.n, m.buses, m.fan) for m in MACHINES] == [(2, 1, False), (6, 2, True)]


@pytest.mark.parametrize("m", MACHINES, ids=lambda m: m.name)
def test_every_command_and_answer_comes_back(m):
    sent = messages(m.n)
    stream = b"".join(wire.encode(x, m) for x in sent)
    decoder = wire.Decoder(m)
    got = [x for i in range(0, len(stream), 5) for x in decoder.feed(stream[i : i + 5])]
    assert got == sent and decoder.bad == 0


@pytest.mark.parametrize("m", MACHINES, ids=lambda m: m.name)
def test_the_arrays_are_the_machines_size(m):
    q = np.linspace(-1.0, 1.0, m.n).astype(np.float32).astype(float)
    (target,) = wire.Decoder(m).feed(wire.encode(v.Target(1.5, q), m))
    assert target.tag == 1.5 and np.array_equal(target.q, q)
    status = v.Status(np.full(m.n, 2.0), q, "on", ("on",) * m.n)
    (msg,) = wire.Decoder(m).feed(wire.encode(v.StatusMsg(1, status, 5, 6, 7, 8, 1), m))
    assert (msg.fw, msg.cfg, msg.tgt, msg.ack, msg.qok) == (5, 6, 7, 8, 1)
    assert msg.bad_legs == list(range(1, m.n))
    assert np.array_equal(msg.status.q[:1], q[:1]) and msg.status.drives == ("on",) * m.n


def test_a_frame_of_one_size_is_refused_by_the_other():
    pair, six = MACHINES
    decoder = wire.Decoder(six)
    assert decoder.feed(wire.encode(v.OriginCmd(1, (0, 0)), pair)) == [] and decoder.bad == 1


def test_the_firmware_says_the_words_the_host_knows_its_refusals_by():
    """A reply carries no code: the host knows a refusal by its words, so they and the core's are one."""
    power = (CORE / "fw_power.c").read_text()
    assert f'"%s: {v.MOVING}", action' in power
    said = v.board_refusal(f"release: {v.MOVING}")
    assert isinstance(said, Refused) and said.code == "moving"
    # a release with the drives already off is done: hosts know it by "not while off"
    assert '"%s: not while %s", ACTION[action], STATE[s]' in power and "off" in v.STATES


def test_a_machine_may_set_what_the_core_gives_as_a_default_and_nothing_else(tmp_path: Path) -> None:
    header, twice = tmp_path / "machine.h", tmp_path / "twice.h"
    header.write_text("#define FW_ADOPT_ORIGIN 1\n")
    twice.write_text("#define FW_CAN_RATE 1e6\n")
    assert fwcfg._merged(header)["ADOPT_ORIGIN"] == "1"
    with pytest.raises(KeyError, match="CAN_RATE"):
        fwcfg._merged(twice)
