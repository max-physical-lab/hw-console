"""The emulated controller on a pty: the real link's code tested end to end without hardware.

    python -m hwc.motor.emu.emulator --machine <dir> --mjcf <model.xml> [--include <dir>]... [--seed 0] [--timescale 1]
        EMU_DEVICE=/dev/ttys012      (printed once the machine is built: connect a host to it)
        EMU_CALIB={"turns": [...]}   (the CONFIG's homing turns of where its axes landed: the host's calibration for it)

`<dir>` holds the machine's machine.h, board.h and sim.toml (what only a simulation needs: vdc, the supply in V; up, the
drives' power-up times as three [low, high] pairs, optional; friction_nm and damping_nms by drive, what the MJCF lacks).

The process speaks the controller's USB protocol (hwc/motor/wire.py) on a pty and runs, behind it, the C firmware itself
(core + USB codec, board.py) over SERVO42D models on the CAN buses and a plant (plants.py; without --mjcf: a unit inertia on
each shaft, for the link's own tests): host <-> pty <-> firmware <-> drives <-> plant. It runs on the wall clock
(x `timescale`: hwc/motor/clock.py Clock, the same scale the host uses): the world advances to the clock's time between reads
and the firmware's bytes go out as it writes them. It boots cold: `off` when the host's CONFIG comes. Lines on stdin give the
drives' faults and reboots; stdin's EOF stops it (the host holds the write end, so its end means the host is gone).

Not modelled: the USB bus (no latency, jitter or loss beyond the pty's), bus-off and error frames, the camera, fan temperature,
IMU noise, and gear or belt backlash."""

from __future__ import annotations

import argparse
import fcntl
import json
import math
import os
import queue
from collections import deque
import select
import signal
import struct
import sys
import termios
import threading
import time
import tomllib
import tty
from dataclasses import replace


from pathlib import Path

import numpy as np

from hwc.serve import qos
from hwc.motor import wire
from hwc.motor.clock import HOLD_MAX, Clock
from hwc.motor.linkvocab import LinkClosed
from hwc.motor.rate import HOST_HZ
from hwc.motor.wireframe import cobs_decode, crc16, from_us
from hwc.ops import jsonlog

from . import board as B
from . import lib
from .clocks import machine_clocks
from .plants import CrudePlant, MjcfPlant
from .ptyio import FdTransport
from .record import KEEP, record
from .timing import PassTiming

# wall s the serving loop waits at least once the world has caught the clock: waiting only until the next plant step was due
# woke it every 0.1 ms (8000 passes a second). Under hwc.motor.clock.AHEAD, so the link is not held while it waits; a packet ends the wait at once.
PACE = 0.001
CHUNK = (
    1 / HOST_HZ
)  # plant s the world advances between two looks at the pty: one host tick. The hub's link time follows the world while the world lags (hwc/motor/clock.py
# AHEAD), so a coarser step moved it several host periods at once, and the tick loop restarts its schedule from now at a whole period late
# (hwc/serve/machine/runner.py `_loop`: the ticks in between are not run). Measured 12-07, one oscar under 6 busy loops, 20 s of an enabled machine at scale 1:
# 4 ms: 453 and 460 host ticks per link s of 800 (overruns 3432, 2910); one period: 710 and 726 (1080, 897); the world's pace within 5 %.


USB_ONE_WAY = 0.0005  # s: a host frame's way to the board (the real link's round trip, p50 1.06 ms on the REAL hub 11-30: half of it)
CAPACITY_S = 0.5  # wall s the capacity published to the hub is measured over (host/served/emurate.py looks as often)
UP_HELD = 2048  # bytes: the board's USB TX ring (firmware/g474/src/usb_cdc.c ring), held while a host reads
# bytes the pty's input queue (the host's side) is filled to at most, the rest held in `pending` (USB's NAK: a real G474's bytes wait in
# its ring until the PC reads, none is lost on the way). macOS's pty takes 1022 before it refuses a write, but bytes are lost near that
# (11-30, a session at scale 1, 40 power commands with the ring's per-frame refusals in: ungated 2 lost their REPLY, 3 bad frames, 2 links
# lost; gated at 512, none)
PTY_HELD = 512


