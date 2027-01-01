"""Who has the bench: the one hold record of a machine, a file in its hub's state directory.

The hub's lease (hwc.serve.control.lease) says which connection drives this moment and lapses after seconds of silence; a hold says whose the
bench is for a whole window, across the many connections of one operator and across a hub restart. It is a file, not the hub's memory, because
some bench work needs the hub stopped (flashing, a deploy): those tools read the same record (the machine's `check` command, `Holds.main`)
and refuse anyone but the holder. Nothing else records who is using the bench.

A hold lives while both hold: `now < expires` (the holder's process renews it; before stopping the hub it renews for longer) and
`now - used < idle_s` (`used`: the holder's last command, carried by the renewals). `expires` and `used` are on the monotonic clock (`clock()`:
one clock for every process of a boot, so a wall-clock step, an NTP correction or a sleep/wake cannot lapse a live hold or revive a dead one),
and the record names the boot (`boot_id()`): a record of another boot is no hold, its times mean nothing here. `since` is the wall time it began
(shown, never compared).

A person who takes the machine over (`take_over`) ends the hold on record for good: its id is kept in TAKEN_FILE beside the record and refused from then
on (`taken_over`), so its holder can tell a takeover from a hold that ran out, which it may take again. The record itself then says a person has the bench
(PERSON, never a live hold) until the next hold is taken.
"""

from __future__ import annotations

import json
import subprocess
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass
from functools import cache
from pathlib import Path

from hwc.serve.verbs import SCOPES

FILE = "hold.json"
TAKEN_FILE = "hold-taken.json"  # {hold id: {by, at}}, oldest first: the holds a person took the machine over from
TAKEN_KEEP = 100  # of the newest: a job lives for hours, and a person takes over a few times a day
TAKEN_OVER = "taken_over"  # the refusal's stable code
PERSON = ""  # the id of the record a takeover leaves: no connection can name it
TTL_S = 15.0  # s a renewal carries a hold: a holder that died lets go this soon
IDLE_S = 600.0  # s without the holder's command after which the hold ends (an analysis between two trials is often over 5 min)
LOCK_WAIT_S = 2.0
REFUSED = 3  # `check`: somebody else has the bench, or the caller holds it with a narrower scope than the tool needs
FULL = SCOPES[0]  # a hold's scope unless it says narrower (hwc.serve.verbs.SCOPES): every verb


def clock() -> float:
    """The clock a hold's times are on: monotonic, shared by every process of this boot (a hold of 15 s is 15 s, whatever the wall clock does)."""
    return time.monotonic()


@cache
def boot_id() -> str:
    """This boot's id (the kernel's, random per boot and unchanged by a wall-clock step); "" where the system does not give one."""
    try:
        return Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    except OSError:
        pass
    try:
        out = subprocess.run(
            ["sysctl", "-n", "kern.bootsessionuuid"], capture_output=True, text=True, timeout=5.0, check=False
        )
        return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


@dataclass(frozen=True)
class Hold:
    id: str  # what the holder presents: not a secret, a name nobody else would use by accident
    who: str
    why: str
    since: float
    expires: float
    used: float  # the holder's last command
    idle_s: float = IDLE_S
    scope: str = (
        FULL  # which verbs the holder's connections may send (verbs.admits): a record without one is a full hold
    )
    boot: str = ""  # the boot whose clock `expires` and `used` are on (boot_id()); a record of another boot, or of the wall-clock era, is no hold

    def live(self, now: float) -> bool:
        return now < self.expires and now - self.used < self.idle_s

    def public(self, now: float) -> dict:
        """What everybody may see (/api/deploy, a board): everything but the id."""
        row = {k: v for k, v in asdict(self).items() if k not in ("id", "used", "expires", "boot")}
        left = min(self.expires, self.used + self.idle_s) - now
        return row | {
            "until": round(time.time() + left, 1),
            "idle_for_s": round(now - self.used, 1),
        }  # (`until`: wall time, for people)


class Held(Exception):
    """Somebody else has the bench; str() says who, why and how to get it."""


@dataclass(frozen=True)
class HoldWords:
    """What the machine's operator types, as the refusals say it. `queue`: how to get a bench somebody else has; `wider`: how to get a full hold;
    `again(hold_id)`: what a job that lost the bench to a person does; `ran_out`: what a person does about a hold that ran out; `connects`: who
    connects with a hold named."""

    queue: str
    wider: str
    again: Callable[[str], str]
    ran_out: str
    connects: str


def _parsed(file: Path, parse, none):
    """`parse` of the file's JSON; `none`: there is no file. ValueError when it is not what `parse` reads, with the file and the way out."""
    try:
        return parse(json.loads(file.read_text()))
    except FileNotFoundError:
        return none
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as e:
        raise ValueError(
            f"{file} cannot be read ({type(e).__name__}: {e}): move it away once nobody is using the machine (a person's Take control starts it anew too)"
        ) from e
