"""`hwc.ops/1`: the one declarative file of a project's operations, `deploy/ops.json`, and where it is found.

    {"schema": "hwc.ops/1", "project": "arm-lab", "slug": "arm", "env_prefix": "ARM",
     "hosts": {"main": {"ip": "100.64.0.2", "ssh": "me@100.64.0.2", "role": "primary"}},
     "services": {"dev": {"host": "local", "port": 8710, "bind": "loopback"},
                  "sim": {"host": "main", "port": 8730, "bind": "tailnet", "label": "com.example.sim"}}}

Required: schema, project, slug, hosts, services. Optional: env_prefix (default: the slug upper-cased), repo, checkout_rel, state_dir,
deploy_dir, output_dir, launchd_prefix, jobs, allow, and the sections assets, deploy, backup (the shell tools of hwc/ops/sh read them) and power (hwc.serve.deployinfo's state words, and whether a released machine holds its pose), all checked here,
and compute, cloud, pipelines (the layers that read them check their insides). An unknown key is a problem, so a typo is not silently ignored; the contract only grows.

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
STR_KEYS = ("project", "title", "slug", "env_prefix", "repo", "checkout_rel", "state_dir", "deploy_dir", "output_dir", "launchd_prefix")
MAP_KEYS = ("jobs", "allow", "assets", "deploy", "power", "compute", "backup", "cloud", "pipelines")
HOST_KEYS: dict[str, type] = {"ip": str, "ssh": str, "role": str, "lane_slots_cap": int, "nice": int, "supervisor": str, "sudo": bool, "deploy_dir": str, "state_dir": str, "sync": str, "target": str}
SUPERVISORS = ("launchd", "systemd")  # hwc/ops/sh/sv-<name>.sh
SERVICE_KEYS: dict[str, type] = {
    "host": str, "port": int, "bind": str, "label": str, "page": str, "views": dict, "probe": str, "state_subdir": str, "not_ahead_of": str, "post_deploy": str,
    "units": list, "optional_units": list, "link": str, "run": str,  # units switched together, those restarted only if they ran, the release symlink's name
}  # fmt: skip
SECTIONS: dict[str, dict[str, type]] = {  # the insides of the sections the shell tools (hwc/ops/sh/) read; the others are their layers' own
    "assets": {"dirs": list, "marker": str, "fresh_cmd": str, "repair_cmd": str, "build_cmd": str, "clone_from": list},
    "deploy": {"gated": list, "gate_cmd": str, "check_cmd": str, "check_unit": bool, "estimate_cmd": str, "live_cmd": str, "build_cmd": str, "prepare_hint": str, "legacy": dict,
               "ship": dict, "files_cmd": str, "probe_cmd": str, "reboot": list},
    "backup": {"dest": str, "log_max_mb": int, "archive": dict, "alert_cmd": str, "retain": list, "volume": dict, "mirror": dict},
    "power": {"driving": list, "safe": list, "release_holds_pose": bool},  # the session's state words (hwc/serve/deployinfo.py power_words); release_holds_pose()
}
SHIP_KEYS: dict[str, type] = {"paths": list, "pack_cmd": str, "hosts": list}  # deploy.ship: pack here and send (deploy-ship.sh)
VOLUME_KEYS: dict[str, type] = {"sentinel": str}
MIRROR_KEYS: dict[str, type] = {"dest": str, "sentinel": str}  # backup.mirror: a pure backup drive (backup-mirror.sh)
ARCHIVE_KEYS: dict[str, type] = {"globs": list, "local_h": int, "index": str}
RETAIN_KEYS: dict[str, type] = {"glob": str, "older_than_days": int, "keep_newest": int, "cap_mb": int}
RETAIN_RULES = ("older_than_days", "keep_newest", "cap_mb")  # exactly one per rule (retain.sh)
BINDS = ("loopback", "tailnet")
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PREFIX = re.compile(r"^[A-Z][A-Z0-9_]*$")


Obj = dict[str, Any]


def _obj(v: Any) -> Obj | None:
    """`v` as an object (a dict), or None: the one place a loaded JSON value is narrowed."""
    return cast(Obj, v) if isinstance(v, dict) else None


def _strings(v: Any) -> bool | None:
    """None when `v` is not a list; else whether every item is a string (the one place a loaded list is narrowed)."""
    return all(isinstance(x, str) for x in cast(list[Any], v)) if isinstance(v, list) else None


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
        out += _typed(f"hosts.{name}", h, HOST_KEYS, ("ssh",))  # no `ip`: ssh's config has it (endpoints.host_ip)
        if "supervisor" in h and h["supervisor"] not in SUPERVISORS:
            out.append(Problem(f"hosts.{name}.supervisor", f"{h['supervisor']!r}, expected one of {', '.join(SUPERVISORS)}", '"supervisor": "systemd"'))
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
    for k in ("units", "optional_units"):
        if _strings(s.get(k)) is False:
            out.append(Problem(f"{where}.{k}", "must be a list of strings", f'"{k}": ["a.service"]'))
    post = s.get("post_deploy")
    if isinstance(post, str) and post not in services:
        out.append(Problem(f"{where}.post_deploy", f"{post!r} is not a service (have: {', '.join(services)})"))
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


def _retain(rules: Any) -> list[Problem]:
    """backup.retain: a list of rules, each a glob and exactly one of older_than_days, keep_newest, cap_mb (retain.sh reads them)."""
    if rules is None:
        return []
    if not isinstance(rules, list):
        return [Problem("backup.retain", "must be a list of rules", '"retain": [{"glob": "board/*", "older_than_days": 14}]')]
    out: list[Problem] = []
    for i, r in enumerate(cast(list[Any], rules)):
        where = f"backup.retain[{i}]"
        if (rule := _obj(r)) is None:
            out.append(Problem(where, f"{type(r).__name__}, expected an object", '{"glob": "board/*", "older_than_days": 14}'))
            continue
        out += _typed(where, rule, RETAIN_KEYS, ("glob",))
        if "glob" in rule and (not isinstance(rule["glob"], str) or not rule["glob"]):
            out.append(Problem(f"{where}.glob", "must be a non-empty glob under the state dir", '"glob": "runs/*"'))
        named = [k for k in RETAIN_RULES if k in rule]
        if len(named) != 1:
            out.append(Problem(where, f"names {named or 'none'} of older_than_days, keep_newest, cap_mb: exactly one", '"older_than_days": 14'))
    return out


def _sections(d: Obj) -> list[Problem]:
    """The sections the shell tools read: their keys and types (a list holds strings, `legacy` maps service -> directory name)."""
    out: list[Problem] = []
    for name, keys in SECTIONS.items():
        if (sec := _obj(d.get(name))) is None:
            continue
        out += _typed(name, sec, keys, ())
        for k in ("dirs", "clone_from", "gated", "driving", "safe", "reboot"):
            if _strings(sec.get(k)) is False:
                out.append(Problem(f"{name}.{k}", "must be a list of strings", f'"{k}": ["a", "b"]'))
        if name == "deploy" and (ship := _obj(sec.get("ship"))) is not None:
            out += _typed("deploy.ship", ship, SHIP_KEYS, ("paths",))
            if _strings(ship.get("paths")) is False:
                out.append(Problem("deploy.ship.paths", "must be a list of strings", '"paths": ["src", "deploy"]'))
        if name == "deploy" and (leg := _obj(sec.get("legacy"))) is not None:
            known = _obj(d.get("services")) or {}
            out += [Problem(f"deploy.legacy.{k}", f"{v!r}, expected a directory name", '"sim": "sim-live"') for k, v in leg.items() if not isinstance(v, str)]
            out += [Problem(f"deploy.legacy.{k}", "is not a service", "name a service of `services`") for k in leg if k not in known]
        if name == "assets" and "marker" in sec and not sec.get("dirs"):
            out.append(Problem("assets.dirs", "assets.marker is set but no directory is listed to clone or harvest", '"dirs": ["web/assets"]'))
        if name == "backup" and (arc := _obj(sec.get("archive"))) is not None:
            out += _typed("backup.archive", arc, ARCHIVE_KEYS, ())
            if _strings(arc.get("globs")) is False:
                out.append(Problem("backup.archive.globs", "must be a list of strings", '"globs": ["records/*.raw.*"]'))
        if name == "backup" and (vol := _obj(sec.get("volume"))) is not None:
            out += _typed("backup.volume", vol, VOLUME_KEYS, ("sentinel",))
        if name == "backup" and (mir := _obj(sec.get("mirror"))) is not None:
            out += _typed("backup.mirror", mir, MIRROR_KEYS, ("dest",))
        if name == "backup":
            out += _retain(sec.get("retain"))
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
    return out + _sections(d) + _hosts(hosts) + _services(_obj(d.get("services")), hosts)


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


def env_prefix(ops: Mapping[str, Any]) -> str:
    """The project's environment prefix: env_prefix, else the slug upper-cased ('' when the table has neither)."""
    return str(ops.get("env_prefix") or str(ops.get("slug", "")).upper().replace("-", "_"))


def release_holds_pose(ops: Mapping[str, Any]) -> bool:
    """Whether the machine stays where it is once its motors are released, by a command or by the device itself when its link goes quiet: the
    table's `power.release_holds_pose`. Only a literal true says so; a table that does not declare it is a machine that may fall (an arm does)."""
    return (_obj(ops.get("power")) or {}).get("release_holds_pose") is True