def relabelled(out: bytes, turns: dict[int, int], mdef) -> bytes:
    """`out`, the G474's bytes on their way to the pty, with its first STATUS's read of each leg in `turns` moved that many whole motor turns
    (TURN), and `turns` emptied; with no STATUS in `out`, both as they were. A relabel of the G474's read with no step in the drive's count
    (#929's mislabel), which the firmware's own restart check (fw_turn.c fw_restart_seen) never sees: the host's relabel detector
    (rtcore/core/src/safety/turnjump.rs) is its only judge, on either runner (#1516). A frame that does not parse (a
    partial one at the end) is passed on as it came."""
    if not turns:
        return out
    frames = out.split(b"\0")
    for i, raw in enumerate(frames):
        try:
            msg = wire.decode(raw, mdef) if raw else None
        except wire.WireError:
            continue
        if isinstance(msg, wire.StatusMsg):
            q = msg.status.q.copy()
            for leg, k in turns.items():
                q[leg] += k * 2 * math.pi / mdef.ratio[leg]
            # (its 0x00 left off: the join puts it back)
            frames[i] = wire.encode(replace(msg, status=replace(msg.status, q=q)), mdef)[:-1]
            turns.clear()
            return b"\0".join(frames)
    return out


def target_tag(raw: bytes, n: int) -> float | None:
    """The host tag of `raw` (a frame's COBS body) if it is a good TARGET for `n` drives: type, i64 us tag, n x f32, crc16."""
    try:
        body = cobs_decode(raw)
    except wire.WireError:
        return None
    if len(body) != 11 + 4 * n or body[0] != wire.T_TARGET or crc16(body[:-2]) != int.from_bytes(body[-2:], "little"):
        return None
    return from_us(int.from_bytes(body[1:9], "little", signed=True))


