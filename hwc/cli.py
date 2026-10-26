"""`hwc`: check, status, schema. --json prints one JSON object on stdout; exit 0 = ok, 1 = problems, 2 = bad usage."""

from __future__ import annotations

import argparse
import json
import sys
from importlib.metadata import version
from typing import Any

from hwc import schemas, wire
from hwc.check import Report, assets_state, check_project
from hwc.project import ConfigError, load_project
from hwc.robot import robot_hash
from hwc.schemas import Problem
from hwc.source import source_hash


def _emit(doc: dict[str, Any], as_json: bool, text: list[str]) -> None:
    print(json.dumps(doc, indent=2) if as_json else "\n".join(text))


def _fail(e: ConfigError, as_json: bool) -> int:
    _emit({"ok": False, "errors": [p.dict() | {"file": e.file} for p in e.problems]}, as_json, [p.text(e.file) for p in e.problems])
    return 1


def _load_json(path: str) -> tuple[Any, list[Problem]]:
    try:
        with open(path) as f:
            return json.load(f), []
    except OSError as e:
        return None, [Problem(path, f"cannot read: {e.strerror}")]
    except json.JSONDecodeError as e:
        return None, [Problem(path, f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}")]


def _wire_files(r: Report, project, hello_file: str | None, frame_file: str | None) -> None:
    state, problems, robot = assets_state(project)
    if robot is None or problems:
        r.errors.append(Problem("--hello/--frame", f"need a valid {project.robot_json.relative_to(project.root)} to check against (assets are {state})", "run `hwc build`"))
        return
    docs = {}
    for label, f in (("hello", hello_file), ("frame", frame_file)):
        if f:
            docs[label], bad = _load_json(f)
            r.errors += bad
    if r.errors:
        return
    if "hello" in docs and "frame" in docs:
        r.errors += wire.check(docs["hello"], docs["frame"], robot)
    elif "hello" in docs:
        r.errors += wire.check_hello(docs["hello"], robot)
    elif "frame" in docs:
        r.errors += wire.check_frame(docs["frame"], robot)
    r.summary["wire"] = {"robot_hash": robot_hash(robot), "checked": sorted(docs)}


def cmd_check(a: argparse.Namespace) -> int:
    try:
        project = load_project(a.path)
    except ConfigError as e:
        return _fail(e, a.json)
    r = check_project(project)
    if a.hello or a.frame:
        _wire_files(r, project, a.hello, a.frame)
    text = [p.text().join(("ERROR ", "")) for p in r.errors] + [p.text().join(("warn  ", "")) for p in r.warnings]
    text += [f"placeholder  {p['spec']} ({p['file']}): {', '.join(p['items'])}" for p in r.placeholders]
    text.append(f"{'OK' if r.ok else 'FAILED'}: {project.id}, {len(r.errors)} errors, {len(r.warnings)} warnings, {len(r.placeholders)} specs with placeholders")
    _emit(r.dict(), a.json, text)
    return 0 if r.ok else 1


def cmd_status(a: argparse.Namespace) -> int:
    try:
        project = load_project(a.path)
    except ConfigError as e:
        return _fail(e, a.json)
    state, problems, robot = assets_state(project)
    doc = {"ok": not problems, "id": project.id, "root": str(project.root), "hwc": version("hwc"), "base": project.base["kind"],
           "scenes": list(project.scenes), "assets": state, "source_hash": source_hash(project),
           "robot_hash": robot_hash(robot) if robot and not problems else None,
           "n_joints": len(robot["joints"]) if robot and not problems else None, "errors": [p.dict() for p in problems]}
    _emit(doc, a.json, [f"{k}: {v}" for k, v in doc.items() if k != "errors"] + [p.text() for p in problems])
    return 0 if not problems else 1


def cmd_build(a: argparse.Namespace) -> int:
    from hwc.build import build  # imported here: building pulls in mujoco, `hwc schema` should not wait for it

    try:
        project = load_project(a.path)
    except ConfigError as e:
        return _fail(e, a.json)
    r = build(project, verify=not a.no_verify)
    s = r.summary
    text = [p.text().join(("ERROR ", "")) for p in r.errors] + [p.text().join(("warn  ", "")) for p in r.warnings]
    if r.ok:
        g = s.get("fk_gate")
        text.append(f"built {project.id}: {s['parts']} parts ({s['robot_parts']} robot), {s['n_joints']} joints, {s['materials']} materials, {s['textures']} textures -> {s['assets']}")
        text.append("  " + ", ".join(f"{k} {v / 1024:.0f} KiB" for k, v in s["bytes"].items()))
        text.append(f"  fk gate: vertices {g['max_vertex_err_m']:.2e} m, poses {g['max_pose_err_m']:.2e} m (tolerance {g['tol_m']:.0e} m, {g['trials']} trials)" if g else "  fk gate: skipped (--no-verify)")
    _emit(r.dict(), a.json, text or ["FAILED"])
    return 0 if r.ok else 1


def cmd_schema(a: argparse.Namespace) -> int:
    print(json.dumps(schemas.load(a.kind), indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="hwc", description="hw-console: check a robot project, read its status, print the hwc/1 schemas.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn, help_ in (("check", cmd_check, "validate hwc.json, the MJCF scenes, the home file, specs and built assets"),
                            ("status", cmd_status, "project id, base, scenes, and whether <assets>/robot.json is fresh")):
        p = sub.add_parser(name, help=help_)
        p.add_argument("path", nargs="?", help="project directory or hwc.json (default: the current directory)")
        p.add_argument("--json", action="store_true", help="one JSON object on stdout")
        p.set_defaults(fn=fn)
        if name == "check":
            p.add_argument("--hello", metavar="FILE", help="also check a hello message (JSON file) against <assets>/robot.json")
            p.add_argument("--frame", metavar="FILE", help="also check a frame message (JSON file)")
    p = sub.add_parser("build", help="MJCF scenes -> <assets>/robot.json, model.glb, catalog.json, provenance.json")
    p.add_argument("path", nargs="?", help="project directory or hwc.json (default: the current directory)")
    p.add_argument("--json", action="store_true", help="one JSON object on stdout")
    p.add_argument("--no-verify", action="store_true", help="skip the FK gate against MuJoCo (it takes about a second)")
    p.set_defaults(fn=cmd_build)
    p = sub.add_parser("schema", help="print an hwc/1 JSON Schema")
    p.add_argument("kind", choices=schemas.KINDS)
    p.set_defaults(fn=cmd_schema)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
