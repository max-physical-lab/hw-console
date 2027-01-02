"""Who listens where, and where a project keeps its state: questions over an ops table (hwc/ops/config.py), plain functions of the loaded
`ops` dict. Nothing is read from the disk here and nothing is created; the environment is a parameter (default: the process's).

The messages are the interface: a missing service or host names what the table has."""

from __future__ import annotations

import ipaddress
import os
import subprocess
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from hwc.ops.config import env_prefix

LOOPBACK = "127.0.0.1"
DEFAULT_OUTPUT = "design/out"  # where a project's state lives when no state directory variable is set: under its checkout


def state_dir(ops: Mapping[str, Any], root: Path, prefix: str | None = None, env: Mapping[str, str] | None = None) -> Path:
    """<PREFIX>_STATE_DIR (~ expanded: a launchd plist does not), else <root>/<output_dir> (default design/out). The project's own variable
    and no other: the shell tools read the same one, so the two cannot disagree. It must be absolute, or a cwd-relative state tree would
    appear. `prefix`: the project's variable prefix when the table does not carry one."""
    env = os.environ if env is None else env
    pre = prefix if prefix is not None else env_prefix(ops)
    if pre and (raw := env.get(name := f"{pre}_STATE_DIR")):
        p = Path(raw).expanduser()
        if not p.is_absolute():
            raise ValueError(f"{name}={raw!r} is not an absolute path")
        return p
    return root / str(ops.get("output_dir") or DEFAULT_OUTPUT)


def service(ops: Mapping[str, Any], name: str) -> dict[str, Any]:
    try:
        return ops["services"][name]
    except KeyError:
        raise KeyError(f"no service {name!r} in the endpoint table (have: {', '.join(ops['services'])})") from None


def deployable(ops: Mapping[str, Any]) -> tuple[str, ...]:
    """The services with a launchd label, in table order. The test is truthiness as a shell tool's jq has it: only null and false are false."""
    return tuple(n for n, s in ops["services"].items() if s.get("label") is not None and s.get("label") is not False)


def port(ops: Mapping[str, Any], name: str) -> int:
    return int(service(ops, name)["port"])


def bind_addr(ops: Mapping[str, Any], name: str) -> str:
    """What the server binds: loopback -> 127.0.0.1; tailnet -> its host's tailnet ip (so it must run on that host)."""
    s = service(ops, name)
    if s["bind"] == "loopback":
        return LOOPBACK
    if s["host"] not in ops["hosts"]:
        raise ValueError(f"service {name!r}: host {s['host']!r} has no tailnet ip, so bind 'tailnet' is impossible")
    return host_ip(ops["hosts"][s["host"]])


def host_ip(host: Mapping[str, Any]) -> str:
    """A host's tailnet ip: the table's `ip`, else the HostName this computer's ssh config gives its `ssh`, so the address of a machine is
    written in one place outside every repository. A shipped release carries it (deploy-ship.sh)."""
    if "ip" in host:
        return str(host["ip"])
    said = subprocess.run(["ssh", "-G", str(host["ssh"])], capture_output=True, text=True, check=False).stdout
    name = next((line.split()[1] for line in said.splitlines() if line.startswith("hostname ")), "")
    try:
        return str(ipaddress.ip_address(name))
    except ValueError:
        raise ValueError(f"no address for {host['ssh']!r}: give it a numeric HostName in ~/.ssh/config") from None


def url(ops: Mapping[str, Any], name: str) -> str:
    return f"http://{bind_addr(ops, name)}:{port(ops, name)}"


def allow(ops: Mapping[str, Any]) -> str:
    """The table's `allow` addresses as the spec `hwc.serve.access.Allow.parse` takes: who besides this computer reaches a server. A server
    reads it from its own release's table; no unit or wrapper passes it in the environment."""
    return " ".join(ops.get("allow", {}).values())


def ssh(ops: Mapping[str, Any], host: str) -> str:
    try:
        return str(ops["hosts"][host]["ssh"])
    except KeyError:
        raise KeyError(f"no host {host!r} in the endpoint table (have: {', '.join(ops['hosts'])})") from None


def table(ops: Mapping[str, Any]) -> str:
    rows = [f"{n:<10} {s['host']:<6} {s['bind']:<8} {url(ops, n):<30} {s.get('page', '')}" for n, s in ops["services"].items()]
    return "\n".join(rows)


__all__ = ["DEFAULT_OUTPUT", "LOOPBACK", "bind_addr", "deployable", "port", "service", "ssh", "state_dir", "table", "url"]