class Emulator:
    def __init__(self, board: B.Board, clock: Clock, wires: tuple = (), room=lambda: UP_HELD):
        self.board, self.clock = board, clock
        self.room = (
            room  # bytes the host's side takes now without a loss (pty_room: what the pty's queue has left of PTY_HELD)
        )
        self.wires = list(
            wires
        )  # each: next_event() (the world stops there), pump() after: what a machine adds to its world
        self.base, self.c0 = (
            board.world.p.t,
            clock.linear(),
        )  # plant s and link s at serving's start (the mapping both ways: _plant_now, stamp)
        self.mute = self.deaf = False
        # `fault <leg> relabel <k>`: the whole turns the next STATUS queued for the pty adds to each leg's read (relabelled)
        self.relabel: dict[int, int] = {}
        self.cmds: queue.SimpleQueue = queue.SimpleQueue()
        self.stats = {
            "down": 0,
            "up": 0,
            "dropped_up": 0,
            "behind_max": 0.0,
        }  # behind_max: plant s the clock ran ahead
        self._rx_lock, self._rx_buf, self._rx_last = (
            threading.Lock(),
            bytearray(),
            -math.inf,
        )  # the receive (`_drain`)
        self._rx_sent = 0  # _rx_buf's head bytes the board already has (an unended frame's, a console word: #1509)
        self.pending = (
            bytearray()
        )  # the G474's bytes the pty has not taken yet (a USB IN endpoint holds them until the PC reads)
        self.window = [
            board.world.p.t,
            time.perf_counter(),
            0.0,
        ]  # since the last pace(): plant s at its start, wall at its start, wall s waited
        self.timing = PassTiming()  # the pass gaps and the lag, cumulative (reported in every EMU_WORLD line: pace())
        self.idled, self.mark = (
            0.0,
            (board.world.p.t, time.perf_counter(), 0.0),
        )  # wall s waited on purpose, all told; (plant s, wall, idled) at the last capacity

    def _ring(self) -> None:
        """The board's USB TX ring as the firmware's writes see it (usb_cdc.c hal_usb_write), from what it holds now (`pending`): a STATUS
        (droppable) is taken only into the next transfer and not while another waits behind a busy endpoint, so STATUS never queues
        behind STATUS (sim_app.c usb_write; until 12-04 it was refused while anything was held); anything else is taken while it fits, and a
        REPLY that does not is the firmware's loss, counted (up_lost). Batches cut whole past the ring (until 11-30) took the REPLYs
        written among the STATUS, and the STATUS that queued made a slow host read stale ones. No host yet (the stand-in): nothing held."""
        if self.board.ghost is None:
            self.board.app.set_busy(bool(self.pending))
            self.board.app.set_room(UP_HELD - len(self.pending))

    def pace(self) -> dict:
        """How fast it ran since the last call (the world report's, once a frame): rt, plant s per wall s; rtMax, plant s per wall s of the
        serving loop's own work (its waits for the clock left out: what it would run at flat out, the timescale's ceiling here)."""
        t, wall = self.board.world.p.t, time.perf_counter()
        sim, dt, waited = t - self.window[0], wall - self.window[1], self.window[2]
        self.window = [t, wall, 0.0]
        return {
            "rt": sim / dt if dt > 0 else 0.0,
            "rtMax": sim / (dt - waited) if dt - waited > 0 else None,
            "timing": self.timing.report(),
        }

    def command(self, line: str) -> None:
        """`fault <leg> <kind> [off]`, `fault <leg> turn|one_phase <k>`, `fault <leg> relabel <k>`, `ec <bus> <tec> <rec>` or `reboot <cause>`, applied by the serving thread."""
        self.cmds.put(line)

    def _fault(self, a: list[str]) -> None:
        if a[2] == "relabel":
            n = self.board.world.m.n
            if not 0 <= (leg := int(a[1])) < n:
                raise ValueError(f"fault relabel: leg {leg} is not in 0-{n - 1}")
            self.relabel[leg] = self.relabel.get(leg, 0) + int(a[3])
        elif a[2] in ("turn", "one_phase"):
            self.board.world.fault(int(a[1]), a[2], k=int(a[3]))
        else:
            self.board.world.fault(int(a[1]), a[2], len(a) < 4 or a[3] != "off")

    def _apply(self, line: str) -> None:
        """One line done, then its one answer on stdout (the caller waits for it): what it made, or why not."""
        print("EMU_ANSWER " + json.dumps(self.run_command(line.split(), line)), flush=True)

    def run_command(self, a: list[str], line: str) -> dict:
        """The answer to a stdin line; a machine with more to say overrides it and calls this for the rest."""
        if a[0] == "fault":
            self._fault(a)
        elif a[0] == "ec":  # a bus's error counters (the mock of the G474's ECR): ec <bus> <tec> <rec>
            self.board.app.set_ec(int(a[1]), int(a[2]), int(a[3]))
        elif a[0] == "reboot":
            self.board.reboot(int(a[1]))
        else:
            raise ValueError(
                f"emulator command {line!r}: fault <leg> <kind> [off] | fault <leg> turn <k> | fault <leg> relabel <k> | ec <bus> <tec> <rec> | reboot <cause>"
            )
        return {}

    def _plant_now(self) -> float:
        """The plant s the segment's line is at (where the world should be). Uncapped on purpose: a world that the cap holds back still paces
        toward the line, so it never chases its own progress record."""
        return self.base + self.clock.linear() - self.c0

    def publish(self) -> None:
        """The world's time, in link s (the inverse of _plant_now), to the clock's progress record: the hub's cap and liveness read it. Every
        CAPACITY_S also the plant s per wall s of the loop's own work since, waits left out: what the link rate can be (host/served/emurate.py)."""
        t, wall, capacity = self.board.world.p.t, time.perf_counter(), None
        t0, wall0, idled0 = self.mark
        if wall - wall0 >= CAPACITY_S:
            busy = wall - wall0 - (self.idled - idled0)
            capacity = (t - t0) / busy if t > t0 and busy > 0 else None
            self.mark = (t, wall, self.idled)
        self.clock.publish(self.c0 + t - self.base, capacity)

    def _forgive(self) -> None:
        """Past HOLD_MAX the clock runs free. Simulating the whole gap can leave a slow world forever behind (#930).
        The link can still be up, so the board's clock must advance with the line even though the physics missed that time."""
        behind = self.clock.world_behind()
        if behind is None or behind <= HOLD_MAX:
            return
        world = self.board.world
        p = world.p
        step = math.ceil(self._plant_now() / p.dt) - 1  # leave the last tick to world.step()
        if step <= p.s:
            return
        gap = (step - p.s) * p.dt
        self.skip(p, gap, step)
        # A skipped span is not work done, either for pace or for the rate governor.
        self.window[0] += gap
        t, wall, idled = self.mark
        self.mark = (t + gap, wall, idled)
        world.step()  # The firmware must see the silence before any queued TARGET can feed its watchdog.

    def skip(self, p, gap: float, step: int) -> None:
        """The plant's clock on to `step` without its physics (`gap` s skipped); a plant that counts elsewhere overrides it."""
        p.s = step

    def _advance(self, until: float | None = None, want: float | None = None) -> float:
        """The world on toward the clock's time (`want`: the caller's, else now; or `until`, earlier) by at most CHUNK; how far behind the
        clock it is, plant s."""
        w, ghost = self.board.world, self.board.ghost
        want = self._plant_now() if want is None else want
        if ghost:
            ghost.feed(w.p.t)
        w.advance(
            min(
                [
                    want if until is None else min(want, until),
                    w.p.t + CHUNK,
                    *(x.next_event() for x in self.wires),
                ]
            )
        )
        w.emit()
        for x in self.wires:
            x.pump()
        return want - w.p.t

    def serve(self, tp: FdTransport, stop: threading.Event) -> None:
        rx = self._usb_rx(tp, stop)
        inbox: deque = deque()  # (plant s it came in, bytes): taken from the receive, applied when the world reaches it
        while not stop.is_set():
            self.timing.start_pass(time.perf_counter())
            while not self.cmds.empty():
                self._apply(self.cmds.get())
            self._ring()
            self._forgive()
            want = (
                self._plant_now()
            )  # (before the drain: whatever the host wrote by now is in the inbox before the world passes it)
            self._drain(tp, rx)
            inbox.extend(self._take(rx, 0.0))
            was = self.board.world.p.t
            behind = self._advance(
                inbox[0][0] if inbox else None, want=want
            )  # one CHUNK at most, never past the next packet
            self.timing.lag(behind)
            self._deliver(inbox, stalled=self.board.world.p.t <= was, want=want)
            self.stats["behind_max"] = max(self.stats["behind_max"], behind)
            self.publish()
            out = self.board.app.up_bytes()
            if out and not self.mute:
                # as usb_cdc.c: before a host has written (a stand-in holds the legs, or nobody yet) nothing waits for one
                if self.board.ghost is not None or not self.stats["down"]:
                    fit = b"" if self.pending else whole_frames(out, self.room())
                    self.stats["dropped_up"] += len(out) - len(
                        fit
                    )  # (nobody reads: a real G474 does not wait for the PC either)
                    out = fit
                self.pending += relabelled(
                    out, self.relabel, self.board.app.mdef
                )  # (after the ring's cut: the relabelled STATUS is one the pty gets, not one dropped)
            if (
                self.pending and (room := self.room()) > 0
            ):  # (a pty takes ~1 KB at a time: LOG!'s 2.8 KB was cut at 1022 bytes when the rest was dropped)
                try:
                    n = tp.write_some(self.pending[:room])
                    del self.pending[:n]
                    self.stats["up"] += n
                except LinkClosed:
                    self.stats["dropped_up"] += len(self.pending)
                    self.pending.clear()
            self._ring()  # (a command taken next is answered at once: its REPLY goes into the ring as it is now)
            if behind <= 0 and not inbox:  # ahead of the clock with nothing to apply: wait for the clock, or a packet
                t0 = time.perf_counter()
                inbox.extend(self._take(rx, min(max(self.clock.wall(-behind), PACE), 0.005)))
                waited = time.perf_counter() - t0  # (waiting for the clock: not the loop's work)
                self.window[2] += waited
                self.timing.waited += waited
                self.idled += waited

    def _deliver(self, inbox: deque, stalled: bool, want: float) -> None:
        """The packets the world has reached, each at its plant s (the board stamps a packet in its interrupt). One CHUNK a pass and the
        uplink between, however far behind the world is: a world that caught up to a packet in one go wrote no STATUS for as long
        (400 ms on a loaded oscar: a lost link, 11-30). A world that cannot step finer (`stalled` short of a packet the clock has
        passed) applies it there, as near as it gets."""
        w = self.board.world
        while inbox and (inbox[0][0] <= w.p.t + 1e-9 or (stalled and inbox[0][0] <= want)):
            _, data = inbox.popleft()
            stalled = False
            if not self.deaf:
                self.board.ghost = None  # a real host speaks: the stand-in stops
                self.board.app.rx(w.p.t, data)
                w.emit()
                self.stats["down"] += len(data)

    def _usb_rx(self, tp: FdTransport, stop: threading.Event) -> queue.SimpleQueue:
        """The G474's USB receive: on the board an interrupt puts the PC's packets in a ring while the main loop runs, so a write from the
        PC never waits on it. Here a thread drains the pty into a queue the serving loop takes from at its plant time (read in that loop,
        between plant chunks, the pty's ~1 KB filled whenever a chunk ran long: the host's write waited up to 265 ms, its tick with it).
        Each packet carries the plant s it came in at, as the board's own stamp: applied at the end of a CHUNK instead (up to 4 ms late,
        past the playout's FW_LAG 2.5 ms), the playout ran past its last frame on a fast move's tail, the drive got ahead of the late
        frames, and the firmware's follow check read the target catching up with a still read as a drive not following F5."""
        rx: queue.SimpleQueue = queue.SimpleQueue()

        def run() -> None:
            while not stop.is_set():
                try:
                    if select.select([tp.fd], [], [], 0.05)[0]:
                        self._drain(tp, rx)
                except (
                    LinkClosed,
                    OSError,
                    ValueError,
                ) as e:  # (the serving loop raises it, as its own read did)
                    rx.put(e if isinstance(e, LinkClosed) else LinkClosed(str(e)))
                    return

        threading.Thread(target=run, name="emu-usb-rx", daemon=True).start()
        return rx

    def _drain(self, tp: FdTransport, rx: queue.SimpleQueue) -> None:
        """What the pty holds now, read and queued frame by frame, each stamped (`stamp`). Both the receive thread and the serving loop
        call it (one at a time: the lock), so the loop, draining before it moves the world, never passes a packet the host has written:
        on a loaded computer the thread may run late, and a packet it read then was stamped then (a burst of 150 ms of TARGETs at once,
        their count standing still on the G474's own clock: deaf, to the host, 11-30).
        The bytes after the last delimiter are given to the board too, as they came: the board takes each USB packet as it lands, its console
        words matched byte by byte before the deframer (firmware/g474/src/usb_link.c:175-183 hal_core_usb_rx -> dfu_watch :159 -> watch_log
        :138-141), and a console word ("LOG!\n") has no delimiter. Held for the next frame, a host that wrote nothing after it (the daemon's
        `fw log` reads with its writes paused) was never answered (#1509). The frame they begin is stamped whole when its delimiter comes,
        and only its rest is given then. They go at once and move no frame's stamp: every frame is stamped as it was without them."""
        with self._rx_lock:
            while data := tp.read(0.0):
                got = self._plant_now()
                self._rx_buf += data
                while (i := self._rx_buf.find(0)) >= 0:
                    frame = bytes(self._rx_buf[: i + 1])
                    del self._rx_buf[: i + 1]
                    rx.put((self.stamp(frame[:-1], got), frame[self._rx_sent :]))
                    self._rx_sent = 0
                if (
                    len(self._rx_buf) > 2 * wire.MAX_FRAME
                ):  # (no delimiter in a frame's length: noise, passed on as it came)
                    rx.put((self.stamp(b"", got), bytes(self._rx_buf[self._rx_sent :])))
                    self._rx_buf.clear()
                    self._rx_sent = 0
            if len(self._rx_buf) > self._rx_sent:  # the pty is empty: the bytes after the last delimiter go now
                # at once (the last frame's stamp, or the world's now if later), and _rx_last is left as it is: a frame split across reads
                # (a daemon's TARGETs, often, on Linux) would else raise it to the read time and stamp the TARGETs after it off their tags
                # (job 35203: the hold 4 mm off its move's end)
                rx.put(
                    (
                        max(self._rx_last, self.board.world.p.t),
                        bytes(self._rx_buf[self._rx_sent :]),
                    )
                )
                self._rx_sent = len(self._rx_buf)

    def stamp(self, raw: bytes, got: float) -> float:
        """The plant s a host frame reached the board: a TARGET's at its tag (the host's link time, the clock this world shares) plus
        the wire's way, never later than this process read it (`got`) and never before the last; another frame on a shared clock when it
        was read but never past the world's now (stamped at `got` by a world behind the line, an AUX ahead in the inbox held back the
        TARGETs due after it until the world caught up: their count stood, deaf to the host, #376); with no shared clock, when it was
        read. The board receives in an interrupt as the host writes; this process reads when the computer lets it."""
        at = got
        if self.clock.path is not None and raw:
            tag = target_tag(raw, self.board.world.m.n)
            if tag is not None:
                at = min(got, self.base + tag - self.c0 + USB_ONE_WAY)
            else:
                at = min(got, self.board.world.p.t)
        self._rx_last = max(self._rx_last, at)
        return self._rx_last

    @staticmethod
    def _take(rx: queue.SimpleQueue, wait: float) -> list:
        """[(plant s it came in, bytes)] the receive has taken, in order, waiting up to `wait` wall s for the first."""
        try:
            got = [rx.get(timeout=wait) if wait > 0 else rx.get_nowait()]
        except queue.Empty:
            return []
        while True:
            try:
                got.append(rx.get_nowait())
            except queue.Empty:
                break
        for x in got:
            if isinstance(x, LinkClosed):
                raise x
        return got


