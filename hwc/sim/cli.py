"""`hwc new` and `hwc sim` (hwc.cli registers them)."""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

from hwc.project import ConfigError


def _failed(e: ConfigError) -> int:
    print("\n".join(p.text(e.file) for p in e.problems))
    return 1


def cmd_new(a: argparse.Namespace) -> int:
    from hwc.sim.new import new  # imported here: it pulls in mujoco

    try:
        ok, lines = new(a.name, Path(a.source), root=Path(a.dir) if a.dir else None, port=a.port, like=Path(a.like) if a.like else None, rev=a.rev,
                        accept=a.accept)
    except ConfigError as e:
        return _failed(e)
    print("\n".join(lines))
    return 0 if ok else 1


def cmd_sim(a: argparse.Namespace) -> int:
    from hwc.sim.serve import serve

    try:
        serve(Path(a.path or "."), port=a.port, bind=a.bind, state_dir=Path(a.state_dir) if a.state_dir else None, check=a.check)
    except ConfigError as e:
        return _failed(e)
    return 0


def register(sub: Any) -> None:
    p = sub.add_parser("new", help="a machine folder from a design export or an MJCF / URDF (run again to re-import)")
    p.add_argument("name")
    p.add_argument("--from", dest="source", required=True, metavar="FILE")
    p.add_argument("--dir", help="default: ./<name>")
    p.add_argument("--port", type=int, default=8790)
    p.add_argument("--like", metavar="DIR", help="another machine's folder: take its hosts and allowed addresses")
    p.add_argument("--rev", help="the hwc commit to pin (default: this one)")
    p.add_argument("--accept", action="store_true", help="a design without joints: take the ones suggested from its round parts")
    p.set_defaults(fn=cmd_new)
    p = sub.add_parser("sim", help="serve a machine that has nothing special (hwc.json `sim`)")
    p.add_argument("path", nargs="?")
    p.add_argument("--port", type=int)
    p.add_argument("--bind", metavar="IP", help="default 127.0.0.1")
    p.add_argument("--state-dir")
    p.add_argument("--check", action="store_true", help="build the session and exit")
    p.set_defaults(fn=cmd_sim)
