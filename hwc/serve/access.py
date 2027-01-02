"""Who reaches the server: every request, the pages' files, the consumer's API and /ws alike, passes `guard` (an aiohttp
middleware).

- Name (Host): this computer's own (LOCAL), the address the server is bound to (a deploy on a tailnet address) or a name the
  allow-list names (a `tailscale serve` name): a DNS-rebound page names a host of its own, never one of these.
- Origin, when there is one (a browser sends it on /ws and on POST): the server's own, a sibling's (the same host name on one of
  `siblings`, the ports of the consumer's other servers: one page switches between them without loading again and asks the one
  it is on: a GET or POST answer to a sibling's page, an error one too, carries its Origin in Access-Control-Allow-Origin,
  `sibling_cors`, and its preflight, an OPTIONS asking for GET or POST with at most a Content-Type header, is answered,
  `preflight`; a refusal carries no CORS header, nothing else is approved), or a name the allow-list names: another site's page
  must not drive the machine (cross-site WebSocket hijacking).
- Peer: loopback is always let in (a page or a tool on this computer: the local preview, an ssh tunnel), and so is the bound
  address itself; any other address only if the allow-list lists it (an IP or a CIDR). Behind `tailscale serve` every
  request comes from loopback, forwarded: tailscaled sets Tailscale-User-Login (a client's own is overwritten) and appends
  the client's address to X-Forwarded-For; a forwarded request is let in if the allow-list lists its login or that address,
  else refused (a tagged node has no login).

The allow-list is the consumer's configuration, handed in as a string (entries separated by commas or spaces: an IP, a CIDR,
someone@github, a host name): a deployed server's is its release's deploy/ops.json `allow` (hwc.ops.endpoints.allow). None
given: this computer only. `hint` names where a refused client is told to look: it ends the refusal message."""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from aiohttp import web

LOCAL = {"127.0.0.1", "localhost", "::1"}  # the names this computer's pages reach the server by
LOGIN = "Tailscale-User-Login"
FORWARDED = ("X-Forwarded-For", "Forwarded", LOGIN)  # set by a proxy in front (tailscale serve)
HINT = "deploy/ops.json `allow`"
STOP_PATH = "/api/stop"  # the one request a page of another hub of the lab may make: a Stop moves nothing


@dataclass(frozen=True)
class Allow:
    nets: tuple = ()  # ip_network: the peers let in
    logins: frozenset = frozenset()  # Tailscale-User-Login values let in through tailscale serve
    names: frozenset = frozenset()  # host names the server is reached by besides LOCAL and its address
    bound: str | None = None  # the address it is bound to, if not loopback
    siblings: frozenset = frozenset()  # ports of the consumer's other servers on this host, whose pages are as this one's own
    hosts: frozenset = field(default=frozenset(), compare=False)
    hint: str = field(default=HINT, compare=False)

    @classmethod
    def parse(cls, spec: str | None, bound: str | None = None, hint: str = HINT, siblings=()) -> Allow:
        nets, logins, names = [], set(), set()
        for entry in (spec or "").replace(",", " ").split():
            if "@" in entry:
                logins.add(entry)
                continue
            try:
                nets.append(ipaddress.ip_network(entry, strict=False))
            except ValueError:
                names.add(entry.lower())
        hosts = LOCAL | names | ({bound} if bound else set())
        return cls(tuple(nets), frozenset(logins), frozenset(names), bound, frozenset(int(p) for p in siblings), frozenset(hosts), hint)

    @classmethod
    def of(cls, allow: str | Allow | None, bind: str | None, hint: str = HINT) -> Allow:
        """make_app's guard: an Allow as given (its bound address is its own: `bind` must be None), or one parsed from a spec (None: nobody)."""
        if isinstance(allow, Allow):
            if bind is not None:
                raise ValueError("an Allow carries its bound address: pass Allow.parse(spec, bind), not bind")
            return allow
        return cls.parse(allow, bind, hint)

    def _listed(self, addr: str | None) -> bool:
        ip = _ip(addr)
        return ip is not None and any(ip in n for n in self.nets)

    def own(self, request: web.Request) -> bool:
        """The request's Origin is this server's own or a sibling's (the same host name, a sibling's port); False with none."""
        origin = request.headers.get("Origin")
        if origin is None:
            return False
        try:
            o, here = urlsplit(origin), urlsplit(f"//{request.host}")
            sibling = o.username is None and o.password is None and canonical(o.hostname) == canonical(here.hostname) and o.port in self.siblings
            return o.netloc == request.host or sibling
        except ValueError:
            return False

    def _stop_from_lab(self, request: web.Request, origin: str) -> bool:
        """A Stop from a page whose own address this server would let in (the app shell, served by another hub of the lab)."""
        host = _hostname(origin)
        return request.path == STOP_PATH and (_loopback(host) or self._listed(host))

    def why(self, request: web.Request) -> str | None:
        """Why `request` is refused, or None."""
        try:
            host = urlsplit(f"//{request.host}").hostname
        except ValueError:
            return f"host {request.host!r} is not a host name"
        if canonical(host) not in self.hosts:
            return f"host {request.host} is not this computer"
        origin = request.headers.get("Origin")
        if origin is not None and not self.own(request) and _hostname(origin) not in self.names and not self._stop_from_lab(request, origin):
            return f"origin {origin} is not this server's"
        peer = request.remote
        if _loopback(peer):
            if not any(h in request.headers for h in FORWARDED):
                return None  # this computer's own
            login = request.headers.get(LOGIN)
            client = request.headers.get("X-Forwarded-For", "").split(",")[-1]
            if login in self.logins or self._listed(client):
                return None
            return f"{login or client.strip() or 'a forwarded client'} is not on this host's allow-list ({self.hint})"
        if ((b := _ip(self.bound)) is not None and _ip(peer) == b) or self._listed(peer):
            return None
        return f"{peer} is not on this host's allow-list ({self.hint})"