def whole_frames(out: bytes, room: int) -> bytes:
    """The frames of `out` that fit in `room` bytes, each whole (up to the last delimiter there; none: nothing). A frame cut at the room's edge
    stayed half in the host's decoder and the next bytes, the REPLY to its CONFIG, were read as its end: a bad CRC, the REPLY lost (#716: 9 of 40
    opens on a Linux node, 12-13)."""
    return out[: out.rfind(0, 0, room) + 1]


def pty_room(slave: int):
    """What the pty's input queue has left of PTY_HELD, now (the host's unread bytes: FIONREAD on the slave)."""

    def room() -> int:
        return max(
            0,
            PTY_HELD - struct.unpack("i", fcntl.ioctl(slave, termios.FIONREAD, b"\0\0\0\0"))[0],
        )

    return room


def open_pty() -> tuple[FdTransport, str, int]:
    """(the master as a transport, the slave's path, the slave fd to keep open: the pty never hangs up)."""
    master, slave = os.openpty()
    tty.setraw(slave)
    os.set_blocking(master, False)
    return FdTransport(master, drop_when_full=True), os.ttyname(slave), slave


def run(emu: Emulator, tp: FdTransport, device: str, slave: int) -> None:
    """Announce the device and the machine's calibration, then serve until SIGTERM, SIGINT or stdin's EOF."""
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    signal.signal(signal.SIGUSR1, lambda *_: setattr(emu, "mute", not emu.mute))
    signal.signal(signal.SIGUSR2, lambda *_: setattr(emu, "deaf", not emu.deaf))

    def commands() -> None:
        try:
            for line in sys.stdin:
                emu.command(line)
        finally:
            stop.set()

    threading.Thread(target=commands, name="emu-stdin", daemon=True).start()
    c = emu.board.calib
    emu.publish()  # the host's cap has its first world before the device is announced
    print(f"EMU_DEVICE={device}", flush=True)
    said = {
        "legmap": c.legmap,
        "sign": c.sign,
        "turns": c.turns,
        "zero": c.zero,
        "current_ma": c.current_ma,
    }
    print("EMU_CALIB=" + json.dumps(said), flush=True)
    sys.setswitchinterval(5e-4)  # the receive thread gets the GIL within 0.5 ms of a plant step's, not 5
    try:
        emu.serve(tp, stop)
    finally:
        tp.close()
        os.close(slave)
        print(f"EMU_DONE {emu.stats}", flush=True)


