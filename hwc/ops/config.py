"""`hwc.ops/1`: the one declarative file of a project's operations, `deploy/ops.json`, and where it is found.

    {"schema": "hwc.ops/1", "project": "arm-lab", "slug": "arm", "env_prefix": "ARM",
     "hosts": {"main": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2", "role": "primary"}},
     "services": {"dev": {"host": "local", "port": 8710, "bind": "loopback"},
                  "sim": {"host": "main", "port": 8730, "bind": "tailnet", "label": "com.example.sim"}}}

Required: schema, project, slug, hosts, services. Optional: env_prefix (default: the slug upper-cased), repo, checkout_rel, state_dir,
deploy_dir, output_dir, launchd_prefix, jobs, allow, and the sections assets, compute, backup, cloud, pipelines (the layers that read them
check their insides). An unknown key is a problem, so a typo is not silently ignored; the contract only grows.

`accept` names the older schemas a consumer still reads while it moves to this one (a table of hosts, services, jobs and allow): they need
neither project nor slug and are checked no further than being objects, as that table's own reader always did.

Problems come back as `Problem(where, message, fix)` (hwc.schemas); `load_ops` raises ConfigError (hwc.project) carrying them.
Stdlib only, nothing created at import."""

from __future__ import annotations

import ipaddress
import json
import os
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, cast

from hwc.ops import ENV_FILE, FILE, SCHEMA
from hwc.project import ConfigError
from hwc.schemas import Problem

REQUIRED = ("schema", "project", "slug", "hosts", "services")
STR_KEYS = ("project", "slug", "env_prefix", "repo", "checkout_rel", "state_dir", "deploy_dir", "output_dir", "launchd_prefix")
MAP_KEYS = ("jobs", "allow", "assets", "compute", "backup", "cloud", "pipelines")
HOST_KEYS: dict[str, type] = {"ip": str, "ssh": str, "role": str, "lane_slots_cap": int, "nice": int}
SERVICE_KEYS: dict[str, type] = {
    "host": str, "port": int, "bind": str, "label": str, "page": str, "probe": str, "state_subdir": str, "not_ahead_of": str, "post_deploy": str,
}  # fmt: skip
BINDS = ("loopback", "tailnet")
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PREFIX = re.compile(r"^[A-Z][A-Z0-9_]*$")


Obj = dict[str, Any]


def _obj(v: Any) -> Obj | None:
    """`v` as an object (a dict), or None: the one place a loaded JSON value is narrowed."""
    return cast(Obj, v) if isinstance(v, dict) else None


def _typed(where: str, doc: Obj, keys: dict[str, type], required: Sequence[str]) -> list[Problem]:
    """Each key of `doc` is one of `keys`, with its type; every `required` one is there."""

    def at(k: str) -> str:
        return f"{where}.{k}" if where else k

    out = [Problem(at(k), "required key is missing", f'add "{k}": …') for k in required if k not in doc]
    for k, v in doc.items():
        want = keys.get(k)
        if want is None:
            out.append(Problem(at(k), f"unknown key (known: {', '.join(keys)})", "fix the name, or drop the key"))
        elif type(v) is not want:  # (a bool is an int: `type is`)
            out.append(Problem(at(k), f"{type(v).__name__} {v!r}, expected {want.__name__}", f'"{k}": …'))
    return out


def _ip(where: str, value: Any, fix: str) -> list[Problem]:
    try:
        ipaddress.ip_address(value)
    except (ValueError, TypeError):
        return [Problem(where, f"{value!r} is not an IP address", fix)]
    return []


def _hosts(hosts: Obj | None) -> list[Problem]:
    if not hosts:
        return [Problem("hosts", "must be a non-empty object of name -> {ip, ssh}", '"hosts": {"main": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2"}}')]
    out: list[Problem] = []
    for name, raw in hosts.items():
        if (h := _obj(raw)) is None:
            out.append(Problem(f"hosts.{name}", "must be an object {ip, ssh}", f'"{name}": {{"ip": "100.64.0.2", "ssh": "me@100.64.0.2"}}'))
            continue
        out += _typed(f"hosts.{name}", h, HOST_KEYS, ("ip", "ssh"))
        if isinstance(h.get("ip"), str):
            out += _ip(f"hosts.{name}.ip", h["ip"], '"ip": "100.64.0.2"')
    return out


def _service(name: str, s: Obj, hosts: Obj, services: Obj, ports: dict[int, str]) -> list[Problem]:
    """The cross checks of one service: its port is a free port, its bind and host are ones the table has."""
    where = f"services.{name}"
    out: list[Problem] = []
    port, bind, host, ahead = s.get("port"), s.get("bind"), s.get("host"), s.get("not_ahead_of")
    if type(port) is int:
        if not 0 < port < 65536:
            out.append(Problem(f"{where}.port", f"{port} is not a port (1-65535)"))
        elif port in ports:
            out.append(Problem(f"{where}.port", f"port {port} is also {ports[port]!r}'s", "one port, one service"))
        ports.setdefault(port, name)
    if isinstance(bind, str) and bind not in BINDS:
        out.append(Problem(f"{where}.bind", f"{bind!r}, expected one of {', '.join(BINDS)}", '"bind": "loopback"'))
    if isinstance(host, str) and host != "local" and host not in hosts:
        out.append(Problem(f"{where}.host", f"{host!r} is not a host (have: local, {', '.join(hosts)})", '"host": "local"'))
    if host == "local" and bind == "tailnet":
        out.append(Problem(where, "a service on 'local' has no tailnet ip, so bind 'tailnet' is impossible", '"bind": "loopback"'))
    if isinstance(ahead, str) and ahead not in services:
        out.append(Problem(f"{where}.not_ahead_of", f"{ahead!r} is not a service (have: {', '.join(services)})"))
    return out


