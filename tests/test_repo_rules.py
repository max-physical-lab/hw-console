"""CLAUDE.md's iron rules as tests (they had no check in 2.0, and files went over).

2. Every .py/.js/.mjs/.sh file is at most 300 lines.
6. The agent page (hwc/web/agent.js and the modules it imports) takes no input and runs no IK; its import reach is
   tests/web_reach.test.mjs.
7. No robot-specific words in hwc itself; no path sources in pyproject on main; generated files are not tracked.
"""

from __future__ import annotations

import ast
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


def tracked(*suffixes: str) -> list[str]:
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return sorted({f for f in out.splitlines() if f.endswith(suffixes) and (ROOT / f).is_file()})


def test_files_are_at_most_300_lines():
    files = tracked(".py", ".js", ".mjs", ".sh")
    assert files, "git ls-files found nothing"
    over = {f: n for f in files if (n := len((ROOT / f).read_bytes().splitlines())) > MAX_LINES}
    assert not over, f"over {MAX_LINES} lines (split the module): {over}"


def test_no_robot_words_in_hwc():
    """hwc/, schema/ and the docs of the contract carry no Stewart vocabulary: tests and fixtures may."""
    hits = {}
    for f in tracked(".py", ".js", ".mjs", ".sh", ".css", ".json", ".md", ".yaml", ".yml"):
        if f.startswith(("tests/", "node_modules/", ".github/")) or f in ("package-lock.json", "uv.lock", "CLAUDE.md", "AGENTS.md"):
            continue
        for n, line in enumerate((ROOT / f).read_text().splitlines(), 1):
            if FORBIDDEN.search(line):
                hits[f"{f}:{n}"] = line.strip()[:80]
    assert not hits, f"robot-specific words in the shared toolset (use generic terms): {hits}"


def test_no_machine_words_in_the_web_modules():
    """The pages' modules serve every machine: a word of one machine's window, part or layout belongs to that machine's repo."""
    words = re.compile(r"legs6|legcell|\bball|pitcher", re.IGNORECASE)
    assert words.search("ballDash") and words.search("a ball.") and not words.search("Balance")
    hits = [f"{f}:{n}" for f in tracked(".js", ".css") if f.startswith("hwc/web/") and "/vendor/" not in f for n, line in enumerate((ROOT / f).read_text().splitlines(), 1) if words.search(line)]
    assert not hits, f"one machine's words in the shared web modules: {hits}"


def test_no_path_sources_in_pyproject():
    """A local `path = ...` source works on one machine and breaks lane boxes; consumers pin hwc by git rev."""
    cfg = tomllib.loads((ROOT / "pyproject.toml").read_text())
    sources = cfg.get("tool", {}).get("uv", {}).get("sources", {})
    paths = {k: v for k, v in sources.items() if "path" in v}
    assert not paths, f"path sources do not belong on main: {paths}"


ATOMIC = "hwc/ops/durable.py"  # the one module that renames a file over another
RENAMES = {"replace", "rename", "renames", "link"}


def renames(text: str) -> list[int]:
    """The lines that call os.replace, os.rename, os.renames or os.link."""
    return [n.lineno for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr in RENAMES and isinstance(n.func.value, ast.Name) and n.func.value.id == "os"]


def test_one_atomic_writer():
    """hwc.ops.durable is the one atomic writer for a whole document: no other module of hwc renames a file over another (streaming
    writers append and never rename). The detector first, so the guard cannot pass by finding nothing."""
    assert renames("import os\nos.replace(a, b)\nx = s.replace('a', 'b')\nos.link(a, b)") == [2, 4]
    hits = {f: ls for f in tracked(".py") if f.startswith("hwc/") and f != ATOMIC and (ls := renames((ROOT / f).read_text()))}
    assert not hits, f"a private atomic writer beside {ATOMIC} (write through hwc.ops.durable): {hits}"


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


def test_pill_and_progress_styles_live_in_components():
    """The pill (.opt: button(…, {shape: 'pill'})) looks right in any container, so its base look is components.css's;
    the topbar keeps only its own tweaks. The progress row (ui/status.js) has its layout there too."""
    comp = (WEB / "look" / "components.css").read_text()
    top = (WEB / "look" / "topbar.css").read_text()
    for sel in (".opt {", ".opt.on {", ".opt.danger {", ".opt:disabled {"):
        assert sel in comp, f"{sel} is missing from components.css"
    for sel in (".topbar .opt {", ".topbar .opt.on {", ".topbar .opt.danger {", ".topbar .opt:disabled {"):
        assert sel not in top, f"{sel} is still in topbar.css: the base pill moved to components.css"
    assert ".progress-row {" in comp and ".progress-row progress" in comp, "the progress row has no layout rule in components.css"


def test_kit_comments_and_shared_put():
    """The ui kit's header says what it keeps (store is localStorage); the components name the kit's own files, not
    stewart's control/ui.js; the replay page takes put from the kit."""
    head = "\n".join((WEB / "ui" / "dom.js").read_text().splitlines()[:3])
    assert "no state beyond the document" not in head and "localStorage" in head, "dom.js header: store keeps state in localStorage"
    assert "control/ui.js" not in (WEB / "look" / "components.css").read_text(), "components.css points at stewart's control/ui.js"
    page = (WEB / "replay" / "page.js").read_text()
    assert re.search(r"import \{[^}]*\bput\b[^}]*\} from '\.\./ui/dom\.js'", page), "replay/page.js does not import put from ui/dom.js"
    assert not re.search(r"\bconst put\s*=", page), "replay/page.js redefines put"


def test_generated_files_are_not_tracked():
    out = subprocess.run(["git", "ls-files", "--cached"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
    gen = [f for f in out if "/assets/" in f or f.endswith(("model.glb", "catalog.json"))]
    assert not gen, f"generated files must not be committed: {gen}"


def test_tests_is_a_namespace_package():
    """An editable install of hwc (a consumer developing against a path source) puts this repo's root on sys.path. A
    regular `tests` package here would shadow the consumer's own (a namespace package: `import tests.built` found
    ours, not its), so tests/ has no __init__.py: both are namespace portions and the consumer's, first on the path, wins."""
    assert not (ROOT / "tests" / "__init__.py").exists(), "tests/__init__.py breaks every consumer that installs hwc editable"


def test_every_css_variable_read_is_defined():
    """A var(--x) with no fallback must be set by a stylesheet of hwc/web or by a script (setVar, style.setProperty): a name
    nothing sets silently drops the whole declaration. Colours, layers and unknown properties are .stylelintrc.json's."""
    web = ROOT / "hwc" / "web"
    css = "".join(p.read_text() for p in web.rglob("*.css"))
    js = "".join(p.read_text() for p in web.rglob("*.js"))
    defined = set(re.findall(r"(--[\w-]+)\s*:", css)) | set(re.findall(r"['\"](--[\w-]+)['\"]", js))
    missing = set(re.findall(r"var\(\s*(--[\w-]+)\s*\)", css)) - defined
    assert not missing, f"css reads names nothing sets: {sorted(missing)}"
