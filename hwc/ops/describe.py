"""`git describe --always --dirty --abbrev=12`: the string a running server carries as its commit, and the one parse of it. Everything that
names the commit a process runs (`GET /api/deploy` in hwc/serve/deployinfo.py, a consumer's own `/status`) reads it through here, so the
deploy script that compares them against the sha it staged compares one spelling. stdlib only (a daemon that never serves /api/deploy pays
no aiohttp for it)."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

DESCRIBE = re.compile(r"(?:g)?([0-9a-f]{12})(-dirty)?$")  # the end of a describe string: the commit's 12 digits, then -dirty or not


def git_describe(root: Path) -> str | None:
    """`git describe --always --dirty --abbrev=12` of the checkout at `root`; None when git does not answer. A shipped release
    (deploy.ship) is no checkout: its COMMIT file says which commit it is."""
    if not (root / ".git").exists() and (commit := root / "COMMIT").is_file():
        return commit.read_text().strip()[:12] or None
    try:
        out = subprocess.run(["git", "-C", str(root), "describe", "--always", "--dirty", "--abbrev=12"], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() or None


def git_head(root: Path) -> str | None:
    """The full commit of the checkout holding `root`; None when git does not answer."""
    try:
        out = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() or None


def parse_describe(text: str | None) -> tuple[str | None, bool]:
    """A describe string -> (the commit's 12 hex digits, dirty); (None, False) without one. It may be a tag path (`v1-3-gabc123abc123`)."""
    m = DESCRIBE.search(text or "")
    return (m.group(1), m.group(2) is not None) if m else (None, False)
