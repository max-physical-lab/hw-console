# pyright: reportAttributeAccessIssue=false
"""`hwc new`: the folder of a machine with nothing special, from a design export or an MJCF / URDF. Run again with a newer
design it keeps hwc.json (the hand-written settings) and says which joints changed."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from importlib.metadata import distribution
from pathlib import Path
from typing import Any

import fast_simplification
import mujoco
import numpy as np

import hwc
from hwc.build import Result, build
from hwc.project import ConfigError, load_project
from hwc.schemas import Problem
from hwc.sim.design import DENSITY
from hwc.sim.model import NoJoints, compose, machine_joints

HWC_GIT = "https://github.com/max-physical-lab/hw-console"
MODELS = (".xml", ".urdf", ".mjcf")
STL_FACES = 200_000  # MuJoCo's limit of one STL


def _fail(where: str, message: str, fix: str | None = None) -> ConfigError:
    return ConfigError("hwc new", [Problem(where, message, fix)])


def _rev() -> str:
    """The hwc commit this tool is: the pin of the new machine."""
    url = json.loads(distribution("hwc").read_text("direct_url.json") or "{}")
    if commit := url.get("vcs_info", {}).get("commit_id"):
        return commit[:12]
    at = Path(hwc.__file__).resolve().parents[1]
    done = subprocess.run(["git", "-C", str(at), "rev-parse", "--short=12", "HEAD"], capture_output=True, text=True)
    if done.returncode:
        raise _fail("--rev", "cannot tell which hwc commit this is", "name it: --rev <commit>")
    return done.stdout.strip()


def _model_files(source: Path) -> list[Path]:
    """The model file and the meshes and textures it names, all under its folder."""
    spec = mujoco.MjSpec.from_file(str(source))
    root = source.parent.resolve()
    named = [(spec.meshdir, m.file) for m in spec.meshes] + [(spec.texturedir, t.file) for t in spec.textures]
    files = [source.resolve()] + [(root / (folder or "") / file).resolve() for folder, file in named if file]
    if outside := [f for f in files if not f.is_relative_to(root)]:
        raise _fail("--from", f"{outside[0]} is outside the model's folder", "put the model and its meshes in one folder")
    return sorted(set(files))


def _thin(path: Path) -> None:
    """A binary STL with more faces than MuJoCo loads is simplified in place."""
    data = path.read_bytes()
    count = int.from_bytes(data[80:84], "little")
    if count <= STL_FACES or len(data) != 84 + 50 * count:  # an ASCII file is left to MuJoCo to refuse
        return
    facet = np.dtype([("normal", "<f4", 3), ("v", "<f4", (3, 3)), ("extra", "<u2")])
    corners = np.frombuffer(data, facet, count, 84)["v"].reshape(-1, 3)
    found = np.unique(corners, axis=0, return_inverse=True)
    points, at = np.asarray(found[0]), np.asarray(found[1])
    made = fast_simplification.simplify(np.asarray(points, np.float64), at.reshape(-1, 3).astype(np.int32), target_count=STL_FACES * 3 // 4)
    points, faces = np.asarray(made[0]), np.asarray(made[1])
    out = np.zeros(len(faces), facet)
    out["v"] = points[faces]
    path.write_bytes(data[:80] + len(faces).to_bytes(4, "little") + out.tobytes())


def _take(source: Path, root: Path) -> dict[str, str]:
    """Copies the source into the machine's folder; -> the key of hwc.json's `sim` that names it."""
    if source.suffix == ".json":
        if source.resolve() != (root / "design.json").resolve():
            shutil.copyfile(source, root / "design.json")
        return {"design": "design.json"}
    if source.suffix not in MODELS:
        raise _fail("--from", f"{source.name}: not a design export (.json), an MJCF (.xml) or a URDF")
    for f in _model_files(source):
        to = root / "model" / f.relative_to(source.parent.resolve())
        to.parent.mkdir(parents=True, exist_ok=True)
        if f != to.resolve():
            shutil.copyfile(f, to)
        if to.suffix.lower() == ".stl":
            _thin(to)
    return {"model": f"model/{source.name}"}


def _joints(root: Path) -> dict[str, dict[str, Any]]:
    _, axes, _ = compose(load_project(root))
    return {j["name"]: j for j in machine_joints(axes)}


def _diff(old: dict[str, dict[str, Any]], new: dict[str, dict[str, Any]]) -> list[str]:
    lines = [f"joint added: {n}" for n in new if n not in old] + [f"joint removed: {n}" for n in old if n not in new]
    for name in new.keys() & old.keys():
        was, now = old[name], new[name]
        lines += [f"{name}: {k} {was[k]} -> {now[k]}" for k in ("lo", "hi", "park", "servo") if was[k] != now[k]]
    return lines or ["joints unchanged"]


def _config(name: str, sim: dict[str, str]) -> dict[str, Any]:
    return {"schema": "hwc.config/1", "id": name, "assets": "assets", "scenes": {"default": "assets/sim/robot.xml"},
            "base": {"kind": "fixed", "body": "base"}, "home": "assets/sim/home.json",
            "rate": {"frame_hz": 50, "ctrl_hz": 200}, "actuators": {"kind": "external", "spec": "assets/sim/machine.json"}, "sim": sim}


def _ops(name: str, port: int, like: Path | None) -> dict[str, Any]:
    """The machine's deploy table; `like`: another machine's folder, whose hosts, sim host and allowed addresses this one takes."""
    other = json.loads((like / "deploy" / "ops.json").read_text()) if like else {}
    hosts = {n: {**h, "sync": h.get("sync", "--no-dev")} for n, h in other.get("hosts", {}).items()}
    host = other.get("services", {}).get("sim", {}).get("host") or next(iter(hosts), "local")  # where `like`'s sim runs
    sim = {"host": host, "port": port, "bind": "tailnet" if hosts else "loopback", "label": f"com.{name}.sim",
           "page": "/control.html", "state_subdir": "sim"}  # fmt: skip
    doc: dict[str, Any] = {"schema": "hwc.ops/1", "project": name, "slug": name, "title": name.capitalize(),
                           "env_prefix": name.upper().replace("-", "_"), "state_dir": f"~/{name}-state", "deploy_dir": f"~/deploy/{name}",
                           "launchd_prefix": f"com.{name}", "hosts": hosts, "services": {"sim": sim}}  # fmt: skip
    if hosts:
        doc["allow"] = other.get("allow", {})
        doc["assets"] = {"dirs": ["assets"], "marker": "assets/robot.json", "fresh_cmd": "test -s assets/robot.json"}
        doc["deploy"] = {"check_cmd": "uv run --frozen hwc sim --check",
                         "ship": {"paths": ["."], "pack_cmd": 'UV_PROJECT_ENVIRONMENT="$SHIP_REPO/.venv" uv run --frozen hwc build'}}  # fmt: skip
    return doc


def _pyproject(name: str, rev: str) -> str:
    return (f'[project]\nname = "{name}"\nversion = "0.1.0"\nrequires-python = ">=3.13"\ndependencies = ["hwc"]\n\n'
            f'[tool.uv.sources]\nhwc = {{ git = "{HWC_GIT}", rev = "{rev}" }}\n')  # fmt: skip


def _create(root: Path, name: str, source: Path, port: int, like: Path | None, rev: str | None) -> None:
    root.mkdir(parents=True, exist_ok=True)
    sim = _take(source, root)
    (root / "hwc.json").write_text(json.dumps(_config(name, sim), indent=1) + "\n")
    (root / "deploy").mkdir(exist_ok=True)
    (root / "deploy" / "ops.json").write_text(json.dumps(_ops(name, port, like), indent=1) + "\n")
    (root / "pyproject.toml").write_text(_pyproject(name, rev or _rev()))
    (root / ".gitignore").write_text("assets/\n.venv/\n")
    if not (root / ".git").exists():
        subprocess.run(["git", "init", "-q", str(root)], check=True)


def _report(root: Path, built: Result) -> list[str]:
    facts = json.loads((load_project(root).assets / "sim" / "machine.json").read_text())
    lines = [f"{j['name']:<16} {'mm ' if j['slides'] else 'deg'} {_range(j):<14} {j['servo']}{'  (assumed)' if j['assumed'] else ''}" for j in facts["joints"]]
    lines.append(f"mass {facts['mass_kg']:.2f} kg" if "mass_kg" in facts else "mass: the model's own")
    if guessed := facts.get("guessed_mass"):
        lines.append(f"no mass in the design, weighed as {DENSITY} g/cm3: {len(guessed)} parts ({', '.join(guessed[:8])}{', ...' if len(guessed) > 8 else ''})")
    if loops := facts.get("loops"):
        lines.append(f"closed {loops['count']} loops: {loops['residual_mm']:.3f} mm open at home under gravity, {loops['realtime']:.0f}x real time; "
                     f"{len(facts['passive'])} joints follow (drag the motors' side of a loop; the parts the loops carry do not drag)")
        if loops["assumed_limits"]:
            lines.append(f"{loops['assumed_limits']} motors have no limits in the design: 60 deg either side of home assumed (sim.joints.<name>.limits)")
    elif facts["passive"]:
        lines.append(f"no motor found (held or geared): {', '.join(facts['passive'])}")
    if facts["note"]:
        lines.append(facts["note"])
    return lines + [p.text() for p in built.errors]


def _range(j: dict[str, Any]) -> str:
    if j["hi"] - j["lo"] > 1e4:
        return "turns freely"
    k = 1.0 if j["slides"] else 57.29578
    return f"{j['lo'] * k:.0f} .. {j['hi'] * k:.0f}"


def _built(root: Path, accept: bool) -> tuple[Result, list[str]]:
    """Builds the folder; with `accept`, a design without joints takes the suggested ones into hwc.json first."""
    try:
        return build(load_project(root)), []
    except NoJoints as e:
        if not (accept and e.suggested):
            raise
        config = json.loads((root / "hwc.json").read_text())
        config["sim"]["joints"] = e.suggested
        (root / "hwc.json").write_text(json.dumps(config, indent=1) + "\n")
        said = [f"accepted {n}: parts {t['parts']}, axis {t['axis']} (no limits yet: add them in hwc.json)" for n, t in e.suggested.items()]
        return build(load_project(root)), said


def _fresh(root: Path, name: str, source: Path, port: int, like: Path | None, rev: str | None, accept: bool) -> tuple[Result, list[str]]:
    """Makes and builds the folder beside `root` and moves it there only when it built: a failure leaves nothing behind."""
    with tempfile.TemporaryDirectory(dir=root.parent, prefix=f".{root.name}.") as tmp:
        work = Path(tmp) / root.name
        _create(work, name, source, port, like, rev)
        lines = [f"made {root}"]
        if like and subprocess.run(["uv", "lock", "-q"], cwd=work).returncode:  # the host installs from it
            lines.append("uv lock failed: run it before the first deploy")
        try:
            built, said = _built(work, accept)
        except NoJoints:  # the folder is where the joints get written: keep it
            _keep(work, root)
            raise
        lines += said
        if built.ok:
            _keep(work, root)
    return built, lines


def _keep(work: Path, root: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    for item in work.iterdir():
        shutil.move(item, root / item.name)


def new(name: str, source: Path, *, root: Path | None = None, port: int = 8790, like: Path | None = None, rev: str | None = None,
        accept: bool = False) -> tuple[bool, list[str]]:
    """-> (built, the lines to print)."""
    if not re.fullmatch(r"[a-z][a-z0-9-]*", name):
        raise _fail("name", f"{name!r}: lower-case letters, digits and '-'")
    if not source.is_file():
        raise _fail("--from", f"{source} is no file")
    root = (root or Path(name)).resolve()
    if (root / "hwc.json").is_file():
        try:
            old = _joints(root)
        except ConfigError:  # a machine still waiting for its joints
            old = {}
        _take(source.resolve(), root)
        built, said = _built(root, accept)
        lines = said + _diff(old, _joints(root))
    else:
        built, lines = _fresh(root, name, source.resolve(), port, like, rev, accept)
    if built.ok:
        service = json.loads((root / "deploy" / "ops.json").read_text())["services"]["sim"]
        lines += _report(root, built) + ["", f"try it: uv run hwc sim {root}    (http://127.0.0.1:{service['port']}/)"]
        if service["host"] != "local":
            lines.append(f"put it on {service['host']}: git add -A && git commit -m import && uv run hwc ops deploy --prepare-only main && uv run hwc ops deploy sim main")
    else:
        lines += [p.text() for p in built.errors]
    return built.ok, lines
