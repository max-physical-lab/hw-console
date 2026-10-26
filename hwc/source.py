"""source_hash: what `hwc build` reads. robot.json carries it, so a stale build is detectable without rebuilding."""

from __future__ import annotations

import hashlib
import json
import xml.etree.ElementTree as ET
from pathlib import Path

from hwc.project import Project

_DIRS = {"mesh": "meshdir", "texture": "texturedir", "hfield": "assetdir", "skin": "assetdir"}


def referenced_files(xml: Path) -> list[Path]:
    """The MJCF itself plus every file it pulls in: <include>, mesh/texture/hfield/skin `file*` attributes
    (resolved against the <compiler> meshdir / texturedir / assetdir). Missing files are listed too."""
    root = ET.parse(xml).getroot()
    comp = root.find("compiler")
    attr = comp.attrib if comp is not None else {}
    out = [xml]
    for el in root.iter():
        for key, name in el.attrib.items():
            if not key.startswith("file") or el is root:
                continue
            if el.tag == "include":
                out += referenced_files(xml.parent / name)
            else:
                d = attr.get(_DIRS.get(el.tag, ""), attr.get("assetdir", ""))
                out.append(xml.parent / d / name)
    return out


def file_digest(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else "missing"


def source_hash(project: Project) -> str:
    """sha256 over: each scene's file set (path relative to the project, content digest), the home file, base, joints."""
    files: dict[str, str] = {}
    for scene in project.scenes.values():
        try:
            paths = referenced_files(scene)
        except (ET.ParseError, OSError):
            paths = [scene]  # unreadable MJCF: `hwc check` reports it; the hash only has to differ
        for p in paths:
            files[p.resolve().relative_to(project.root).as_posix() if p.resolve().is_relative_to(project.root) else str(p)] = file_digest(p)
    if project.home:
        files[project.home.name] = file_digest(project.home)
    doc = {"scenes": {k: v.relative_to(project.root).as_posix() for k, v in project.scenes.items()},
           "files": dict(sorted(files.items())), "base": project.base, "joints": project.joints}
    return hashlib.sha256(json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def newer_than(project: Project, built: Path) -> list[str]:
    """The source files (as `source_hash` reads them) modified after `built` was written, relative to the project:
    the cheap answer to "what made this build stale". Empty when the file times agree, e.g. a fresh checkout or copy."""
    t = built.stat().st_mtime_ns
    files = {p for scene in project.scenes.values() for p in _safe_refs(scene)} | ({project.home} if project.home else set())
    return sorted(_rel(p, project) for p in files if p.is_file() and p.stat().st_mtime_ns > t)


def _safe_refs(scene: Path) -> list[Path]:
    try:
        return referenced_files(scene)
    except (ET.ParseError, OSError):
        return [scene]


def _rel(p: Path, project: Project) -> str:
    return p.resolve().relative_to(project.root).as_posix() if p.resolve().is_relative_to(project.root) else str(p)
