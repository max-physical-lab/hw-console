"""A machine's verb table: the rows (hwc.serve.verbs.Verb) and everything derived from them, so nothing of it is written twice: hwc's
Policy per kind, the session's message types, what a paused simulation takes, hello.verbs, whether a verb exists on a kind, the one refusal
(`refusal`: hwc.serve.inbox's, with the row's `widget` and a stable `code`) and the one bounds check on a message's numbers (`check`: the
bounds the row's args declare, published in hello.verbs as `bounds`, so a page never hard-codes them).

hwc keys `drives` and `coalesced` by type, so every row of one type must agree on them (asserted at construction)."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator
from typing import Any

from hwc.serve.inbox import refusal as _inbox_refusal
from hwc.serve.policy import Policy
from hwc.serve.refused import is_int, is_number
from hwc.serve.verbs import ARG_TYPES, REAL, Axes, Verb

CODE = re.compile(
    r"^([a-z]+(?:_[a-z]+)+): "
)  # a refusal's stable code: "no_device: …", "take_gui_only: …" (underscored, as the hosts write them)

Handler = Callable[[Any, Any, dict], None]  # (live, page, msg): one admitted command; ValueError: refused


class VerbTable:
    def __init__(self, rows: tuple[Verb, ...], axes: Axes | None = None, types: tuple[str, ...] = ()):
        """`axes`: what the echo of an axis number is checked against; `types`: the machine's argument types beyond hwc's (`axes.name` is one)."""
        self._rows, self.axes = tuple(rows), axes
        known = {*ARG_TYPES, *types, *([axes.name] if axes else [])}
        assert len({v.key for v in self._rows}) == len(self._rows), "a (type, action) row twice"
        for v in self._rows:
            assert all(a.type in known for a in v.args), f"{v.name}: argument types {[a.type for a in v.args]}"
        for t in {v.type for v in self._rows}:
            assert len({(v.drives, v.coalesced) for v in self._rows if v.type == t}) == 1, (
                f"{t}: drives / coalesced differ within the type"
            )
        self._by_key = {v.key: v for v in self._rows}
        self._with_action = frozenset(v.type for v in self._rows if v.action is not None)
        self._policies: dict[str, Policy] = {}

    def __iter__(self) -> Iterator[Verb]:
        return iter(self._rows)

    def __len__(self) -> int:
        return len(self._rows)

    def rows(self) -> tuple[Verb, ...]:
        return self._rows

    def with_action(self) -> frozenset[str]:
        return self._with_action

    def find(self, msg) -> Verb | None:
        """The row of a command (None: no such type and action)."""
        if not isinstance(msg, dict):
            return None
        kind = msg.get("type")
        if not isinstance(kind, str):  # unhashable: no row (admission refuses it)
            return None
        act = msg.get("action") if kind in self._with_action else None
        if not isinstance(act, (str, type(None))):
            return None
        return self._by_key.get((kind, act))

    def only_ends(self, msg) -> bool:
        """Whether this command starts nothing and ends motion, drive power or the use of the machine (a stop, or the row's `only_ends`). Losing it
        leaves the machine doing what it was sent to end, so the queue does not refuse it for a page that left (hwc.serve.control.bench check_run)
        or for having waited (hwc.serve.inbox Waiting)."""
        v = self.find(msg)
        if v is None:
            return False
        if v.stop or v.only_ends == ("*",):
            return True
        if not v.only_ends:
            return False
        name, *values = v.only_ends
        return name in msg and (not values or msg[name] in values[0])

    def unled(self, msg) -> bool:
        """Whether this command takes no lease (the row's `unled`). Whoever takes the lease has the machine, and what runs for nobody (an idle park)
        stops for them, so a command that has no use for the machine must not take it."""
        v = self.find(msg)
        return v is not None and any(name in msg for name in v.unled)

    def handler_for(self, table: dict[str, Handler], msg) -> Handler | None:
        """The registered handler of a command: its row's name ("power.stop"), else its type's ("cal" for "cal.status"). None: none."""
        v = self.find(msg)
        if v is not None and v.name in table:
            return table[v.name]
        kind = msg.get("type") if isinstance(msg, dict) else None
        return table.get(kind) if isinstance(kind, str) else None

    def allowed(self, v: Verb | None, kind: str) -> str | None:
        """None, or why the verb is not on this machine: "not_on_kind: …" naming where it is."""
        if v is None:
            return None
        if kind not in v.kinds:
            return f"not_on_kind: {v.name} is not on the {kind} machine (it is on {', '.join(sorted(v.kinds))})"
        return None

    def check(self, v: Verb | None, msg: dict) -> None:
        """The bounds the row's args declare, on the values the message gives (a number, or a list of them): ValueError when one lies outside.
        A message with no such argument is not checked here (the handler says what it needs)."""
        if v is None:
            return
        for a in v.args:
            if a.lo is None or a.name not in msg:
                continue
            given = msg[a.name]
            for x in given if isinstance(given, (list, tuple)) else [given]:
                if not is_number(x) or not a.lo <= x <= a.hi:
                    raise ValueError(f"{v.name}: {a.name} {a.lo:g}..{a.hi:g}, not {x!r}")

    def refusal(self, msg, message: str, to=None, kind: str = REAL, code: str | None = None) -> dict:
        """A refused command's answer to its page, the one shape on every machine (hwc.serve.inbox's, with the verb row's `widget` and, when the
        host gave one, a stable `code` — "no_device", "not_on_kind": the message's prefix, the message then without it, else the `code` passed).
        The message loses the command's own prefix ("stopScript: …"): the page routes by `widget` and `re` (+`action` where the kind's rows say
        so), not by the words."""
        v = self.find(msg)
        code = m.group(1) if (m := CODE.match(message)) else code
        text = message[m.end() :] if m else message
        own = (msg.get("type"), msg.get("action")) if isinstance(msg, dict) else (None, None)
        for prefix in (f"{own[0]}.{own[1]}: ", f"{own[0]}: "):
            if own[0] is not None and text.startswith(prefix):
                text = text[len(prefix) :]
                break
        out = _inbox_refusal(msg, text, to, self.policy_for(kind))
        # the routing keys the page ends its ask by, on every verb that has them: the command's action (hwc names it only for the types of
        # its policy), and the row's echoed arguments (each one's ask ends on its own: no guessing)
        # echoed only as the schema states them (page.schema.json refusal): a malformed value is left out, never echoed back (the page ends
        # nothing on it); `ask` is the sequence the page stamped on the command (cmd.run), so a late refusal ends only the ask it answers
        if isinstance(own[1], str):
            out = {**out, "action": own[1]}
        if v is not None:
            for a in v.args:
                if a.name in v.echo and self._echoable(a.type, msg.get(a.name)):
                    out = {**out, a.name: msg[a.name]}
        ask = msg.get("ask") if isinstance(msg, dict) else None
        if is_int(ask) and ask >= 1:
            out = {**out, "ask": ask}
        return {**out, **({"code": code} if code else {}), **({"widget": v.widget} if v is not None and v.widget else {})}

    def _echoable(self, type_: str, value) -> bool:
        if self.axes is None or type_ != self.axes.name:
            return value is not None
        return is_int(value) and 0 <= value < self.axes.count

    def policy_for(self, kind: str) -> Policy:
        """hwc's Policy for this kind, derived from the rows that exist on it (one object per kind)."""
        if (p := self._policies.get(kind)) is None:
            vs = self.on(kind)
            p = self._policies[kind] = Policy(
                urgent=frozenset(v.key for v in vs if v.urgent),
                coalesced=frozenset(v.type for v in vs if v.coalesced),
                drives=frozenset(v.type for v in vs if v.drives),
                free=frozenset(v.key for v in vs if v.lease == "free"),
                stop_now=frozenset(self.stop_now_keys()),
                observe=frozenset(self.observe_keys()),
                pausing=frozenset(v.key for v in vs if v.pausing),
                with_action=self._with_action & {v.type for v in vs},
                refusal_action=frozenset(v.type for v in vs if v.route_by_action),
            )
        return p

    def on(self, kind: str) -> tuple[Verb, ...]:
        return tuple(v for v in self._rows if kind in v.kinds)

    def stop_now_keys(self) -> frozenset[tuple[str, str | None]]:
        """The Stops that run at once on their own thread (hwc.serve.control.stopqueue)."""
        return frozenset(v.key for v in self._rows if v.stop_now)

    def observe_keys(self) -> frozenset[tuple[str, str | None]]:
        """The rows that only read (Verb.observe)."""
        return frozenset(v.key for v in self._rows if v.observe)

    def taken(self, kind: str) -> set:
        """What a paused simulation takes (applied at once by the parked thread)."""
        return {v.key for v in self.on(kind) if v.paused_ok}

    def message_types(self) -> set[str]:
        """Every command type of any kind: the session's admission knows them all, and refuses one that is not on its kind by `allowed`."""
        return {v.type for v in self._rows}

    def hello_verbs(self, kind: str) -> list[dict]:
        """hello.verbs: the rows on this kind, as the pages and the client read them. `bounds` and `defaults` (additive) are the numeric
        args' declared range and pre-fill, by name: the page builds and checks its messages from these, not from its own copy. `choices`
        (additive) is an enum argument's values, by name, so a page offers exactly what the host takes."""
        return [
            {
                "type": v.type,
                "action": v.action,
                "lease": v.lease,
                "urgent": v.urgent,
                "widget": v.widget,
                "cli": v.cli,
                "drives": v.drives,
                "pausedOk": v.paused_ok,
                "stopNow": v.stop_now,
                "stop": v.stop,
                **({"data": True} if v.data else {}),
                "power": v.power,  # the page's gate: the host's state refusals
                "args": {a.name + ("?" if a.optional else ""): a.type for a in v.args},
                "summary": v.summary,
                **(
                    {"bounds": {a.name: [a.lo, a.hi] for a in v.args if a.lo is not None}}
                    if any(a.lo is not None for a in v.args)
                    else {}
                ),
                **(
                    {"defaults": {a.name: a.default for a in v.args if a.default is not None}}
                    if any(a.default is not None for a in v.args)
                    else {}
                ),
                **(
                    {"choices": {a.name: list(a.choices()) for a in v.args if a.source is not None}}
                    if any(a.source for a in v.args)
                    else {}
                ),
                **({"valueDefaults": _value_defaults(v)} if v.value_defaults else {}),
                **({"open": True} if v.open_args else {}),
                **({"guiOnly": list(v.gui_only)} if v.gui_only else {}),
            }
            for v in self.on(kind)
        ]

    def with_value_defaults(self, v: Verb | None, msg: dict) -> dict:
        """msg with the row's value defaults filled where it leaves the arg out (the page does the same). One source for both: a command line
        gets what the page's press gets."""
        out = dict(msg)
        for enum, value, arg, dflt, unless in v.value_defaults if v else ():
            if out.get(enum) == value and arg not in out and unless not in out:
                out[arg] = dflt
        return out


def _value_defaults(v: Verb) -> dict:
    """hello.verbs valueDefaults: {enum arg: {its value: {arg: default}}} (a row's value_defaults, grouped; the page sends no `unless`)."""
    out: dict = {}
    for enum, value, arg, dflt, _unless in v.value_defaults:
        out.setdefault(enum, {}).setdefault(value, {})[arg] = dflt
    return out
