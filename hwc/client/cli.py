"""A machine's command line, generated from its verb table (hwc.serve.verbtable.VerbTable) and its HTTP routes.

Every subcommand is a row's `cli` string: its leading words are the command, its arguments the row's schema. This is the only module that
builds an argparse. Built in, sending nothing: hello, frame, watch, wait, status, verbs. The hub defaults to `dev`, never to real: a hub that
says it is real takes a lease command only when the command line says `--hub real` literally. Each command first prints a banner naming the
machine to stderr. A `lease` verb claims first (and renews while it runs); Stop never claims. A command ends with one document
(hwc.client.envelope).

A machine subclasses `Cli`: its name, table, routes and handlers, its help words, and what its frames mean."""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from typing import Any

import aiohttp

from hwc.serve.refused import Refused
from hwc.serve.verbs import Arg, Verb
from hwc.serve.verbtable import VerbTable

from . import envelope
from .api import Client, claim_for
from .argtypes import TYPES, JsonOrPairs, blob_file, bounded, params
from .brief import Brief
from .envelope import Fail
from .usage import command_words, listed, unsplit

CLAIM_NOTE = "held while this command runs: every command claims by itself, so a claim alone leaves no holder"


class Unsaid(float):
    """`--timeout`'s default, told apart from the same number said on the command line."""


class Ctx:
    """What one verb run needs: the client, the message, the command line's own timeout and wait."""

    def __init__(
        self,
        c: Any,
        msg: dict,
        timeout: float,
        wait: bool = True,
        opts: dict | None = None,
    ):
        self.c = c
        self.msg = msg
        self.timeout = timeout
        self.wait = wait
        self.opts = opts or {}


def claim_handler(x: Ctx) -> object:
    claim_for(x.c, "claim", x.timeout, "claim")
    return {"driver": x.c.you, "note": CLAIM_NOTE}


def power_handler(x: Ctx) -> None:
    x.c.power(x.msg["action"], x.timeout, **{k: v for k, v in x.msg.items() if k not in ("type", "action")})


# a list that starts with a minus (`--target -12,12,5`): argparse takes it for an option (only a lone negative number passes)
_NEG_LIST = re.compile(r"^-[\d.]+(?:[eE][-+]?\d+)?(?:,[-+\d.eE]*)+$")  # (-12,5 and -1e3,2: numbers, not an option)


def joined(argv: list[str]) -> list[str]:
    """`--opt -1,2` -> `--opt=-1,2`: a value that starts with a minus reaches its option."""
    out: list[str] = []
    for a in argv:
        if out and _NEG_LIST.match(a) and out[-1].startswith("--") and "=" not in out[-1]:
            out[-1] = f"{out[-1]}={a}"
        else:
            out.append(a)
    return out


def kind_of(hello: dict) -> tuple[str, str]:
    """(kind, device) from a hello: `machine` is "emu" or "real:<dev>"."""
    kind, _, dev = str(hello["machine"]).partition(":")
    return kind, dev or "-"


def _full(sp: argparse.ArgumentParser) -> None:
    """`--full` on every command (the epilog says it once; a command that has its own says it in its usage)."""
    with contextlib.suppress(argparse.ArgumentError):
        sp.add_argument("--full", action="store_true", help=argparse.SUPPRESS)


def out_usable(out: str) -> None:
    """`--out` is a file this process can write: its folder exists and takes it (a usage error naming the path, before the hub is asked: a local
    file is not a lost connection)."""
    if os.path.isdir(out):
        raise Fail("usage", f"--out {out}: a folder, not a file")
    folder = os.path.dirname(os.path.abspath(out))
    if not os.path.isdir(folder):
        raise Fail("usage", f"--out {out}: the folder {folder} does not exist")
    if not os.access(out if os.path.exists(out) else folder, os.W_OK):
        raise Fail("usage", f"--out {out}: not writable")


