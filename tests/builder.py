"""Build a fixture copy under tmp_path with `hwc build` (the real importer), for the build tests."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from hwc import fkgate
from hwc.build import Result, build
from hwc.fkgate import read_glb
from hwc.project import Project, load_project
from tests.toy_robot import copy_fixture

__all__ = ["built", "edit", "glb_json", "read_glb", "fkgate"]


def edit(root: Path, name: str, pattern: str, repl: str) -> None:
    """Regex-edit one file of a fixture copy; the pattern must match."""
    text = (root / name).read_text()
    assert re.search(pattern, text), f"{pattern} not in {name}"
    (root / name).write_text(re.sub(pattern, repl, text))


def built(fixture: str, tmp: Path, verify: bool = False, **config: Any) -> tuple[Project, Result]:
    root = copy_fixture(fixture, tmp / fixture)
    if config:
        doc = json.loads((root / "hwc.json").read_text())
        doc.update(config)
        (root / "hwc.json").write_text(json.dumps(doc))
    project = load_project(root)
    return project, build(project, verify=verify)


def glb_json(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    n = int.from_bytes(raw[12:16], "little")
    return json.loads(raw[20:20 + n])
