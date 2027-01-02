"""GET /api/hubs: the machines a person can switch a page between, each as it answers now. A hub is a service of the ops table with a
`page` (hwc/ops/config.py): one per machine (the simulated one, the real one), each at its host's tailnet ip.

Which machine a tab looks at is that tab's (its URL), never shared: switching one browser never moves another off the machine it is
watching. Each hub is the others' sibling (hwc.serve.access `siblings`: a page of one may hold the other's socket, so a page switches
machines without loading again), at the hub's `port` on the page's own host name. This server asks each hub's /api/deploy (server to
server, no Origin) and says what it heard: {schema, hubs: [{name, url, port, self, up, kind, device, power, sha, uptime_s}]}. A hub that does
not answer within TIMEOUT_S is down. `self` marks the hub the request came to.

The same answer lists every machine of the lab (`machines`, for the app shell: hwc/web/shell): this server's own and the ones
`hwc ops deploy` registered on this host in the lab file (hwc/ops/sh/lab.sh), each hub with its views: [{id, title, self, hubs: [{name,
url, views, self, up, …}]}].

The functions take the loaded table (a mapping), the handler a function that returns it (the file may change between requests)."""

from __future__ import annotations

import asyncio
import json
import os
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import aiohttp
from aiohttp import web

from hwc.serve import hostinfo
from hwc.ops import endpoints
from hwc.serve.access import canonical

SCHEMA = "hwc.hubs/1"
TIMEOUT_S = 1.0
LAB_ENV = "HWC_LAB_FILE"  # the lab file, else ~/.hwc/lab.json
Ops = Mapping[str, Any]


def _address(host: Mapping[str, Any]) -> str | None:
    try:
        return endpoints.host_ip(host)
    except ValueError:
        return None


def table(ops: Ops) -> list[dict[str, Any]]:
    """The hubs a page can be (services with a `page` on a host whose address is known here), in the table's order: [{name, origin, port, url}]."""
    out: list[dict[str, Any]] = []
    for name, s in ops["services"].items():
        if "page" not in s or s.get("host") not in ops["hosts"]:
            continue
        if (ip := _address(ops["hosts"][s["host"]])) is None:
            continue
        origin = f"http://{ip}:{s['port']}"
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
    except asyncio.TimeoutError:
        return {"up": False, "why": "timeout"}
    except aiohttp.ClientConnectorError as e:  # refused: the computer answers, nothing listens
        return {"up": False, "why": "refused" if isinstance(e.os_error, ConnectionRefusedError) else "unreachable"}
    except (aiohttp.ClientError, ValueError) as e:
        return {"up": False, "why": type(e).__name__}
    m: dict[str, Any] = d.get("machine") or {}
    power: dict[str, Any] = d.get("power") or {}
    live: dict[str, Any] = d.get("live") or {}
    claim: dict[str, Any] = d.get("claim") or {}
    driver = live.get("driver") or (claim.get("who") if claim.get("idle_s", 0) < claim.get("ttl_s", 0) else None)
    return {
        "up": True,
        "kind": m.get("kind"),
        "device": m.get("device"),
        "power": power.get("state"),
        "sha": d.get("sha"),
        "uptime_s": d.get("uptime_s"),
        **({"apart": True} if d.get("apart") else {}),
        **{k: live[k] for k in ("speed", "idle") if k in live},
        **({"driver": driver} if driver else {}),
        **({"host": d["host"]} if "host" in d else {}),
    }


def own_machine(ops: Ops) -> dict[str, Any]:
    """This table's machine as the lab file lists one (hwc/ops/sh/lab.sh writes the same shape)."""
    slug = str(ops.get("slug", ""))
    return {
        "id": ops.get("project", slug),
        "title": ops.get("title") or slug.capitalize(),
        "hubs": [{"name": r["name"], "origin": r["origin"], "views": {"control": ops["services"][r["name"]]["page"], **ops["services"][r["name"]].get("views", {})}} for r in table(ops)],
    }


def lab(ops: Ops) -> list[dict[str, Any]]:
    """The lab's machines: the registered ones, this table's own in its place (or first). A missing or broken lab file is no other machine."""
    path = Path(os.environ.get(LAB_ENV) or Path.home() / ".hwc" / "lab.json")
    try:
        found = [m for m in json.loads(path.read_text(encoding="utf-8"))["machines"] if m.get("id") and m.get("hubs")]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        found = []
    own = own_machine(ops)
    if not own["hubs"]:
        return found
    if all(m["id"] != own["id"] for m in found):
        found.insert(0, own)
    return [own if m["id"] == own["id"] else m for m in found]


def computers(ops: Ops, said: Mapping[str, Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The computers that run the hubs: this one, and each other one a hub told of; named as the ops table names them."""
    names = {ip: name for name, h in ops.get("hosts", {}).items() if (ip := _address(h))}
    own = hostinfo.facts()
    own["name"] = next((names[a] for a in hostinfo.addresses() if a in names), own["name"])
    out = {own["name"]: own}
    for origin, what in said.items():
        if host := what.get("host"):
            name = names.get(urlsplit(origin).hostname or "", host["name"])
            out.setdefault(name, {**host, "name": name})
    return list(out.values())


async def hubs(ops: Ops, here: str, schema: str = SCHEMA) -> dict[str, Any]:
    """Every hub of this table as it answers now (`self`: the one at `here`, the request's host:port), and every machine of the lab."""
    rows = table(ops)
    machines = lab(ops)
    origins = list(dict.fromkeys([r["origin"] for r in rows] + [h["origin"] for m in machines for h in m["hubs"]]))
    async with aiohttp.ClientSession() as s:
        said = dict(zip(origins, await asyncio.gather(*(probe(s, o) for o in origins)), strict=True))

    def mine(origin: str) -> bool:
        to, at = urlsplit(origin), urlsplit(f"//{here}")
        return (to.hostname, to.port) == (canonical(at.hostname), at.port)

    def told(origin: str) -> dict[str, Any]:
        return {k: v for k, v in said[origin].items() if k != "host"}

    return {
        "schema": schema,
        "computers": computers(ops, said),
        "hubs": [{"name": r["name"], "url": r["url"], "port": r["port"], "self": mine(r["origin"]), **told(r["origin"])} for r in rows],
        "machines": [
            {
                "id": m["id"],
                "title": m["title"],
                "self": m["id"] == own_machine(ops)["id"],
                "hubs": [{"name": h["name"], "url": h["origin"], "views": h["views"], "self": mine(h["origin"]), **told(h["origin"])} for h in m["hubs"]],
            }
            for m in machines
        ],
    }


def handler(load: Callable[[], Ops], schema: str = SCHEMA) -> Callable[[web.Request], Any]:
    """The GET /api/hubs handler: the hubs of `load()` (read per request) as they answer now."""

    async def serve(request: web.Request) -> web.Response:
        return web.json_response(await hubs(load(), request.host, schema))

    return serve
