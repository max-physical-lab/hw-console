"""Committed JSON goldens: compare, or rewrite with HWC_UPDATE=1 (then read the diff before committing)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

GOLDEN = Path(__file__).parent / "golden"


def match(name: str, doc: Any) -> None:
    path = GOLDEN / name
    text = json.dumps(doc, indent=1, sort_keys=True) + "\n"
    if os.environ.get("HWC_UPDATE") == "1":
        GOLDEN.mkdir(exist_ok=True)
        path.write_text(text)
        return
    assert path.is_file(), f"no golden {path}: record it with HWC_UPDATE=1 uv run pytest"
    assert path.read_text() == text, f"{name} changed: if intended, HWC_UPDATE=1 uv run pytest and review the diff"
