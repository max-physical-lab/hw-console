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
FORBIDDEN = re.compile(r"\b(stewart|crank|plate)\b|\bleg_", re.IGNORECASE)
INPUT_API = re.compile(r"addEventListener|\bonclick\b|\bonpointer|\bonkey|OrbitControls|<button|<input|<select|IK\b|inverseKin", re.IGNORECASE)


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
    for f in tracked(".py", ".js", ".json", ".md"):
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


def test_agent_page_is_read_only():
    """hwc/web/agent.js and the shared modules draw what they are told: no input handlers, no controls, no IK."""
    web = ROOT / "hwc" / "web"
    files = [p for p in web.rglob("*") if p.suffix in (".js", ".html")] if web.is_dir() else []
    bad = {str(p.relative_to(ROOT)): m.group(0) for p in files if "control" not in p.relative_to(web).parts and p.name != "player.js" and (m := INPUT_API.search(p.read_text()))}
    assert not bad, f"input handling or IK in the read-only agent/shared modules: {bad}"


def test_generated_files_are_not_tracked():
    out = subprocess.run(["git", "ls-files", "--cached"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
    gen = [f for f in out if "/assets/" in f or f.endswith(("model.glb", "catalog.json"))]
    assert not gen, f"generated files must not be committed: {gen}"
