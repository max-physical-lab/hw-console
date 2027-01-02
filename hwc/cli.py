"""`hwc`: check, status, schema. --json prints one JSON object on stdout; exit 0 = ok, 1 = problems, 2 = bad usage."""

from __future__ import annotations

import argparse
import json
import sys
from importlib.metadata import version
from pathlib import Path
from typing import Any

from hwc import ops, parity, schemas, serve, wire
from hwc import run as runfile
from hwc.check import Report, assets_state, check_project, spec_placeholders
from hwc.ops import ops_cli
from hwc.project import ConfigError, load_project
from hwc.robot import robot_hash
from hwc.schemas import Problem
from hwc.sim import cli as sim_cli
from hwc.source import newer_than, source_hash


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
           "n_joints": len(robot["joints"]) if robot and not problems else None,
           "newer_sources": newer_than(project, project.robot_json) if state == "stale" else [], "placeholders": spec_placeholders(project),
           "errors": [p.dict() for p in problems]}
    text = [f"{k}: {v}" for k, v in doc.items() if k not in ("errors", "newer_sources", "placeholders")]
    text += [f"newer than robot.json: {f}" for f in doc["newer_sources"]]
    text += [f"placeholder  {p['spec']} ({p['file']}): {', '.join(p['items'])}" for p in doc["placeholders"]]
    _emit(doc, a.json, text + [p.text() for p in problems])
    return 0 if not problems else 1


def _args(pairs: list[str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for p in pairs:
        k, eq, v = p.partition("=")
        if not eq or not k:
            raise ConfigError("--arg", [Problem(p, "must be KEY=VALUE", "--arg n=24 --arg planner=tick")])
        try:
            out[k] = json.loads(v)
        except json.JSONDecodeError:
            out[k] = v
    return out


def cmd_parity(a: argparse.Namespace) -> int:
    try:
        if a.action == "record":
            doc = parity.record_project(load_project(a.project), _args(a.arg))
            Path(a.o).parent.mkdir(parents=True, exist_ok=True)
            Path(a.o).write_text(json.dumps(doc, indent=1) + "\n")
            print(f"{len(doc['hashes'])} keys -> {a.o}")
            return 0
        r = parity.diff(parity.load(a.a), parity.load(a.b))
    except ConfigError as e:
        return _fail(e, getattr(a, "json", False))
    _emit(r.dict(), a.json, parity.text(r, a.a, a.b))
    return 0 if r.same else 1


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


def cmd_run(a: argparse.Namespace) -> int:
    robot, bad = _load_json(a.robot) if a.robot else (None, [])
    results = {}
    for f in a.files:
        doc, problems = _load_json(f)
        results[f] = bad or problems or runfile.check(doc, robot)
    ok = not any(results.values())
    text = [p.text(f) for f, ps in results.items() for p in ps] + [f"{'OK' if ok else 'FAILED'}: {len(results)} run files{'' if robot else ' (no --robot: not checked against a robot)'}"]
    _emit({"ok": ok, "files": {f: [p.dict() for p in ps] for f, ps in results.items()}}, a.json, text)
    return 0 if ok else 1


def cmd_schema(a: argparse.Namespace) -> int:
    print(json.dumps(schemas.load(a.kind), indent=2))
    return 0


def cmd_path(a: argparse.Namespace) -> int:
    web = Path(serve.WEB)
    print({"web": web, "resolver": web / "node-resolve.mjs", "ops": ops.SH}[a.what])
    return 0


def world_friction() -> str:
    from hwc.world.mjcf import FRICTION

    return FRICTION


def cmd_world(a: argparse.Namespace) -> int:
    from hwc import world

    if a.action == "list":
        for name in world.scene_names():
            sc = world.SCENES[name]
            props = [p[0] for p in sc["props"]]
            print(f"{name:8} floor {sc['floor'][0]:8} props {len(props):2} {', '.join(props[:6])}{' …' if len(props) > 6 else ''}")
        return 0
    try:
        out = world.write_scene(a.scene, a.robot, a.out, friction=a.friction)
    except KeyError as e:
        print(f"error: {e.args[0]}", file=sys.stderr)
        return 1
    print(f"wrote {out} (+ textures in {out.parent / 'tex'})")
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["ops"] and argv[1:2] and argv[1] in ops_cli.SHELL_TOOLS:  # the shell tools take their own options: not argparse's
        return ops_cli.shell(argv[1], argv[2:])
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
    p = sub.add_parser("run", help="check hwc.run/1 run files (the replay page's recordings)")
    p.add_argument("files", nargs="+", metavar="RUN.json")
    p.add_argument("--robot", metavar="ROBOT.json", help="also check each run is of this robot: id, hash, scene, joints, base")
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_run)
    p = sub.add_parser("schema", help="print an hwc/1 JSON Schema")
    p.add_argument("kind", choices=schemas.KINDS)
    p.set_defaults(fn=cmd_schema)
    p = sub.add_parser("path", help="print where hwc's browser modules are (for tsc's paths, `node --import`)")
    p.add_argument("what", choices=["web", "resolver", "ops"], help="web: the directory importmap \"hwc/\" points at; resolver: the node resolver hook file; ops: the shell tools of hwc.ops (HWC_OPS_SH)")
    p.set_defaults(fn=cmd_path)
    p = sub.add_parser("parity", help="record per-key hashes of the consumer's parity.traj, or diff two records")
    ps = p.add_subparsers(dest="action", required=True)
    q = ps.add_parser("record", help="run parity.traj (hwc.json) and store {key: sha256}")
    q.add_argument("-o", required=True, metavar="FILE")
    q.add_argument("--project", metavar="DIR", help="project directory or hwc.json (default: the current directory)")
    q.add_argument("--arg", action="append", default=[], metavar="K=V", help="keyword argument for parity.traj (JSON value or string), recorded in the file")
    q = ps.add_parser("diff", help="exit 1 and name the first differing key")
    q.add_argument("a")
    q.add_argument("b")
    q.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_parity)
    p = sub.add_parser("world", help="the scene library: list it, or write a scene MJCF around a robot file")
    ws = p.add_subparsers(dest="action", required=True)
    ws.add_parser("list", help="the scenes: floor texture and props")
    q = ws.add_parser("write", help="SCENE ROBOT.xml OUT.xml: the scene around the robot file (path relative to OUT), textures in OUT's tex/")
    q.add_argument("scene")
    q.add_argument("robot")
    q.add_argument("out")
    q.add_argument("--friction", default=world_friction(), metavar='"S T R"', help="floor and colliding props' friction (default: %(default)s)")
    p.set_defaults(fn=cmd_world)
    sim_cli.register(sub)
    ops_cli.register(sub)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
