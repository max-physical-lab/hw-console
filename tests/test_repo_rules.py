"""CLAUDE.md's iron rules as tests (they had no check in 2.0, and files went over).

2. Every .py/.js/.mjs file is at most 300 lines.
6. The agent page (hwc/web/agent.js and the modules it imports) takes no input and runs no IK.
7. No robot-specific words in hwc itself; no path sources in pyproject on main; generated files are not tracked.
"""

from __future__ import annotations

import re
import subprocess
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_LINES = 300
FORBIDDEN = re.compile(r"\b(stewart|cranks?|plate)\b|plate_top|\bleg_|\bleg\d|--leg", re.IGNORECASE)
MARKUP = ("OrbitControls", "<button", "<input", "<select", "<textarea")
INPUT_EVENT = r"(?:click|dblclick|contextmenu|wheel|input|(?:pointer|mouse|touch|key|drag)\w*)"
LISTENER = re.compile(rf"""addEventListener\(\s*['"]{INPUT_EVENT}['"]""")
HANDLER = re.compile(rf"""(?:\.|\s)on{INPUT_EVENT}\s*=""")  # el.onclick = f, <b onclick="...">
IK_NAMES = re.compile(r"inverseKin|solveIK|\bikSolve|\bik\(", re.IGNORECASE)
WEB = ROOT / "hwc" / "web"
PAGE_DIRS = {"control", "operator", "replay", "ui"}  # the top-level directories of the input and operator code
# the specifier of an import statement, a re-export (export … from), or a dynamic import('…') with a literal path
IMPORT = re.compile(r"""(?:^\s*import\b[^'";]*?|^\s*export\b[^'";]*?\bfrom\s*|\bimport\s*\(\s*)['"]([^'"]+)['"]""", re.M)


def tracked(*suffixes: str) -> list[str]:
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return sorted({f for f in out.splitlines() if f.endswith(suffixes) and (ROOT / f).is_file()})


def test_files_are_at_most_300_lines():
    files = tracked(".py", ".js", ".mjs")
    assert files, "git ls-files found nothing"
    over = {f: n for f in files if (n := len((ROOT / f).read_bytes().splitlines())) > MAX_LINES}
    assert not over, f"over {MAX_LINES} lines (split the module): {over}"


def test_no_robot_words_in_hwc():
    """hwc/, schema/ and the docs of the contract carry no Stewart vocabulary: tests and fixtures may."""
    hits = {}
    for f in tracked(".py", ".js", ".mjs", ".css", ".json", ".md"):
        if f.startswith(("tests/", "node_modules/", ".github/")) or f in ("package-lock.json", "uv.lock", "CLAUDE.md", "AGENTS.md"):
            continue
        for n, line in enumerate((ROOT / f).read_text().splitlines(), 1):
            if FORBIDDEN.search(line):
                hits[f"{f}:{n}"] = line.strip()[:80]
    assert not hits, f"robot-specific words in the shared toolset (use generic terms): {hits}"


def test_no_path_sources_in_pyproject():
    """A local `path = ...` source works on one machine and breaks lane boxes; consumers pin hwc by git rev."""
    cfg = tomllib.loads((ROOT / "pyproject.toml").read_text())
    sources = cfg.get("tool", {}).get("uv", {}).get("sources", {})
    paths = {k: v for k, v in sources.items() if "path" in v}
    assert not paths, f"path sources do not belong on main: {paths}"


def takes_input(text: str, *, any_listener: bool) -> list[str]:
    """What in the text takes input. any_listener: any addEventListener counts (the agent page has no use for one);
    else only one for an input event (a shared module listens for resize, webglcontextrestored, storage)."""
    found = [w for w in MARKUP if w in text]
    if "addEventListener" in text and (any_listener or LISTENER.search(text)):
        found.append("addEventListener")
    if HANDLER.search(text):
        found.append("on<event>=")
    return found


def test_input_detector_sees_input():
    """The detector itself, so the tests below cannot pass by finding nothing."""
    assert takes_input("new OrbitControls(camera, el)", any_listener=False) == ["OrbitControls"]
    assert takes_input('<input type="range">', any_listener=False) == ["<input"]
    assert takes_input('el.addEventListener("pointerdown", f)', any_listener=False) == ["addEventListener"]
    assert takes_input("el.onclick = f", any_listener=False) == ["on<event>="]
    assert takes_input("window.addEventListener('resize', f)", any_listener=True) == ["addEventListener"]
    assert takes_input("window.addEventListener('resize', f)", any_listener=False) == []
    assert IK_NAMES.search("const q = inverseKin(pose)") and not IK_NAMES.search("no IK in the page: the host sends the joints")


