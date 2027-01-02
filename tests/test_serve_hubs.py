"""hwc.serve.hubs: GET /api/hubs lists the services with a `page`, each as its /api/deploy answers now; a silent one is down."""

import asyncio
import socket

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from hwc.serve import access, hubs

OPS = {
    "hosts": {"main": {"ip": "100.64.0.2"}},
    "services": {
        "dev": {"host": "local", "port": 8710, "page": "/control.html"},  # a page, but on a host with no ip: not a hub
        "sim": {"host": "main", "port": 8730, "page": "/control.html"},
        "real": {"host": "main", "port": 8731, "page": "/control.html"},
        "cam": {"host": "main", "port": 8751},  # no page
    },
}


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_the_table_is_the_services_with_a_page_on_a_host_with_an_ip():
    assert [(h["name"], h["url"], h["port"]) for h in hubs.table(OPS)] == [
        ("sim", "http://100.64.0.2:8730/control.html", 8730),
        ("real", "http://100.64.0.2:8731/control.html", 8731),
    ]


def test_each_hub_is_the_others_sibling_and_no_other_server_has_siblings():
    assert hubs.siblings(OPS, 8730) == [8731] and hubs.siblings(OPS, 8731) == [8730]
    assert hubs.siblings(OPS, 8710) == [] and hubs.siblings(OPS, None) == []  # a dev preview or a scratch port: no hub, no siblings


@pytest.fixture(autouse=True)
def _no_lab_of_this_computer(tmp_path, monkeypatch):
    monkeypatch.setenv(hubs.LAB_ENV, str(tmp_path / "lab.json"))  # a computer that hosts machines would add theirs


def _two_hubs(deploy):
    """A table whose `real` is a live server answering /api/deploy and whose `sim` is a port nobody listens on."""

    async def go(run):
        app = web.Application()
        app.router.add_get("/api/deploy", deploy)
        async with TestServer(app, host="127.0.0.1") as srv:
            ops = {
                "hosts": {"me": {"ip": "127.0.0.1"}},
                "services": {
                    "sim": {"host": "me", "port": _free_port(), "page": "/control.html"},
                    "real": {"host": "me", "port": srv.port, "page": "/control.html"},
                },
            }
            return await run(ops, srv)

    return go


async def _ok(_r):
    return web.json_response({"machine": {"kind": "emu", "device": None}, "power": {"state": "off"}, "sha": "abc", "uptime_s": 3})


def test_an_answering_hub_says_its_machine_and_a_silent_one_is_down():
    async def run(ops, srv):
        return await hubs.hubs(ops, f"127.0.0.1:{srv.port}")

    d = asyncio.run(_two_hubs(_ok)(run))
    sim, real = d["hubs"]
    assert d["schema"] == "hwc.hubs/1"
    assert (sim["name"], sim["up"], sim["self"]) == ("sim", False, False) and sim["why"]
    assert (real["up"], real["self"], real["kind"], real["power"], real["sha"], real["uptime_s"]) == (True, True, "emu", "off", "abc", 3)


def test_a_hub_that_answers_an_error_is_down_and_says_why():
    async def broken(_r):
        raise web.HTTPInternalServerError

    async def run(ops, srv):
        return await hubs.hubs(ops, "elsewhere:1", schema="arm.hubs/1")

    d = asyncio.run(_two_hubs(broken)(run))
    real = d["hubs"][1]
    assert d["schema"] == "arm.hubs/1" and real["up"] is False and real["why"] == "HTTP 500" and real["self"] is False


def test_the_handler_reads_the_table_per_request_and_names_self_by_the_request_host():
    async def run(ops, srv):
        app = web.Application()
        app.router.add_get("/api/hubs", hubs.handler(lambda: ops))
        async with TestClient(TestServer(app)) as c:
            return await (await c.get("/api/hubs")).json()

    d = asyncio.run(_two_hubs(_ok)(run))
    assert [h["name"] for h in d["hubs"]] == ["sim", "real"] and d["hubs"][1]["up"] is True and all(h["self"] is False for h in d["hubs"])


def test_the_overview_gets_speed_and_driver_and_the_computers_named_as_the_table_does():
    async def busy(_r):
        return web.json_response({"live": {"speed": 0.5}, "claim": {"who": "bot", "idle_s": 1, "ttl_s": 5}, "host": {"name": "x.local", "cpu": 0.1, "memory": 0.2, "disk": 0.3}})

    async def run(ops, srv):
        return await hubs.hubs(ops, "elsewhere:1")

    d = asyncio.run(_two_hubs(busy)(run))
    real = d["hubs"][1]
    assert (real["speed"], real["driver"]) == (0.5, "bot") and "host" not in real
    assert [c["name"] for c in d["computers"]] == ["me"]  # this one and the hub's are the same: listed once
    assert 0 <= d["computers"][0]["disk"] <= 1


def test_an_address_written_as_ipv6_is_the_same_host():
    allow = access.Allow.parse("", "100.64.0.2", siblings=[8731])
    assert access.canonical("::ffff:6440:2") == "100.64.0.2"
    assert access.canonical("::ffff:6440:2") in allow.hosts and access.canonical("::ffff:6440:3") not in allow.hosts


def test_the_ipv6_spelling_opens_this_servers_own_address_alone():
    allow = access.Allow.parse("100.64.0.9", "100.64.0.2")

    def why(host):
        return allow.why(make_mocked_request("GET", "/", headers={"Host": host}, transport=_Peer("100.64.0.9")))

    assert why("[::ffff:6440:2]:8730") is None and why("[::ffff:6440:3]:8730")


class _Peer:
    def __init__(self, ip):
        self.ip = ip

    def get_extra_info(self, name, default=None):
        return (self.ip, 5000) if name == "peername" else default
