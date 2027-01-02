"""A recorded drag sent to a live hub by a raw /ws client, and where its time went.

    python drag.py [--url ws://127.0.0.1:8730/ws] [--tap stamps.txt] [--secs 6] [--hz 60] [--mm 12] [--check]

A circle in axes 0 and 1 (x, y in mm; a pan and tilt in rad) is sent as `stream` targets of `--axes` numbers at `--hz`, radius `--mm`. Reported, ms, p50 / p95:
  net      a command the hub refuses at once, answered: the network there and back plus the server's loop
  goal     a target sent → a frame that shows it (or a later one) as `stream.target`
  motion   the shift at which the frames' pose best follows what was sent (and the share of the circle it covers)
  frame    between frames received; `rate`: machine time per wall time while dragged (1: real time)
  with --tap (hwc.probe.tap's file, the hub on this computer):  up = send → server,  hub = server → the player's target
It takes the lease and moves the machine: a simulated one only. Stdlib and aiohttp, run as a file or `python -m hwc.probe.drag`."""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import time

import aiohttp

# the guard, for a simulated machine's hub on this computer (ms, p95 unless named): over one of them, a hop queues or waits again
LIMITS = {"up": 5.0, "hub": 5.0, "motion": 250.0}
MIN_RATE = 0.95  # machine time per wall time while dragged


def over(out: dict) -> list[str]:
    said = [f"{k} {v} > {LIMITS[k]}" for k in LIMITS if (v := out.get(k)) is not None and (v := v[1] if isinstance(v, list) else v) > LIMITS[k]]
    if out.get("rate") is not None and out["rate"] < MIN_RATE:
        said.append(f"rate {out['rate']} < {MIN_RATE}")
    return said


def pct(values: list[float], q: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(q * len(s)))] if s else float("nan")


def both(values: list[float]) -> list[float]:
    return [round(pct(values, 0.5), 1), round(pct(values, 0.95), 1)]


def path(i: int, hz: float, mm: float, axes: int = 6) -> list[float]:
    a = 2 * math.pi * 0.5 * i / hz  # half a turn a second
    r = mm * (1 + i * 1e-5)  # (never the same target twice: a frame's and a stamp's target name their sample)
    return [round(r * math.sin(a), 6), round(r * (1 - math.cos(a)) / 2, 6), *[0.0] * (axes - 2)]


def pose_of(frame: dict) -> list[float]:
    """Where the machine is told to be now."""
    host = frame["host"]
    return host["pose"] if "pose" in host else host["qTarget"]


def goal_of(frame: dict) -> list[float] | None:
    host = frame["host"]
    return (host.get("stream") or {}).get("target") or host.get("goal")


async def power_on(
    ws: aiohttp.ClientWebSocketResponse,
    frames: list[tuple[float, dict]],
    notes: list[str],
) -> None:
    def state() -> str:
        return frames[-1][1]["host"]["power"]["state"]

    asked, end = 0.0, time.monotonic() + 180
    while state() != "on":  # (a machine just started may wait for its supply: asked again until it takes it)
        if time.monotonic() > end:
            raise SystemExit(f"never powered ({state()}): {notes[-3:]}")
        if frames[-1][1]["power_can"].get("enable", "") is None and time.monotonic() - asked > 3:
            await ws.send_json({"type": "power", "action": "enable"})
            asked = time.monotonic()
        await asyncio.sleep(0.1)


