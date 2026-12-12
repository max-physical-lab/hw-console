"""The deploy gate: may this service be (re)started now? A deploy script asks it before staging and again before the switch, an installer
before it (re)loads a unit. One gate, one form:

    hwc ops gate <service> [--url U] [--force-human REASON]       (a consumer's own wrapper adds rules: `main(..., extra_rules=...)`)
    exit 0 ok | 2 refused; stdout: one JSON line {svc, ok, code, msg}

A restart is safe in any power state: the hub stops the drives on SIGTERM, the device stops them itself shortly after its link goes quiet
(a hung or killed owner), and a released machine holds where it is. So the owner service (`real`) is refused only when its /api/deploy
says `energized` is true (hwc/serve/deployinfo.py, the one predicate): the drives are on, a session is in use, and a restart would end
it under whoever runs it. So is a machine with its drives off that a client drove within its `claim` window (the `claim` fact: who, `idle_s`
since its last taken command, `ttl_s` it is held for; a multi-step bench flow has gaps between commands, #14); a person overrides that with `--force-human` and the reason, which the deploy log keeps. A power state that is
not known (an owner that does not answer, a launchd query that fails, an answer without `energized`) passes, named by its code in the
log: it was a person's gate once, and it blocked deploys with the motor power off. The names come from the ops table (services with a
launchd `label`); a name with no rule is refused (`no_rule`), never a KeyError. stdlib only."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from typing import Any, cast

from hwc.ops import endpoints

OK, REFUSED = 0, 2
PID, NOT_LOADED, QUERY_FAILED = "pid", "not_loaded", "query_failed"
LabelState = tuple[str, int | None]  # (PID, its pid) | (NOT_LOADED, None) | (QUERY_FAILED, None)
Verdict = tuple[bool, str, str]  # (ok, code, message)
Rule = Callable[[Mapping[str, Any] | None, str, LabelState | None], Verdict]  # (the owner's /api/deploy or None, the service, launchd's answer)
SIM, OWNER = "sim", "real"  # the service with nothing physical to stop; the service that owns the device
_NOT_LOADED_RC, _NOT_LOADED_TEXT = 113, "Could not find service"  # measured: `launchctl print` of an unloaded label


def _sim(info: Mapping[str, Any] | None, svc: str, label: LabelState | None) -> Verdict:
    return True, "ok", "the simulated machine: nothing physical to stop"


def _real(info: Mapping[str, Any] | None, svc: str, label: LabelState | None) -> Verdict:
    if info is None:
        kind, pid = label or (QUERY_FAILED, None)  # (not asked: the same as a query that failed)
        if kind == PID:
            return True, "owner_unreachable", f"the owner runs (pid {pid}) but does not answer: restarted (a quiet link stops the device)"
        if kind == NOT_LOADED:
            return True, "no_owner", "no real owner is running (launchd: not loaded)"
        return True, "query_failed", "launchd did not say whether the owner runs and it does not answer: restarted (a quiet link stops the device)"
    energized = info.get("energized")  # the hub's one predicate (hwc/serve/deployinfo.py); absent: its power is not known
    power: Mapping[str, Any] = info.get("power") or {}
    state: str | None = power.get("state")
    drives: list[Any] = list(power.get("drives") or [])
    if energized is not True and (held := _claimed(info.get("claim"))):
        return False, "claimed", held
    if energized is None:
        return True, "unknown_power", f"the real machine answers without its power (state {state or '?'}): restarted (SIGTERM stops the drives)"
    if energized is False:
        return True, "ok", f"the drives are off (state {state})"
    return False, "drives_on", f"the real machine is {state or 'unknown'} (drives {drives or '?'}): release it first"


def _claimed(claim: Any) -> str | None:
    """Why the machine is in use though its drives are not on: its `claim` fact (hwc/serve/deployinfo.py) says someone last drove it `idle_s`
    ago and holds it for `ttl_s` after that (a multi-step flow leaves gaps between its commands; a connection per step leaves no lease). None:
    no claim, a lapsed one, or a malformed one (not known counts as free, like the power: a wedged fact does not block a deploy)."""
    if not isinstance(claim, Mapping):
        return None
    c = cast("Mapping[str, Any]", claim)
    idle, ttl = c.get("idle_s"), c.get("ttl_s")
    if isinstance(idle, bool) or isinstance(ttl, bool) or not isinstance(idle, (int, float)) or not isinstance(ttl, (int, float)) or idle >= ttl:
        return None
    who = c.get("who")
    return f"{who if isinstance(who, str) and who else 'a client'} drove the real machine {idle:.0f} s ago and holds it {ttl - idle:.0f} s more: wait, or --force-human with the reason"


RULES: dict[str, Rule] = {SIM: _sim, OWNER: _real}  # the built-in policy per name; the names themselves are the table's


def verdict(
    info: Mapping[str, Any] | None,
    svc: str,
    force_human: str | None,
    label: LabelState | None,
    ops: Mapping[str, Any],
    extra_rules: Mapping[str, Rule] | None = None,
) -> Verdict:
    """(ok, code, message). `info`: the owner's /api/deploy, or None if it did not answer; `label`: launchd's answer for its label
    (label_state), asked only when `info` is None; `force_human`: a person's reason to override a refusal (an empty one is not a reason)."""
    if clash := sorted(set(extra_rules or {}) & set(RULES)):
        raise ValueError(f"extra_rules {clash} name built-in rules ({', '.join(RULES)}): a consumer adds rules for its other services, it does not replace the safety rule")
    ok, code, msg = _rule(info, svc, label, ops, {**RULES, **(extra_rules or {})})
    if ok or force_human is None:
        return ok, code, msg
    if not force_human.strip():
        return False, code, f"{msg} (--force-human needs the reason, in words)"
    return True, f"forced:{code}", f"overridden by a person: {force_human.strip()} (was: {msg})"