def test_agent_page_is_read_only():
    """hwc/web/agent.js takes no input at all; the shared modules it draws with (shared/, look/) handle no input
    event either (they listen for resize, theme and storage changes): the operator and replay pages do, in their own
    directories. No page runs IK."""
    web = ROOT / "hwc" / "web"
    assert (web / "agent.js").is_file(), "the agent page moved: update this test"
    found = takes_input((web / "agent.js").read_text(), any_listener=True)
    assert not found, f"hwc/web/agent.js takes input ({found}): the agent page stays read-only, UI goes to an operator page"
    shared = [p for p in web.rglob("*.js") if p.name != "agent.js" and p.relative_to(web).parts[0] not in PAGE_DIRS]
    assert {"boot.js", "viewer.js", "parts.js", "robot.js", "fk.js"} <= {p.name for p in shared}
    bad = {str(p.relative_to(ROOT)): found for p in shared if (found := takes_input(p.read_text(), any_listener=False))}
    assert not bad, f"input handling in modules shared with the agent page: {bad}"
    ik = {str(p.relative_to(ROOT)): m.group(0) for p in web.rglob("*.js") if (m := IK_NAMES.search(p.read_text()))}
    assert not ik, f"IK in a page module (the host solves, the page composes the FK): {ik}"
    assert not list((web / "shared" / "kin").glob("*ik*")), "an IK module in shared/kin/: pages run no IK"


def test_import_detector_sees_imports():
    """The import regex itself: statements and dynamic imports count, a default argument that reads like one does not."""
    sample = "import { a } from './a.js';\nimport * as T from 'three';\nexport { b } from '../b/c.js';\n" \
        "export function f(x = './no.js') {}\nconst m = await import('./d.js');\n"
    assert IMPORT.findall(sample) == ["./a.js", "three", "../b/c.js", "./d.js"]


def imports_of(path: Path) -> list[Path]:
    """The hwc/web files a module imports: a relative path, or hwc/… (the importmap's entry, hwc/ = hwc/web/).
    A bare package (three, three/addons/…) is the consumer's, not this tree's: left out."""
    out = []
    for spec in IMPORT.findall(path.read_text()):
        if spec.startswith("."):
            out.append((path.parent / spec).resolve())
        elif spec.startswith("hwc/"):
            out.append(WEB / spec[len("hwc/"):])
    return out


def test_agent_page_does_not_reach_the_ui_kit():
    """Everything hwc/web/agent.js imports, transitively, is outside the input and operator directories (the ui kit, the
    operator and replay pages, control/). And no module under shared/ or look/ imports from ui/."""
    agent = WEB / "agent.js"
    assert agent.is_file(), "the agent page moved: update this test"
    seen, todo = set(), [agent]
    while todo:
        p = todo.pop()
        if p in seen:
            continue
        seen.add(p)
        for t in imports_of(p):
            assert t.is_relative_to(WEB) and t.is_file(), f"{p.relative_to(ROOT)} imports {t}: not a file under hwc/web/"
            todo.append(t)
    assert len(seen) > 5, f"the walk from agent.js found {len(seen)} modules: the import detector is blind"
    reached = sorted(str(p.relative_to(WEB)) for p in seen if p.relative_to(WEB).parts[0] in PAGE_DIRS)
    assert not reached, f"the agent page reaches input/operator code: {reached}"
    for p in WEB.rglob("*.js"):
        if p.relative_to(WEB).parts[0] in {"shared", "look"}:
            hits = [str(t.relative_to(ROOT)) for t in imports_of(p) if t.is_relative_to(WEB / "ui")]
            assert not hits, f"{p.relative_to(ROOT)} imports the ui kit (shared and look are below it): {hits}"


def test_generated_files_are_not_tracked():
    out = subprocess.run(["git", "ls-files", "--cached"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
    gen = [f for f in out if "/assets/" in f or f.endswith(("model.glb", "catalog.json"))]
    assert not gen, f"generated files must not be committed: {gen}"


def test_tests_is_a_namespace_package():
    """An editable install of hwc (a consumer developing against a path source) puts this repo's root on sys.path. A
    regular `tests` package here would shadow the consumer's own (a namespace package: `import tests.built` found
    ours, not its), so tests/ has no __init__.py: both are namespace portions and the consumer's, first on the path, wins."""
    assert not (ROOT / "tests" / "__init__.py").exists(), "tests/__init__.py breaks every consumer that installs hwc editable"