async def run(a: argparse.Namespace) -> dict:
    frames: list[tuple[float, dict]] = []
    refused: list[float] = []
    notes: list[str] = []
    async with (
        aiohttp.ClientSession() as http,
        http.ws_connect(a.url, max_msg_size=0) as ws,
    ):

        async def read() -> None:
            async for m in ws:
                d = json.loads(m.data)
                now = time.monotonic()
                if d.get("type") == "frame":
                    frames.append((now, d))
                elif d.get("type") == "refused":
                    refused.append(now) if d.get("re") == "probe" else notes.append(d.get("message", ""))

        reader = asyncio.create_task(read())

        async def until(ok, what: str, seconds: float = 90.0) -> None:
            end = time.monotonic() + seconds
            while not (frames and ok(frames[-1][1])):
                if time.monotonic() > end:
                    raise SystemExit(f"never {what}: {notes[-3:]}")
                await asyncio.sleep(0.05)

        await until(lambda f: True, "framed")
        net = []
        for _ in range(20):
            n, t0 = len(refused), time.monotonic()
            await ws.send_json({"type": "probe"})
            while len(refused) == n and time.monotonic() - t0 < 5:
                await asyncio.sleep(0.001)
            if len(refused) > n:
                net.append(1000 * (refused[-1] - t0))
            await asyncio.sleep(0.03)
        await power_on(ws, frames, notes)
        await asyncio.sleep(1)
        if "mode" in frames[-1][1]:  # a machine with session modes streams only in that one
            await ws.send_json({"type": "mode", "mode": "stream"})
            await until(lambda f: f.get("mode") == "stream", "in stream mode")
        await ws.send_json({"type": "stream", "target": path(0, a.hz, a.mm, a.axes)})
        await asyncio.sleep(2)
        sent: list[tuple[float, list[float]]] = []
        start = time.monotonic()
        for i in range(1, int(a.secs * a.hz) + 1):
            await asyncio.sleep(max(0.0, start + i / a.hz - time.monotonic()))
            p = path(i, a.hz, a.mm, a.axes)
            sent.append((time.monotonic(), p))
            await ws.send_json({"type": "stream", "target": p})
        end = time.monotonic()
        await asyncio.sleep(2)
        reader.cancel()
    return report(a, frames, sent, start, end, net, notes)


def report(a, frames, sent, start, end, net, notes) -> dict:
    index = {(p[0], p[1]): i for i, (_, p) in enumerate(sent)}
    seen: list[float | None] = [None] * len(sent)
    best = -1
    for at, f in frames:
        goal = goal_of(f)
        if goal is None or at < start:
            continue
        i = index.get((round(goal[0], 6), round(goal[1], 6)))
        if i is not None and i > best and at >= sent[i][0]:
            for k in range(best + 1, i + 1):
                seen[k] = at
            best = i
    goal_ms = [1000 * (s - sent[i][0]) for i, s in enumerate(seen) if s is not None]
    dragged = [(at, f) for at, f in frames if start + 1.0 <= at <= end]

    def miss(lag: float) -> float:
        err = 0.0
        for at, f in dragged:
            want = path((at - lag - start) * a.hz, a.hz, a.mm)
            err += (pose_of(f)[0] - want[0]) ** 2 + (pose_of(f)[1] - want[1]) ** 2
        return err / max(1, len(dragged))

    lag = min((k / 200 for k in range(0, 240)), key=miss)
    xs = [pose_of(f)[0] for _, f in dragged] or [0.0]
    out = {
        "net": both(net),
        "goal": both(goal_ms),
        "unseen": sum(s is None for s in seen),
        "motion": round(1000 * lag),
        "span": round((max(xs) - min(xs)) / (2 * a.mm), 2),
        "frame": both([1000 * (b[0] - c[0]) for c, b in zip(dragged, dragged[1:], strict=False)]),
        "rate": round(
            (dragged[-1][1]["t"] - dragged[0][1]["t"]) / (dragged[-1][1]["w"] - dragged[0][1]["w"]),
            3,
        )
        if len(dragged) > 1
        else None,
        "refused": notes[-2:],
    }
    if a.tap:
        stamps: dict[str, dict[int, float]] = {"rx": {}, "set": {}}
        with open(a.tap) as fh:
            for line in fh:
                kind, at, x, y = line.split()
                i = index.get((float(x), float(y)))
                if i is not None and float(at) >= start:
                    stamps[kind].setdefault(i, float(at))
        rx, applied = stamps["rx"], stamps["set"]
        out["up"] = both([1000 * (rx[i] - sent[i][0]) for i in rx])
        out["hub"] = both([1000 * (applied[i] - rx[i]) for i in applied if i in rx])
        out["applied"] = f"{len(applied)}/{len(sent)}"
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description="a drag sent to a live hub, timed (moves the machine: a simulated one only)")
    ap.add_argument("--url", default="ws://127.0.0.1:8730/ws")
    ap.add_argument("--tap")
    ap.add_argument("--secs", type=float, default=6.0)
    ap.add_argument("--hz", type=float, default=60.0)
    ap.add_argument("--mm", type=float, default=12.0)
    ap.add_argument("--axes", type=int, default=6)
    ap.add_argument("--check", action="store_true", help="exit 1 when a hop is over its limit")
    a = ap.parse_args()
    out = asyncio.run(run(a))
    out["over"] = over(out)
    print(json.dumps(out))
    if a.check and out["over"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