def machine_build(directory: Path, includes: tuple[Path, ...]) -> tuple[lib.Build, dict]:
    """The Build of the machine in `directory` and its sim.toml."""
    sim = tomllib.loads((directory / "sim.toml").read_text())
    up = tuple(tuple(x) for x in sim["up"]) if "up" in sim else (lib.UP_ANSWER, lib.UP_ENABLE, lib.UP_GAP)
    return lib.Build(directory.name, directory / "machine.h", includes, float(sim["vdc"]), up), sim


def build_board(
    build: lib.Build,
    sim: dict,
    mjcf: str | None,
    seed: int,
    *,
    keep: int | None = None,
    powered: bool = False,
) -> B.Board:
    """A cold machine of `build`, drawn from `seed`, on its MJCF (`sim`: friction_nm, damping_nms) or the crude plant."""
    m = lib.machine(build)
    rng = np.random.default_rng(seed)
    clocks, abs0, log = (
        machine_clocks(rng, m.n)[0],
        rng.uniform(0, 2 * math.pi, m.n),
        record(keep),
    )
    if mjcf is None:
        # (starts within 0.5 deg of home: its reference is then inside the firmware's ambiguity gate at power-on)
        h, ratio = math.radians(0.5), np.array(m.ratio)
        p = CrudePlant(abs0, clocks, ratio * rng.uniform(-h, h, m.n), log, ratio, build.vdc)
    else:
        p = MjcfPlant(mjcf, abs0, clocks, log, m.ratio, sim, build.vdc)
    calib, err = B.wiring(m, abs0, p.outputs(), np.zeros(m.n))
    return B.assemble(build, p, abs0, clocks, log, calib, err, seed=seed, keep=keep, powered=powered)


