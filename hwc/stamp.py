"""A stamp says "this product was made from these inputs by this code": one sha256 over

  inputs     the content of the input files (a directory: every file in it), named relative to `base` where inside it;
  code       the consumer's code: the .py files of the `code_roots` packages (or modules) plus every module under `base`
             they import, transitively (an import at any depth counts, a relative import is resolved), compared as syntax
             trees, so a comment, a layout change or a docstring leaves the stamp alone and any change to what the code does moves it;
  hwc        this package's own .py files and schemas, the same way, so moved or edited tooling is still fingerprinted.

Third-party and standard-library modules are not followed (the lock file owns them). A product carries its stamp in a
top-level `"stamp"` key of its JSON; `check(path, expected)` refuses it when that differs from the stamp computed now."""

from __future__ import annotations

import ast
import hashlib
import json
from collections.abc import Iterable, Sequence
from pathlib import Path

import hwc
from hwc.schemas import Problem

KEY = "stamp"
HWC_ROOT = Path(hwc.__file__).resolve().parent
_SKIP = {"__pycache__", ".venv", "node_modules", ".git"}


class StampError(Exception):
    def __init__(self, problem: Problem):
        self.problem = problem
        super().__init__(problem.text())


def _py_files(d: Path) -> list[Path]:
    return sorted(p for p in d.rglob("*.py") if not _SKIP & set(p.relative_to(d).parts))


def _strip(tree: ast.AST) -> ast.AST:
    for n in ast.walk(tree):
        if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            b = n.body
            if b and isinstance(b[0], ast.Expr) and isinstance(b[0].value, ast.Constant) and isinstance(b[0].value.value, str):
                n.body = b[1:] or [ast.Pass()]
    return tree


def _parse(path: Path) -> ast.Module:
    try:
        return ast.parse(path.read_bytes(), str(path))
    except SyntaxError as e:
        raise StampError(Problem(str(path), f"cannot be parsed ({e.msg}, line {e.lineno})", "fix the syntax error: a stamp needs every module of the closure")) from e


def _tree(path: Path) -> str:
    return ast.dump(_strip(_parse(path)))


def _imports(path: Path, base: Path) -> Iterable[Path]:
    """Files under `base` that `path` imports directly (a parent package's __init__ runs too, so it counts)."""
    rel = path.relative_to(base)
    pkg = list(rel.parent.parts)
    for node in ast.walk(_parse(path)):
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            up = pkg[: len(pkg) - (node.level - 1)] if node.level else []
            head = ".".join([*up, *(node.module.split(".") if node.module else [])])
            names = [head, *(f"{head}.{a.name}" if head else a.name for a in node.names)]
        else:
            continue
        for name in names:
            parts = name.split(".") if name else []
            for i in range(1, len(parts) + 1):
                for cand in (base.joinpath(*parts[:i]).with_suffix(".py"), base.joinpath(*parts[:i], "__init__.py")):
                    if cand.is_file():
                        yield cand


def closure(code_roots: Sequence[str], base: Path) -> list[Path]:
    """The files of the code roots and what they import under `base`, sorted by path."""
    base = base.resolve()
    seen: set[Path] = set()
    todo: list[Path] = []
    for root in code_roots:
        d, f = base.joinpath(*root.split(".")), base.joinpath(*root.split(".")).with_suffix(".py")
        if d.is_dir():
            todo += _py_files(d)
        elif f.is_file():
            todo.append(f)
        else:
            raise StampError(Problem("code_roots", f"{root!r} is neither a package directory nor a module under {base}", f"pass top-level names such as 'mypkg' or 'mypkg.sub' ({base / 'mypkg'} must exist)"))
    while todo:
        p = todo.pop()
        if p not in seen:
            seen.add(p)
            todo += _imports(p, base)
    return sorted(seen)


def _digest(entries: Iterable[tuple[str, str]]) -> str:
    h = hashlib.sha256()
    for name, content in entries:
        h.update(hashlib.sha256(name.encode()).digest() + hashlib.sha256(content.encode()).digest())
    return h.hexdigest()


def _name(p: Path, base: Path) -> str:
    return p.relative_to(base).as_posix() if p.is_relative_to(base) else p.as_posix()


def _input_files(inputs: Sequence[Path | str]) -> list[Path]:
    out: set[Path] = set()
    for i in inputs:
        p = Path(i).resolve()
        if p.is_dir():
            out |= {f for f in p.rglob("*") if f.is_file() and not _SKIP & set(f.relative_to(p).parts)}
        elif p.is_file():
            out.add(p)
        else:
            raise StampError(Problem("inputs", f"{str(i)!r} does not exist", "build the input first, or remove it from the stamp's inputs"))
    return sorted(out)


def parts(inputs: Sequence[Path | str], code_roots: Sequence[str], base: Path | str | None = None, hwc_root: Path = HWC_ROOT) -> dict[str, str]:
    """The three hashes a stamp is made of: say which of them moved when two stamps differ."""
    b = Path(base or Path.cwd()).resolve()
    files = _input_files(inputs)
    mine = [*_py_files(hwc_root), *sorted((hwc_root / "schema").glob("*.json"))]
    return {"inputs": _digest((_name(f, b), hashlib.sha256(f.read_bytes()).hexdigest()) for f in files),
            "code": _digest((_name(f, b), _tree(f)) for f in closure(code_roots, b)),
            "hwc": _digest((_name(f, hwc_root), _tree(f) if f.suffix == ".py" else f.read_text()) for f in mine)}


def stamp(inputs: Sequence[Path | str], code_roots: Sequence[str], base: Path | str | None = None, hwc_root: Path = HWC_ROOT) -> str:
    """The stamp (64 hex). `base`: the consumer's source root, default the current directory."""
    return _digest(sorted(parts(inputs, code_roots, base, hwc_root).items()))


def check(path: str | Path, expected: str) -> None:
    """Refuse a product whose `"stamp"` is not `expected` (the stamp now): StampError with the file and a fix."""
    p = Path(path)
    try:
        doc = json.loads(p.read_text())
    except OSError as e:
        raise StampError(Problem(str(p), f"cannot read: {e.strerror}", "make the product with its producer command")) from e
    except json.JSONDecodeError as e:
        raise StampError(Problem(str(p), f"not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}", "remake it with its producer command")) from e
    got = doc.get(KEY) if isinstance(doc, dict) else None
    if got is None:
        raise StampError(Problem(f"{p.name}.{KEY}", "the product carries no stamp", f'have the producer write "{KEY}": stamp(inputs, code_roots)'))
    if got != expected:
        raise StampError(Problem(f"{p.name}.{KEY}", f"is stale: the product says {str(got)[:12]}, the inputs and code now give {expected[:12]}", "remake the product with its producer command"))