def _rule(info: Mapping[str, Any] | None, svc: str, label: LabelState | None, ops: Mapping[str, Any], rules: Mapping[str, Rule]) -> Verdict:
    deployable = endpoints.deployable(ops)
    if svc not in deployable:
        return False, "unknown_service", f"no service {svc!r} with a launchd label in the ops table (have: {', '.join(deployable)})"
    rule = rules.get(svc)
    if rule is None:
        return False, "no_rule", f"{svc!r} has a launchd label in the ops table but no gate rule: refused"
    return rule(info, svc, label)


def fetch(url: str, timeout: float = 3.0) -> dict[str, Any] | None:
    """The owner's /api/deploy, or None if it does not answer (refused, timed out, not JSON)."""
    try:
        with urllib.request.urlopen(f"{url}/api/deploy", timeout=timeout) as r:
            doc = json.loads(r.read())
    except (OSError, ValueError, urllib.error.URLError):
        return None
    return doc if isinstance(doc, dict) else None  # pyright: ignore[reportUnknownVariableType]


def label_state(label: str) -> LabelState:
    """launchd's answer for `label` in this user's domain. PID: loaded and running (rc 0 with a `pid = N` line). NOT_LOADED: only on
    launchctl's own rc 113 with "Could not find service". QUERY_FAILED: anything else (timeout, OSError, another rc, no pid line):
    the gate cannot tell, so it refuses."""
    try:
        r = subprocess.run(["launchctl", "print", f"gui/{os.getuid()}/{label}"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return QUERY_FAILED, None
    if r.returncode == 0:
        m = re.search(r"^\s*pid = (\d+)", r.stdout, re.MULTILINE)
        return (PID, int(m.group(1))) if m else (QUERY_FAILED, None)
    if r.returncode == _NOT_LOADED_RC and _NOT_LOADED_TEXT in (r.stderr or ""):
        return NOT_LOADED, None
    return QUERY_FAILED, None


def parser(ops: Mapping[str, Any], prog: str = "hwc ops gate") -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog=prog, description="May this service be (re)started now?")
    ap.add_argument("svc", choices=endpoints.deployable(ops), help="a service with a launchd label in the ops table")
    ap.add_argument("--url", default=None, help="the owner's address (default: the table's `real`)")
    ap.add_argument("--force-human", default=None, metavar="REASON", help="a person at the machine overrides a refusal (logged)")
    return ap


def main(argv: list[str], ops: Mapping[str, Any], extra_rules: Mapping[str, Rule] | None = None, prog: str = "hwc ops gate") -> int:
    """Ask the gate: prints one JSON line, returns OK or REFUSED (a name outside the table is refused by argparse, exit 2)."""
    a = parser(ops, prog).parse_args(argv)
    info = label = None
    if a.svc != SIM:
        try:
            info = fetch(a.url or endpoints.url(ops, OWNER))
            label = label_state(str(endpoints.service(ops, OWNER)["label"])) if info is None else None
        except KeyError as e:
            print(json.dumps({"svc": a.svc, "ok": False, "code": "no_owner_service", "msg": str(e.args[0])}))
            return REFUSED
    ok, code, msg = verdict(info, a.svc, a.force_human, label, ops, extra_rules)
    print(json.dumps({"svc": a.svc, "ok": ok, "code": code, "msg": msg}))
    return OK if ok else REFUSED