def main(argv=None) -> None:
    jsonlog.configure()
    ap = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    ap.add_argument(
        "--machine",
        required=True,
        type=Path,
        help="the directory of machine.h, board.h and sim.toml",
    )
    ap.add_argument(
        "--include",
        action="append",
        default=[],
        type=Path,
        help="a further include directory of the core",
    )
    ap.add_argument(
        "--mjcf",
        default=None,
        help="the machine's model (without it: a unit inertia on each shaft)",
    )
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument(
        "--powered",
        action="store_true",
        help="the drives' supply switch is on from the boot",
    )
    ap.add_argument(
        "--timescale",
        type=float,
        default=1.0,
        help="link seconds per wall second (the host's too)",
    )
    ap.add_argument(
        "--clock",
        default=None,
        help="the host's shared clock file: its link time, its pauses",
    )
    args = ap.parse_args(argv)
    qos.follow_parent()  # a live hub's emulator runs ahead of batch work, as the hub does
    build, sim = machine_build(args.machine.resolve(), tuple(x.resolve() for x in args.include))
    board = build_board(build, sim, args.mjcf, args.seed, keep=KEEP, powered=args.powered)
    tp, device, slave = open_pty()
    run(
        Emulator(board, Clock(args.timescale, args.clock), room=pty_room(slave)),
        tp,
        device,
        slave,
    )


if __name__ == "__main__":
    main()