class Cli:
    prog: str  # how the command is typed, as usage lines and errors say it
    description: str = ""
    epilog: str = ""
    verbs: VerbTable
    routes: Sequence[Any] = ()  # HTTP route commands: rows with `cli`, `args`, `path`, `url(args)`, `body(args)`
    handlers: dict[str, Callable[[Ctx], object]] = {"claim": claim_handler, "power": power_handler}  # by the message's type
    arg_types: dict[str, Any] = TYPES
    arg_help: dict[str, str] = {"num": "a number"}  # what a value is (its unit), by the verb row's type
    who_env: str | None = None  # the environment variable that names the client, before the agent session's id
    who_help: str = "what a claim calls this client (shown to the pages)"
    builtin_usage: tuple[str, ...] = ("status", "watch [SECS]", "wait STATE [--timeout S]", "frame", "hello [--full]", "verbs [--full]")
    status_help: str = "the machine in brief: power, whether it moves, who holds the lease"
    wait_states: tuple[str, ...] = ("on", "off", "stopped", "fault", "idle")
    wait_help: str = "until the power state is STATE (idle: nothing moves), within --timeout"
    state_help: str = "on/off/stopped/fault: the drives' power state; idle: no motion"
    hub_help: str = "dev (default) | sim | real | emu:<port> | URL"
    brief: Brief = Brief()

    # ---- what a machine says ----
    def named_url(self, name: str) -> str:
        """The address of the hub `dev`, `sim` or `real`."""
        raise ValueError(f"--hub {name}: this machine names no such hub; give its URL")

    def client(self, url: str, timeout: float, who: str | None) -> Any:
        return Client(url, timeout, who=who)

    def banner(self, hello: dict) -> str:
        kind, dev = kind_of(hello)
        return f"[{kind.upper()} {dev}]"

    def digest(self, frame: dict, hello: dict | None, me: int | None, mine: str | None) -> dict:
        """The state of the machine as every command's document says it."""
        p = frame["host"]["power"]
        return {"t": frame["t"], "power": p["state"], "driver": frame.get("driver")}

    def hello_said(self, hello: dict, full: bool) -> dict:
        return {k: x for k, x in hello.items() if full or k != "verbs"}

    def grouped_usage(self, rows: list[dict]) -> dict:
        """`verbs`: the commands this hub takes."""
        return {"commands": [r["cli"] for r in rows if r.get("cli")] + [r.cli for r in self.routes if r.cli] + list(self.builtin_usage)}

    def about(self, row, full: bool) -> dict:
        """A command's help: its line in the listing and the row's summary at the top of its own --help."""
        return {**listed(row, full), **({"description": row.summary} if isinstance(row, Verb) else {})}

    def extra_help(self, sp: argparse.ArgumentParser, row) -> None:
        """More of a command's --help than its row says."""

    def usage_hint(self, message: str) -> str:
        """What a usage error leaves out."""
        if "unrecognized arguments: --" in message:
            return ". `<command> --help` lists a command's arguments"
        return ""

    def wait_answer(self, c, ns: argparse.Namespace) -> object:
        if not c.wait(ns.state, ns.timeout):
            raise Fail("timeout", f"not {ns.state} after {ns.timeout:g} s")
        return None

    def route_shown(self, path: str, result: object, full: bool) -> object:
        return result

    def prepared(self, c, msg: dict) -> dict:
        """The message as it is sent, where a word of the command line needs the hub to say what it means."""
        return msg

    def claim_doing(self, label: str, msg: dict) -> str:
        """What the other pages are told this client claims for."""
        return label

    def job_hint(self, job: str) -> str:
        """The command that says what became of a motion cut off."""
        return f"; `job {job}` says what became of the move"

    # ---- the parser ----
    def add_arg(self, sp: argparse.ArgumentParser, a: Arg, usage: str) -> None:
        if a.type == "params":
            sp.add_argument("params", nargs="*", metavar="k=v", default=[])
        elif a.type == "bool":
            sp.add_argument(
                f"--{a.name.replace('_', '-')}", dest=a.name, action=argparse.BooleanOptionalAction, default=None
            )
        elif a.type == "blob":  # a file's bytes, base64 in the message (the hub's max_msg bounds it)
            sp.add_argument(a.name, metavar="FILE", type=blob_file)
        elif a.type == "json":  # one JSON value, in place or read from a file, or k=v pairs: `--<name> JSON|FILE|k=v …`
            sp.add_argument(
                f"--{a.name}", dest=a.name, metavar="JSON|FILE|k=v", nargs="+", required=not a.optional, action=JsonOrPairs
            )
        else:
            kw: dict[str, Any] = (
                {"choices": a.choices()}
                if a.type == "enum"
                else {"type": bounded(self._converter(a.type), a), "help": self._arg_help(a)}
            )
            if a.default is not None:  # a verb's pre-fill (Arg.default): the CLI sends it when none is given
                kw["default"] = a.default
            flag = f"--{a.name.replace('_', '-')}"
            if a.pos:
                sp.add_argument(a.name, nargs="?" if a.optional or a.default is not None else None, **kw)
            elif (
                a.optional and f"[{flag} [" in usage
            ):  # the usage leaves the option's value out (`[--list [N]]`): alone, it sends nothing
                sp.add_argument(flag, dest=a.name, nargs="?", **kw)
            else:
                sp.add_argument(flag, dest=a.name, required=not a.optional and a.default is None, **kw)

    def _converter(self, type_: str) -> Any:
        """An argument type's converter: the machine's or hwc's; an axis number (the table's `axes`) is an integer."""
        if self.verbs.axes is not None and type_ == self.verbs.axes.name:
            return int
        return self.arg_types[type_]

    def _arg_help(self, a: Arg) -> str | None:
        """The line `--help` gives an argument: what it is, its range and its default (the verb row's own)."""
        parts = [
            self.arg_help.get(a.type, ""),
            f"{a.lo:g}..{a.hi:g}" if a.lo is not None and a.hi is not None else "",
            f"default {a.default:g}" if a.default is not None else "",
        ]
        return "; ".join(p for p in parts if p) or None

    def commands(self) -> list[tuple[list[str], Any]]:
        """Every generated command: (its words, its row). A row without `cli`, or a person's alone (gui_only), has none."""
        out: list[tuple[list[str], Any]] = [
            (command_words(v.cli), v) for v in self.verbs.rows() if v.cli and not v.gui_only
        ]
        return out + [(command_words(r.cli), r) for r in self.routes if r.cli]

    def _parser_type(self) -> type[argparse.ArgumentParser]:
        cli = self

        class AgentParser(argparse.ArgumentParser):
            """argparse whose usage error ends as the one document of a command (code `usage`), after its usage on stderr."""

            def error(self, message: str):
                self.print_usage(sys.stderr)
                envelope.emit(
                    envelope.failure(
                        self.prog.removeprefix(cli.prog).strip() or "usage",
                        "usage",
                        message + cli.usage_hint(message),
                        None,
                    )
                )
                raise SystemExit(envelope.USAGE)  # (emit exits on a failure; this is for the type checker)

        return AgentParser

    def parser(self, full: bool = False) -> argparse.ArgumentParser:
        """`full`: the command line says --full, so --help prints the long explanations too."""
        ap = self._parser_type()(prog=self.prog, description=self.description, epilog=self.epilog)
        ap.add_argument("--hub", default="dev", help=self.hub_help)
        ap.add_argument(
            "--timeout", type=float, default=Unsaid(30.0), help="s to connect, and for a command to take effect"
        )
        ap.add_argument("--who", help=self.who_help)
        sub = ap.add_subparsers(dest="cmd", required=True)
        sub.add_parser("hello", help="machine, rig, home, modes, build").add_argument(
            "--full", action="store_true", help="every key but verbs"
        )
        _full(sub.add_parser("frame"))
        watch = sub.add_parser("watch")
        watch.add_argument("secs", nargs="?", type=float, default=10.0)
        _full(watch)
        wait = sub.add_parser("wait", help=self.wait_help)
        wait.add_argument("state", choices=self.wait_states, help=self.state_help)
        wait.add_argument(
            "--timeout",
            type=float,
            default=argparse.SUPPRESS,
            help="s to wait (default 30; `idle` waits out a running script)",
        )
        _full(wait)
        _full(sub.add_parser("status", description=self.status_help))
        sub.add_parser(
            "verbs",
            help="what this hub takes: each command's usage line (`<command> --help`: its summary; --full: the wire rows)",
        ).add_argument(
            "--full",
            action="store_true",
            help="the hub's whole rows (type, action, lease, args, ...) as the pages read them",
        )
        groups: dict[str, Any] = {}
        for ws, row in self.commands():
            head, *rest = ws
            if rest:
                if head not in groups:
                    groups[head] = sub.add_parser(head).add_subparsers(dest="sub", required=True)
                sp = groups[head].add_parser(rest[0], **self.about(row, full))
            else:
                sp = sub.add_parser(head, **self.about(row, full))
            sp.set_defaults(row=row)
            for a in row.args:
                self.add_arg(sp, a, row.cli or "")
            self.extra_help(sp, row)
            for o in (
                row.client_opts if isinstance(row, Verb) else ()
            ):  # (the client's own, never in the message: the row names them)
                kw: dict[str, Any] = (
                    {"action": "store_true"}
                    if o.kind == "flag"
                    else {"type": str if o.kind == "str" else float, "metavar": o.metavar}
                )
                sp.add_argument(f"--{o.name}", dest=o.name.replace("-", "_"), help=o.help, **kw)
            _full(sp)
        return ap

    def message(self, ns: argparse.Namespace) -> dict:
        """A verb's command line -> its message (the type, the action, the arguments given; k=v pairs at the top level)."""
        v: Verb = ns.row
        msg: dict = {"type": v.type, **({"action": v.action} if v.action else {})}
        for a in v.args:
            if a.type == "params":
                extra = params(ns.params)
                taken = {
                    "type",
                    "action",
                    *(x.name for x in v.args),
                }  # (a pair names a parameter, never a field the verb row has)
                if clash := sorted(taken & extra.keys()):
                    raise ValueError(f"k=v {', '.join(clash)}: that is the verb's own field, not a parameter")
                msg.update(extra)
            elif (
                vars(ns).get(a.name) is not None
            ):  # argparse's dests are the args' names (computed), an unset one is None; vars: a namespace is a dict of its dests
                msg[a.name] = vars(ns)[a.name]
        return self.verbs.with_value_defaults(v, msg)  # the page fills the same defaults (one source: the verb row)

    def hub_url(self, hub: str) -> str:
        if hub in ("dev", "sim", "real"):
            return self.named_url(hub)
        if hub.startswith("emu:"):
            return f"http://127.0.0.1:{int(hub[4:])}"
        if hub.startswith(("http://", "https://")):
            return hub
        raise ValueError(f"--hub {hub!r}: dev | sim | real | emu:<port> | URL")

    # ---- one command ----
    def _route(self, url: str, r, ns: argparse.Namespace, timeout: float) -> None:
        a = {x.name: vars(ns).get(x.name) for x in r.args}  # argparse's dests are computed names: unset ones are None
        if (dest := a.get("out")) is not None:
            out_usable(str(dest))
        body = r.body(a)
        req = urllib.request.Request(
            url.rstrip("/") + r.url(a),
            method="GET" if body is None else "POST",
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
        except urllib.error.HTTPError as e:  # a route's refusal says why in its body ({error, message})
            try:
                why = json.loads(e.read()).get("message")
            except (ValueError, AttributeError):
                why = None
            raise Fail("refused", why or str(e)) from e
        if (out := a.get("out")) is not None:
            try:
                with open(out, "wb") as f:
                    f.write(data)
            except OSError as e:  # (a disk that took no more: the file is the local side's, not the hub's)
                raise Fail("failed", f"--out {out}: {e.strerror or e}") from e
            envelope.emit(envelope.success(self._label(ns, r), {"written": out, "bytes": len(data)}, None))
        else:
            try:
                result: object = json.loads(data)
            except ValueError:  # (a route that answers text)
                result = {"text": data.decode(errors="replace")}
            shown = self.route_shown(r.path, result, bool(vars(ns).get("full")))
            envelope.emit(envelope.success(self._label(ns, r), shown, None))

    def _verb(self, c, msg: dict, timeout: float, wait: bool = True, opts: dict | None = None) -> object:
        """Run one verb; what it returns is `result` of the command's document (None: its effect is in the state). A verb with no handler is
        sent as it is."""
        msg = self.prepared(c, msg)
        if (handler := self.handlers.get(msg["type"])) is not None:
            return handler(Ctx(c, msg, timeout, wait, opts))
        c.command(msg)
        return None

    def _builtin(self, c, ns: argparse.Namespace) -> object:
        """hello, frame and verbs print the hub's own document (a wire dump, nothing to wrap); status, watch and wait end as every command does."""
        if ns.cmd == "hello":
            print(json.dumps(self.hello_said(c.hello(), ns.full)))
        elif ns.cmd == "frame":
            print(json.dumps(c.frame()))
        elif ns.cmd == "verbs":
            rows = c.hello().get("verbs") or self.verbs.hello_verbs(kind_of(c.hello())[0])
            print(
                json.dumps(rows if ns.full else {"state": self._state(c), **self.grouped_usage(rows)}, indent=1)
            )  # (the state: no `status` needed first)
        elif ns.cmd == "watch":
            end = time.monotonic() + ns.secs
            while time.monotonic() < end:
                print(
                    json.dumps(self.digest(c.frame(fresh=True), self._hello(c), None, c.who)), flush=True
                )  # (one digest a second: the same keys `status` and every command's state say)
                time.sleep(1.0)
        elif ns.cmd == "wait":
            return self.wait_answer(c, ns)
        return None

    def _label(self, ns: argparse.Namespace, row) -> str:
        """The verb's name in the document: its command words (`power enable`, `mode`), or the built-in's."""
        if row is not None and row.cli:
            return " ".join(command_words(row.cli))
        return ns.cmd

    def _hello(self, c) -> dict | None:
        """The hub's hello (the client caches it): what a digest is read against; None before one."""
        try:
            return c.hello()
        except ConnectionError:
            return None

    def _state(self, c) -> dict | None:
        """The digest of the machine as the command left it: a fresh frame, or the latest when none comes, or None with no connection."""
        if c is None:
            return None
        try:
            return self.digest(c.frame(fresh=True, timeout=2.0), self._hello(c), c.you, c.who)
        except (
            KeyboardInterrupt
        ):  # (a second Ctrl-C while the failed document is being made: the document without the state, not a traceback)
            return None
        except (TimeoutError, RuntimeError, ConnectionError, KeyError):
            try:
                return self.digest(c.frame(timeout=0.1), self._hello(c), c.you, c.who)
            except (TimeoutError, RuntimeError, ConnectionError, KeyError):
                return None

    def _run(self, c, ns: argparse.Namespace, row, msg: dict | None, label: str) -> None:
        """One command on a connected client: the claim a lease verb needs, the verb, and its document."""
        print(self.banner(c.hello()), file=sys.stderr, flush=True)
        if msg is None or not isinstance(row, Verb):
            result = self._builtin(c, ns)
            if ns.cmd not in ("hello", "frame", "verbs"):
                envelope.emit(envelope.success(label, result, self._state(c)))
            return
        kind = kind_of(c.hello())[0]
        if why := self.verbs.allowed(row, kind):
            raise Fail("refused", why)
        if row.lease == "lease":
            if kind == "real" and ns.hub != "real":  # (the default is dev: only a literal `--hub real` says real)
                raise Fail("refused", "this hub is the real machine: say `--hub real` to command it")
            if msg["type"] != "claim" and not (self.verbs.unled(msg) and not (c.frame().get("lease") or {}).get("ttl")):
                claim_for(c, msg["type"], min(ns.timeout, 5.0), self.claim_doing(label, msg))
        result = self._verb(c, msg, ns.timeout, wait=not vars(ns).get("no_wait", False), opts=vars(ns))
        envelope.emit(envelope.success(label, result, self._state(c)))

    def failure_doc(self, label: str, e: BaseException, c) -> dict:
        """The failed document of an exception that ended a command (hwc.client.envelope says which code). One cut off with a motion under way
        names its job: what became of it is the hub's record to say, not this command's."""
        state = self._state(c)
        job = None if c is None else c.job
        ask = "" if job is None else self.job_hint(job)
        if isinstance(e, Fail):
            return envelope.failure(label, e.code, e.message, state, result=e.result, **e.extra)
        if isinstance(e, Refused):
            return envelope.failure(label, "refused", str(e), state, re=e.re, cause=e.code, job=e.job)
        if isinstance(e, TimeoutError):
            return envelope.failure(label, "timeout", f"{e}{ask}", state, job=job)
        if isinstance(e, KeyboardInterrupt):
            return envelope.failure(
                label,
                "interrupted",
                f"interrupted (Ctrl-C) before it ended: the lease is let go and the hub holds the machine where it is (see state){ask}",
                state,
                job=job,
            )
        if isinstance(e, (ConnectionError, RuntimeError, OSError, aiohttp.ClientError)):
            return envelope.failure(label, "connection", f"{type(e).__name__}: {e}{ask}", state, job=job)
        return envelope.failure(
            label, "internal", f"{type(e).__name__}: {e}", state
        )  # (not foreseen: still the one document, naming what it was)

    def main(self, argv=None) -> None:
        heads = {ws[0] for ws, _ in self.commands()} | {u.split()[0] for u in self.builtin_usage}
        argv = joined(unsplit(sys.argv[1:] if argv is None else list(argv), heads))
        envelope.begin(self.brief.short)
        ap = self.parser("--full" in argv)
        ns = ap.parse_args(argv)
        row = vars(ns).get("row")  # watch and wait are subcommands without a verb row
        envelope.keep_full(bool(vars(ns).get("full")))
        try:
            url = self.hub_url(ns.hub)
        except ValueError as e:
            ap.error(str(e))
        label = self._label(ns, row)
        try:
            msg = self.message(ns) if isinstance(row, Verb) else None
        except (argparse.ArgumentTypeError, ValueError) as e:
            ap.error(str(e))
        c: Any = None
        try:
            if row is not None and not isinstance(row, Verb):
                return self._route(url, row, ns, ns.timeout)
            session = os.environ.get("CLAUDE_CODE_SESSION_ID", "")[:8]
            who = ns.who or (os.environ.get(self.who_env) if self.who_env else None) or session or None
            with self.client(url, ns.timeout, who) as c:
                self._run(c, ns, row, msg, label)
        except (KeyboardInterrupt, Exception) as e:  # (whatever ends a command ends it with the one document; SystemExit passes)
            if envelope.emitted():  # (the command's document is out: a Ctrl-C or an error while the connection closes is not a second one)
                return
            envelope.emit(self.failure_doc(label, e, c))
