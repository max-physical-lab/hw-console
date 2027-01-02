"""`hwc ops <action>`: the operations toolbox from the command line. `check` validates a project's ops.json; `url`, `port`, `bind`, `ssh`,
`state`, `table` answer questions over it (hwc/ops/endpoints.py), the way shell tools ask them; `gate` asks the deploy gate
(hwc/ops/deploygate.py) whether a service may be restarted now. Exit 0 = ok, 1 = problems, 2 = bad usage
or an unknown name (the message on stderr)."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from hwc.ops import SCHEMA, SH, deploygate, endpoints
from hwc.ops.config import check_ops, find_ops, find_root, load_ops
from hwc.project import ConfigError

# the shell tools behind `hwc ops <name> ...` (hwc/ops/sh/): each is run with the project's table in HWC_OPS_FILE and HWC_OPS_SH set
SHELL_TOOLS = {"deploy": "deploy.sh", "install": "install.sh", "backup": "backup.sh", "prune": "prune-deploys.sh", "harvest": "harvest-assets.sh", "host": "service-host.sh", "crash": "crashreport.sh", "remove": "remove.sh"}
USAGE = "hwc ops check [FILE] [--json] | url SERVICE | port SERVICE | bind SERVICE | ssh HOST | state | table | gate SERVICE [--url U] [--force-human REASON] | deploy|install|backup|prune|harvest|host|crash ARGS | remove NAME   (FILE: --file, $HWC_OPS_FILE, else deploy/ops.json upward)"


def run(argv: list[str], ops: Mapping[str, Any], root: Path, prefix: str | None = None, usage: str = USAGE) -> int:
    """Answer one question over a loaded table: `url sim`, `port sim`, `bind sim`, `ssh felix`, `state`, `table`. The answer on stdout; a
    missing name or a bad table on stderr with exit 2. A consumer's own entry point (a project's `python -m core.paths`) calls this with
    its own `usage` line; `state` reads the table for nothing but its `output_dir`, so an entry point may answer it with `{}`."""
    try:
        match argv:
            case ["url", s]:
                print(endpoints.url(ops, s))
            case ["port", s]:
                print(endpoints.port(ops, s))
            case ["bind", s]:
                print(endpoints.bind_addr(ops, s))
            case ["ssh", h]:
                print(endpoints.ssh(ops, h))
            case ["state"]:
                print(endpoints.state_dir(ops, root, prefix))
            case ["table"]:
                print(endpoints.table(ops))
            case _:
                print(usage, file=sys.stderr)
                return 2
    except (KeyError, OSError, ValueError) as e:
        print(e.args[0] if isinstance(e, KeyError) else e, file=sys.stderr)
        return 2
    return 0


def shell(name: str, args: list[str]) -> int:
    """Run one of the shell tools (SHELL_TOOLS) over the project's table; the tool's exit status is this command's (exec: nothing of ours stays)."""
    beside = Path(args[0], "deploy", "ops.json") if name == "remove" and args else None  # `remove NAME` from the folder above it
    try:
        table = beside.resolve() if beside and beside.is_file() else find_ops()
    except FileNotFoundError as e:
        print(e, file=sys.stderr)
        return 2
    os.execve("/bin/sh", ["sh", str(SH / SHELL_TOOLS[name]), *args], {**os.environ, "HWC_OPS_FILE": str(table), "HWC_OPS_SH": str(SH)})


def cmd_ops(a: argparse.Namespace) -> int:
    if a.rest[:1] == ["check"]:
        return check(a.rest[1:], a.file, a.json)
    try:
        ops = load_ops(a.file)
        root = find_root(ops_file=a.file)
    except (ConfigError, FileNotFoundError) as e:
        print(e, file=sys.stderr)
        return 2
    if a.rest[:1] == ["gate"]:  # the deploy gate is this command's (a consumer's entry adds its own rules); its options ride on this parser
        return deploygate.main(a.rest[1:] + (["--url", a.url] if a.url else []) + (["--force-human", a.force_human] if a.force_human is not None else []), ops)
    return run(a.rest, ops, root)


def check(rest: list[str], file: str | None, as_json: bool) -> int:
    """Validate an ops file: every problem with where, what and a fix; exit 1 when there are any."""
    try:
        path = find_ops(ops_file=file or (rest[0] if rest else None))
        doc = json.loads(path.read_text())
    except (OSError, ValueError) as e:  # (FileNotFoundError is an OSError, a JSONDecodeError a ValueError)
        print(e, file=sys.stderr)
        return 2
    problems = check_ops(doc)
    if as_json:
        print(json.dumps({"ok": not problems, "file": str(path), "schema": SCHEMA, "errors": [p.dict() for p in problems]}, indent=2))
    else:
        print("\n".join([p.text(str(path)) for p in problems] + [f"{'FAILED' if problems else 'OK'}: {path}, {len(problems)} problems"]))
    return 1 if problems else 0


def register(sub: Any) -> None:
    """Add `ops` to hwc's subparsers (hwc/cli.py)."""
    p = sub.add_parser("ops", help="a project's operations file (deploy/ops.json): check it, ask it where services listen and where state lives")
    p.add_argument("rest", nargs="*", metavar="ACTION", help=USAGE)
    p.add_argument("--file", metavar="OPS.json", help="the ops file (default: $HWC_OPS_FILE, else deploy/ops.json from the current directory up)")
    p.add_argument("--json", action="store_true", help="check: one JSON object on stdout")
    p.add_argument("--url", metavar="URL", help="gate: the owner's address (default: the table's `real`)")
    p.add_argument("--force-human", metavar="REASON", help="gate: a person at the machine overrides a refusal (logged)")
    p.set_defaults(fn=cmd_ops)
