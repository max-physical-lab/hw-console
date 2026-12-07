"""The three hwc/1 JSON Schemas (robot, wire, run) and the one problem record every checker reports."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from functools import cache
from importlib import resources
from typing import Any

KINDS = ("robot", "wire", "run")


@dataclass(frozen=True)
class Problem:
    """where: a path inside the checked document (`kin.bodies[3].parent`) or a file name; fix: an example edit."""

    where: str
    message: str
    fix: str | None = None

    def text(self, file: str = "") -> str:
        head = f"{file}: " if file else ""
        fix = f"\n    fix: {self.fix}" if self.fix else ""
        return f'{head}"{self.where}": {self.message}{fix}' if self.where else f"{head}{self.message}{fix}"

    def dict(self) -> dict[str, Any]:
        return {k: v for k, v in asdict(self).items() if v is not None}


@cache
def load(kind: str) -> dict[str, Any]:
    if kind not in KINDS:
        raise ValueError(f"unknown schema {kind!r}: one of {', '.join(KINDS)}")
    return json.loads(resources.files("hwc").joinpath("schema", f"{kind}.schema.json").read_text())


def path_of(parts) -> str:
    out = ""
    for p in parts:
        out += f"[{p}]" if isinstance(p, int) else (f".{p}" if out else str(p))
    return out


def validate(kind: str, doc: Any, definition: str | None = None) -> list[Problem]:
    """Every schema violation of `doc`, as Problems with the path of the offending value.
    `definition` checks against one $defs entry of the schema (wire: hello, frame, ...)."""
    from jsonschema import Draft202012Validator  # imported when a document is validated: `Problem` (hwc.ops.config's) must not pay for it
    from jsonschema.exceptions import best_match

    schema = load(kind)
    if definition is not None:
        if definition not in schema["$defs"]:
            raise ValueError(f"{kind} schema has no definition {definition!r}: {', '.join(schema['$defs'])}")
        schema = {k: v for k, v in schema.items() if k not in ("oneOf", "allOf")} | {"$ref": f"#/$defs/{definition}"}
    errors = Draft202012Validator(schema).iter_errors(doc)
    found = [best_match([e]) or e for e in errors]
    return sorted((_problem(e) for e in found), key=lambda p: p.where)


def _problem(e) -> Problem:
    if e.validator == "required":  # name the missing key, not its parent
        key = e.message.split("'")[1]
        return Problem(path_of([*e.absolute_path, key]), "required key is missing")
    return Problem(path_of(e.absolute_path), e.message)
