"""GET /api/hubs: the machines a person can switch a page between, each as it answers now. A hub is a service of the ops table with a
`page` (hwc/ops/config.py): one per machine (the simulated one, the real one), each at its host's tailnet ip.

Which machine a tab looks at is that tab's (its URL), never shared: switching one browser never moves another off the machine it is
watching. Each hub is the others' sibling (hwc.serve.access `siblings`: a page of one may hold the other's socket, so a page switches
machines without loading again), at the hub's `port` on the page's own host name. This server asks each hub's /api/deploy (server to
server, no Origin) and says what it heard: {schema, hubs: [{name, url, port, self, up, kind, device, power, sha, uptime_s}]}. A hub that does
not answer within TIMEOUT_S is down. `self` marks the hub the request came to.

The functions take the loaded table (a mapping), the handler a function that returns it (the file may change between requests)."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Mapping
from typing import Any

import aiohttp
from aiohttp import web

SCHEMA = "hwc.hubs/1"
TIMEOUT_S = 1.0
Ops = Mapping[str, Any]


def table(ops: Ops) -> list[dict[str, Any]]:
    """The hubs a page can be (services with a `page` on a host with an ip), in the table's order: [{name, origin, port, url}]."""
    out: list[dict[str, Any]] = []
    for name, s in ops["services"].items():
        if "page" not in s or s.get("host") not in ops["hosts"]:
            continue
        origin = f"http://{ops['hosts'][s['host']]['ip']}:{s['port']}"
        out.append({"name": name, "origin": origin, "port": s["port"], "url": origin + s["page"]})
    return out


def siblings(ops: Ops, port: int | None) -> list[int]:
    """The other hubs' ports when `port` is a hub's: their pages are as its own. [] for any other server (a dev preview, a scratch port):
    a hub's page may not take its lease."""
    ports = sorted({r["port"] for r in table(ops)})
    return [p for p in ports if p != port] if port in ports else []


async def probe(session: aiohttp.ClientSession, origin: str) -> dict[str, Any]:
    """What a hub's /api/deploy says now; {up: False, why} when it does not answer."""
    try:
        async with session.get(origin + "/api/deploy", timeout=aiohttp.ClientTimeout(total=TIMEOUT_S)) as r:
            if r.status != 200:
                return {"up": False, "why": f"HTTP {r.status}"}
            d: dict[str, Any] = await r.json()
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError) as e:
        return {"up": False, "why": type(e).__name__}
    m: dict[str, Any] = d.get("machine") or {}
    power: dict[str, Any] = d.get("power") or {}
    return {
        "up": True,
        "kind": m.get("kind"),
        "device": m.get("device"),
        "power": power.get("state"),
        "sha": d.get("sha"),
        "uptime_s": d.get("uptime_s"),
    }


async def hubs(ops: Ops, here: str, schema: str = SCHEMA) -> dict[str, Any]:
    """Every hub as it answers now; `self`: the one at `here` (the request's host:port)."""
    rows = table(ops)
    async with aiohttp.ClientSession() as s:
        probes = await asyncio.gather(*(probe(s, r["origin"]) for r in rows))
    return {
        "schema": schema,
        "hubs": [
            {"name": r["name"], "url": r["url"], "port": r["port"], "self": r["origin"].endswith("//" + here), **p} for r, p in zip(rows, probes, strict=True)
        ],
    }


def handler(load: Callable[[], Ops], schema: str = SCHEMA) -> Callable[[web.Request], Any]:
    """The GET /api/hubs handler: the hubs of `load()` (read per request) as they answer now."""

    async def serve(request: web.Request) -> web.Response:
        return web.json_response(await hubs(load(), request.host, schema))

    return serve