def canonical(host: str | None) -> str | None:
    """A host name as it is compared: an IPv4 address written as IPv6 (`::ffff:a.b.c.d`) is the IPv4 one. The app shell frames a hub
    by that spelling (hwc/web/shell/route.js): to a browser another site than its own page, so the frame runs in its own process."""
    ip = _ip(host)
    return host if ip is None else str(ip)


def _hostname(url: str) -> str | None:
    """A URL's host name; None for one that does not parse (a malformed Origin is refused, not a 500)."""
    try:
        return urlsplit(url).hostname
    except ValueError:
        return None


def _ip(addr: str | None):
    """An address as the allow-list compares it (an IPv4 one mapped into IPv6: the IPv4 one), or None."""
    try:
        ip = ipaddress.ip_address((addr or "").strip().strip("[]"))
    except ValueError:
        return None
    return getattr(ip, "ipv4_mapped", None) or ip


def _loopback(addr: str | None) -> bool:
    ip = _ip(addr)
    return ip is not None and ip.is_loopback


ALLOW = web.AppKey("allow", Allow)


CORS_METHODS = ("GET", "POST")  # what a sibling's page may ask of this server
CORS_HEADERS = ("content-type",)  # the request headers it may send (a JSON POST); lower case, as a preflight lists them


def _sibling(request: web.Request) -> str | None:
    """The Origin of a sibling's page (the allow-list's: `Allow.own`) asking this server; None for its own page, a script and any other origin."""
    origin = request.headers.get("Origin")
    if origin is None or not request.app[ALLOW].own(request) or urlsplit(origin).netloc == request.host:
        return None
    return origin


def _preflight(request: web.Request) -> bool:
    """A sibling's CORS preflight for a method and headers it may use (anything else is not approved: the route's own answer, no CORS header)."""
    asked = {h.strip().lower() for h in request.headers.get("Access-Control-Request-Headers", "").split(",") if h.strip()}
    return (request.method == "OPTIONS" and request.headers.get("Access-Control-Request-Method") in CORS_METHODS
            and asked <= set(CORS_HEADERS) and _sibling(request) is not None)


async def sibling_cors(request: web.Request, response: web.StreamResponse) -> None:
    """(on_response_prepare: a streamed answer too) A sibling's page may read this server's GET and POST answers and the preflight's;
    an answer to a request the guard let in, an error (a 400's {error}: the question's fault) too; not a refusal (the guard's 403 says
    nothing to a page that is not let in); the answer's own Vary (Accept-Encoding) is kept."""
    origin = _sibling(request)
    if origin is None or request.get(REFUSED) or not (request.method in CORS_METHODS or _preflight(request)):
        return
    response.headers["Access-Control-Allow-Origin"] = origin
    response.headers.add("Vary", "Origin")


@web.middleware
async def preflight(request: web.Request, handler):
    """(after `guard`) Answer a sibling's preflight (204: the methods and headers it may use; `sibling_cors` adds the origin)."""
    if _preflight(request):
        return web.Response(status=204, headers={"Access-Control-Allow-Methods": ", ".join(CORS_METHODS), "Access-Control-Allow-Headers": "Content-Type",
                                                 "Access-Control-Max-Age": "600", "Vary": "Access-Control-Request-Method, Access-Control-Request-Headers"})
    return await handler(request)


REFUSED = web.RequestKey("hwc.refused", bool)  # the request key the guard sets on a request it refuses: no CORS header on its 403


@web.middleware
async def guard(request: web.Request, handler):
    if why := request.app[ALLOW].why(request):
        request[REFUSED] = True
        raise web.HTTPForbidden(text=f"{request.path}: {why}")
    return await handler(request)
