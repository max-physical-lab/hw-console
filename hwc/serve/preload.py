"""A page's module graph, said up front: a browser learns of an import only once it has the file that names it, so a page of two hundred
modules loads them a few levels at a time, a round trip each. `links(html, web_dir)` answers the `<link rel="modulepreload">` lines for
everything the page's module scripts import statically, directly or not, as the page itself will ask for them (its import map applied).
A dynamic import() is not followed: it is fetched when wanted."""

from __future__ import annotations

import json
import posixpath
import re
from pathlib import Path

from hwc.serve import WEB

_SCRIPT = re.compile(r"""<script\b([^>]*\btype="module"[^>]*)>(.*?)</script>""", re.S)
_SRC = re.compile(r"""\bsrc="([^"]+)\"""")
_MAP = re.compile(r"""<script type="importmap">(.*?)</script>""", re.S)
_IMPORT = re.compile(r"""(?:^|[;}])[ \t]*(?:import|export)\b(?:[^'"();=]*?\bfrom\b)?\s*['"]([^'"\n]+)['"]""", re.M)


def _address(spec: str, base: str, imports: dict[str, str]) -> str | None:
    """The path `spec` means in a module at `base`, None: not this server's."""
    if spec.startswith((".", "/")):
        return posixpath.normpath(posixpath.join(posixpath.dirname(base), spec))
    for key in sorted(imports, key=len, reverse=True):
        if spec == key or (key.endswith("/") and spec.startswith(key)):
            to = imports[key] + spec[len(key):]
            return to if to.startswith("/") else None
    return None


def modules(html: str, web_dir: Path) -> list[str]:
    """The paths of every module the page imports statically, its own scripts' sources included, in the order met."""
    found = _MAP.search(html)
    imports = json.loads(found[1]).get("imports", {}) if found else {}
    todo: list[tuple[str, str]] = []  # (specifier, the module that says it)
    for attrs, inline in _SCRIPT.findall(html):
        src = _SRC.search(attrs)
        todo += [(src[1] if src[1].startswith("/") else "./" + src[1].removeprefix("./"), "/")] if src else [(s, "/") for s in _IMPORT.findall(inline)]
    seen: dict[str, None] = {}
    while todo:
        address = _address(*todo.pop(0), imports)
        if address is None or address in seen:
            continue
        root, name = (WEB, address.removeprefix("/hwc/")) if address.startswith("/hwc/") else (web_dir, address.lstrip("/"))
        file = root / name
        if not file.is_file():
            continue
        seen[address] = None
        todo += [(spec, address) for spec in _IMPORT.findall(file.read_text(encoding="utf-8"))]
    return list(seen)


def add(html: str, web_dir: Path) -> str:
    """`html` with its module graph's preload links, after its import map (a map may not follow a module load)."""
    lines = "".join(f'<link rel="modulepreload" href="{a}">\n' for a in modules(html, web_dir))
    found = _MAP.search(html)
    at = found.end() if found else html.index("</head>")
    return html[:at] + "\n" + lines + html[at:]
