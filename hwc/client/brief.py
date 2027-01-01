"""The short form of a command's document: what the next decision needs. It only leaves keys out and rounds numbers (nothing is renamed or moved,
so whatever reads a field of the whole document reads it here), and it goes by the shape of the data, never by the verb's name. A machine adds
its shapes (`Brief.whole`, `Brief.rules`) and what of its state goes unsaid. `--full` on any command prints all of it (hwc.client.envelope applies
this where the document is printed)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

DIGITS = 4  # decimals of a number

Shape = Callable[[dict, bool], "dict | None"]


@dataclass(frozen=True)
class Brief:
    state_drops: tuple[str, ...] = ()  # keys of `state` never said here
    state_quiet: dict[str, object] = field(default_factory=dict)  # keys of `state` said only when they differ from these
    whole: Shape = lambda v, listed: None  # a dict shortened as one piece (its answer is the result); None: not such a shape
    rules: tuple[Callable[[dict, bool], dict], ...] = ()  # (dict, is it in a list) -> dict, before its values are shaped
    last: Callable[[dict], dict] = lambda out: out  # after its values are shaped

    def short(self, doc: dict) -> dict:
        out = dict(doc)
        if isinstance(state := out.get("state"), dict):
            out["state"] = {
                k: self.shaped(v)
                for k, v in state.items()
                if k not in self.state_drops and not (k in self.state_quiet and v == self.state_quiet[k])
            }
        if "result" in out:
            result = out["result"]
            if isinstance(result, dict) and "to" in result:  # a message addressed to a page: its envelope is not the answer
                result = {k: v for k, v in result.items() if k not in ("type", "to", "rev")}
            out["result"] = self.shaped(result)
        return out

    def shaped(self, v: Any, listed: bool = False) -> Any:
        if isinstance(v, float):
            return round(v, DIGITS)
        if isinstance(v, list):
            return [self.shaped(x, listed=True) for x in v]
        if not isinstance(v, dict):
            return v
        if (one := self.whole(v, listed)) is not None:
            return one
        for rule in self.rules:
            v = rule(v, listed)
        return self.last({k: self.shaped(x, listed) for k, x in v.items()})