def _services(services: Obj | None, hosts: Obj | None) -> list[Problem]:
    if services is None:
        return [Problem("services", "must be an object of name -> {host, port, bind}", '"services": {"dev": {"host": "local", "port": 8710, "bind": "loopback"}}')]
    out: list[Problem] = []
    ports: dict[int, str] = {}
    for name, raw in services.items():
        if (s := _obj(raw)) is None:
            out.append(Problem(f"services.{name}", "must be an object {host, port, bind}"))
            continue
        out += _typed(f"services.{name}", s, SERVICE_KEYS, ("host", "port", "bind")) + _service(name, s, hosts or {}, services, ports)
    return out


def check_ops(doc: Any, accept: Sequence[str] = ()) -> list[Problem]:
    """Every problem of an ops table (empty: well formed). `accept`: older schema names read as the minimal table (see the module doc)."""
    if (d := _obj(doc)) is None:
        return [Problem("", f"the file is {type(doc).__name__}, expected an object", f'{{"schema": "{SCHEMA}", …}}')]
    schema = d.get("schema")
    if schema != SCHEMA and schema not in accept:
        want = " or ".join(repr(s) for s in (SCHEMA, *accept))
        return [Problem("schema", f"{schema!r}, expected {want}", f'"schema": "{SCHEMA}"')]
    if schema != SCHEMA:  # an older table: the sections are objects, nothing more (its own reader asks for what it needs)
        return [Problem(k, f"{type(d[k]).__name__}, expected an object", f'"{k}": {{…}}') for k in ("hosts", "services", "jobs", "allow") if k in d and _obj(d[k]) is None]
    out: list[Problem] = []
    keys: dict[str, type] = {"schema": str, **dict.fromkeys(STR_KEYS, str), **dict.fromkeys(MAP_KEYS, dict)}
    top = {k: v for k, v in d.items() if k not in ("hosts", "services")}  # (these two are checked below, in their own terms)
    out += _typed("", top, keys, [k for k in REQUIRED if k not in ("hosts", "services")])
    if isinstance(d.get("slug"), str) and not SLUG.match(d["slug"]):
        out.append(Problem("slug", f"{d['slug']!r} is not a slug (lower case letters, digits, '-')", '"slug": "arm"'))
    if isinstance(d.get("env_prefix"), str) and not PREFIX.match(d["env_prefix"]):
        out.append(Problem("env_prefix", f"{d['env_prefix']!r} is not a prefix (upper case, digits, '_')", '"env_prefix": "ARM"'))
    for who, ip in (_obj(d.get("allow")) or {}).items():
        out += _ip(f"allow.{who}", ip, '"allow": {"laptop": "100.64.0.3"}')
    hosts = _obj(d.get("hosts"))
    return out + _hosts(hosts) + _services(_obj(d.get("services")), hosts)


def find_ops(start: Path | None = None, ops_file: Path | str | None = None, env: Mapping[str, str] | None = None) -> Path:
    """The ops file: `ops_file` if given, else $HWC_OPS_FILE, else the first `deploy/ops.json` from `start` (default: the working directory) up
    to the filesystem root. FileNotFoundError names what was tried. Never the caller's own location: a library cannot know the project."""
    env = os.environ if env is None else env
    given = ops_file or env.get(ENV_FILE)
    if given:
        return Path(given).expanduser().absolute()
    here = (start or Path.cwd()).absolute()
    for d in (here, *here.parents):
        if (d / FILE).is_file():
            return d / FILE
    raise FileNotFoundError(f"no {FILE} from {here} up, and {ENV_FILE} is not set: run in the project, or set {ENV_FILE}=<path to ops.json>")


def find_root(start: Path | None = None, ops_file: Path | str | None = None, env: Mapping[str, str] | None = None) -> Path:
    """The project's root: the directory above `deploy/` of the ops file (find_ops), or the file's own directory when it is not under a deploy/."""
    f = find_ops(start, ops_file, env)
    return f.parent.parent if f.parent.name == FILE.parent.name else f.parent


def load_ops(path: Path | str | None = None, *, accept: Sequence[str] = ()) -> dict[str, Any]:
    """The ops table of `path` (default: find_ops()), checked. ConfigError carries every problem; a file that cannot be read or is not JSON
    is one problem too."""
    f = find_ops(ops_file=path)
    try:
        doc = json.loads(f.read_text())
    except OSError as e:
        raise ConfigError(str(f), [Problem("", f"cannot read: {e.strerror}", f"create {FILE} (schema {SCHEMA})")]) from None
    except json.JSONDecodeError as e:
        raise ConfigError(str(f), [Problem("", f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}")]) from None
    if problems := check_ops(doc, accept):
        raise ConfigError(str(f), problems)
    return doc


def hwc_env(ops: Mapping[str, Any], key: str, default: str | None = None, env: Mapping[str, str] | None = None) -> str | None:
    """HWC_<key>, else <PREFIX>_<key> (the project's own, its env_prefix), else `default`: an old project keeps its variables and a new one
    needs none. Empty counts as unset."""
    env = os.environ if env is None else env
    names = [f"HWC_{key}"]
    if prefix := env_prefix(ops):
        names.append(f"{prefix}_{key}")
    return next((env[n] for n in names if env.get(n)), default)


def env_prefix(ops: Mapping[str, Any]) -> str:
    """The project's environment prefix: env_prefix, else the slug upper-cased ('' when the table has neither)."""
    return str(ops.get("env_prefix") or str(ops.get("slug", "")).upper().replace("-", "_"))
