"""A machine hub's HTTP routes as one table: what its command line asks (hwc.client.cli `routes`) and what its server mounts
(`serve_table`), so a route in the table is served and one served is in the table. A row names the factory that serves it (`mount`);
`args` are the verb table's (hwc.serve.verbs), `body` turns a command's arguments into the request: None, a GET; else the POST's JSON."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, TypeVar
from urllib.parse import urlencode

from hwc.serve.verbs import ANY_KIND, Arg

if TYPE_CHECKING:
    from aiohttp import web


@dataclass(frozen=True)
class Route:
    path: str  # the URL path; `{name}` filled from the argument of that name
    methods: tuple[str, ...]
    kinds: frozenset[str] = ANY_KIND
    cli: str | None = None
    cli_why: str = ""
    args: tuple[Arg, ...] = ()
    body: Callable[[dict], dict | None] = lambda a: None
    mount: str = ""  # the factory that serves it
    query: tuple[str, ...] = ()  # the arguments sent as the URL's query (a GET's options), each only when given

    def url(self, a: dict) -> str:
        q = urlencode({k: a[k] for k in self.query if a.get(k) is not None})
        return self.path.format(**a) + (f"?{q}" if q else "")


Handlers = dict[tuple[str, str], Callable[["web.Request"], Awaitable["web.StreamResponse"]]]  # (path, method) -> handler
Ctx = TypeVar("Ctx")  # what a machine's factories need


def mount_names(table: Sequence[Route], kind: str) -> tuple[str, ...]:
    """The mount factories a server of this kind needs, in the table's order, each once."""
    return tuple(dict.fromkeys(r.mount for r in table if kind in r.kinds and r.mount))


def rows(table: Sequence[Route], kind: str, mount: str) -> tuple[Route, ...]:
    """The rows a server of this kind serves through one mount, in the table's order; their `methods` are what the server registers."""
    return tuple(r for r in table if kind in r.kinds and r.mount == mount)


def serve_table(
    app: web.Application,
    table: Sequence[Route],
    kind: str,
    ctx: Ctx,
    factories: Mapping[str, Callable[[Ctx], Handlers]],
    static: Mapping[str, Callable[[Ctx], object]] | None = None,
) -> None:
    """Every mount the table names for `kind` put on `app`. A factory gives the handlers of its rows: a method the table declares needs
    its handler, and a handler the table does not name is an error. `static`: mounts of folders, which register themselves (their files
    are not rows: the rows name the prefix's routes)."""
    adders = {"GET": app.router.add_get, "POST": app.router.add_post}
    for name in mount_names(table, kind):
        if static is not None and name in static:
            static[name](ctx)
            continue
        handlers: Mapping[tuple[str, str], Any] = factories[name](ctx)
        want = [(r.path, m) for r in rows(table, kind, name) for m in r.methods]
        if set(want) != set(handlers):
            raise RuntimeError(f"mount {name!r}: the table declares {want}, the mount gives {sorted(handlers)}")
        for path, method in want:
            adders[method](path, handlers[(path, method)])
