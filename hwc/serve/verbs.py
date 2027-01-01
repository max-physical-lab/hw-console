"""One verb of a machine's command table: what it is called, who may send it, what it takes and how the queue and the lease treat it.

A machine writes its rows (`Verb`, their arguments from `args`) and hands them to hwc.serve.verbtable.VerbTable, which derives the rest.
Light on purpose: importing it loads no numpy and no simulator."""

from __future__ import annotations

import importlib
from dataclasses import dataclass

EMU, REAL = "emu", "real"
ANY_KIND = frozenset({EMU, REAL})  # the simulated machine and the real one

POWER_STATES = ("any", "on", "off", "off-or-stopped", "on-or-stopped")  # a row's machine-state need (Verb.power)
SCOPES = (
    "bench",
    "motion",
)  # what a hold admits, widest first (hwc.serve.control.hold.Hold.scope): `bench` all, `motion` the rows whose scope is `motion` (the motion, observe and routine verbs)
ARG_TYPES = (
    "num",
    "int",
    "bool",
    "str",
    "slug",
    "pose",
    "xy",
    "enum",
    "params",
    "json",
    "vec",
    "blob",
)  # a machine adds its own (VerbTable `types`). blob: a file, sent base64; json: one JSON value (the CLI reads it from a file)


@dataclass(frozen=True)
class Axes:
    """The machine's axes: `name` is what one is called on the wire and the command line (also the argument type of an axis number), 0 to count-1."""

    name: str
    count: int


@dataclass(frozen=True)
class Arg:
    name: str
    type: str
    optional: bool = False
    pos: bool = False  # a positional CLI argument (schema order)
    source: str | None = None  # enum: "module:NAME" of the one list it takes its values from (resolved lazily)
    lo: float | None = (
        None  # a numeric bound, inclusive: the message's values must lie in [lo, hi] (VerbTable.check; hello.verbs bounds)
    )
    hi: float | None = None
    default: float | None = (
        None  # a numeric default a page may pre-fill (hello.verbs defaults); the host never fills it in
    )

    def choices(self) -> tuple[str, ...]:
        if self.source is None:
            return ()
        mod, name = self.source.split(":")
        return tuple(getattr(importlib.import_module(mod), name))


@dataclass(frozen=True)
class ClientOpt:
    """An option of a verb's CLI that the client itself acts on and never sends (not waiting for a plan): the row names it so
    `verbs`, `--help` and the table say it."""

    name: str
    kind: str  # "num" (a value: metavar says its unit) | "str" | "flag"
    help: str
    metavar: str = "S"


def args(spec: str) -> tuple[Arg, ...]:
    """'mode:enum(pkg.mod:MODES)@ speed?:num' -> Args: `?` optional, `@` positional, enum(<module:NAME>) its values' source.
    A numeric bound and default follow the type: 'deg:num[-2,2]', 'ma:num[100,3000]=1000' (a bound is inclusive; `[`…`]` only).
    The type's name is checked by the table (VerbTable), which knows the machine's own."""
    out = []
    for tok in spec.split():
        name, _, typ = tok.partition(":")
        pos, typ = typ.endswith("@"), typ.rstrip("@")
        typ, eq, dflt = typ.partition("=")
        typ, br, rng = typ.partition("[")
        typ, _, src = typ.partition("(")
        lo, hi = (float(x) for x in rng.rstrip("]").split(",")) if br else (None, None)
        out.append(
            Arg(
                name.rstrip("?"),
                typ,
                name.endswith("?"),
                pos,
                src.rstrip(")") or None,
                lo,
                hi,
                float(dflt) if eq else None,
            )
        )
    return tuple(out)


@dataclass(frozen=True)
class Verb:
    type: str
    action: str | None = None
    kinds: frozenset = ANY_KIND
    lease: str = "lease"  # "free": every page's; "lease": the holder's (or nobody's: the first command takes it)
    urgent: bool = False  # around the queue (hwc.serve.inbox)
    stop_now: bool = False  # a Stop: on its own thread at once, even while the command thread is busy (hwc.serve.control.stopqueue)
    stop: bool = False  # a stop for the page (hello `stop`): every page may send it and the gate never locks it; a stop is free and paused-ok
    only_ends: tuple = ()  # it starts nothing, and ends motion, drive power or the use of the machine: ("*",) the whole row, (arg,) when it gives that argument, (arg, values) with those values of it. Such a command outlives its page and its wait (VerbTable.only_ends)
    unled: tuple = ()  # (arg,): given that argument it moves nothing and only says what the hold does next, so it takes no lease: a live one refuses it as ever, a free or lapsed one stays as it is (VerbTable.unled)
    drives: bool | None = None  # dropped when an urgent one comes after it (type-level); every row that is not a read states it
    coalesced: bool = False  # only a page's latest waits (type-level)
    paused_ok: bool = False  # taken while the simulation is paused (VerbTable.taken)
    power: str = "any"  # the machine state the host needs: any | on | off | off-or-stopped | on-or-stopped (the handler's check; the page's gate reads it)
    pausing: bool = False  # free with on:true only (hwc Policy.pausing)
    observe: bool = False  # only reads: answered off the command thread, so a command holding it delays no reader (hwc.serve.control.reads)
    route_by_action: bool = False  # a refusal repeats `action` (the page routes by it)
    data: bool = False  # touches only saved or recorded data, never the machine or a simulation: a page playing a recording leaves it open
    needs_device: bool = False  # an absent machine refuses it: the verbs that move or calibrate
    args: tuple = ()
    client_opts: tuple = ()  # ClientOpt: the CLI's own options (never in the message)
    widget: str | None = None  # the page's control id; its data-verb is "type.action"
    cli: str | None = None  # command line usage; None: not exposed (cli_why says why)
    cli_why: str = ""
    gui_only: bool = False  # only a GUI connection may send it: a person's
    # (enum arg, its value, arg, default, unless): a pre-fill that holds for one value of an enum arg, where the message has no `unless`
    value_defaults: tuple = ()
    open_args: bool = False  # the message's fields beyond its declared args are passed as given
    echo: tuple = ()  # argument names a refusal repeats from the message, valid values only, so each one's ask ends on its own
    scope: str | None = None  # the narrowest hold scope that admits it (SCOPES): `bench` for what powers down, flashes, calibrates, zeroes, restores or injects; every row that is not a read states it
    summary: str = ""

    def __post_init__(self) -> None:
        assert self.scope is None or self.scope in SCOPES, f"{self.name}: scope {self.scope!r}"
        assert not self.stop_now or self.stop, f"{self.name}: a Stop that runs at once is a stop"
        assert not self.stop or self.scope in (None, "motion"), f"{self.name}: a stop is every hold's (scope motion)"
        assert self.power in POWER_STATES, f"{self.type}.{self.action}: power {self.power!r}"
        assert not self.stop or (self.lease == "free" and self.paused_ok), (
            f"{self.type}.{self.action}: a stop is free and taken paused"
        )
        assert not self.only_ends or (
            self.lease == "lease" and (self.only_ends == ("*",) or self.only_ends[0] in {a.name for a in self.args})
        ), f"{self.name}: only_ends is a leased row's ({self.only_ends!r}: '*', or one of its arguments and its values)"
        assert not self.unled or (self.lease == "lease" and set(self.unled) <= {a.name for a in self.args}), (
            f"{self.name}: unled is a leased row's ({self.unled!r}: its arguments)"
        )
        assert not self.observe or (self.lease == "free" and not (self.drives or self.stop or self.urgent)), (
            f"{self.name}: a read is free and moves nothing"
        )
        assert not self.data or (
            self.lease == "free" and self.power == "any" and self.paused_ok and not (self.drives or self.needs_device)
        ), f"{self.name}: a data row is free, any state, paused-ok"
        assert set(self.echo) <= {a.name for a in self.args}, f"{self.name}: echo names its arguments, not {self.echo!r}"

    @property
    def key(self) -> tuple[str, str | None]:
        return self.type, self.action

    @property
    def name(self) -> str:
        return self.type if self.action is None else f"{self.type}.{self.action}"


def admits(scope: str, v: Verb | None) -> bool:
    """Whether a hold of this scope admits the row (the one place that decides it: the row's own `scope`); a verb with no row is not its business."""
    return v is None or SCOPES.index(scope) <= SCOPES.index(v.scope or SCOPES[-1])


_HOLD = (
    (
        None,
        "why:str who?:str ttl_s?:num[1,1800] scope?:enum(hwc.serve.verbs:SCOPES)",
        "take the bench for this connection's hold: others' commands are refused while it lives; scope motion: its own connections may send only the motion, observe and routine verbs",
    ),
    ("renew", "ttl_s?:num[1,1800]", "carry the hold on (a holder that stops renewing loses it, and the drives are released)"),
    ("release", "", "let the bench go: the drives are released"),
)

# the rows of the control layer itself (hwc.serve.control answers them): a machine's table takes them as they are
CONTROL_ROWS: tuple[Verb, ...] = (
    Verb(
        "claim",
        paused_ok=True,
        drives=False,
        scope="motion",
        args=args("who?:str"),
        widget="lease.chip",
        cli="claim [--who S]",
        summary="take or renew the lease; every command that drives claims by itself (a client renews each leaseRenewS while it runs)",
    ),
    Verb(
        "claim",
        "take",
        lease="free",
        drives=False,
        scope="motion",
        args=args("who?:str"),
        gui_only=True,
        widget="lease.take",
        cli_why="a person's two-step takeover from the playground; an agent claims when the lease lapses",
        summary="take the lease now, from whoever holds it (a person's, from the playground)",
    ),
    *(
        Verb(
            "hold",
            action,
            lease="free",
            paused_ok=True,
            drives=False,
            scope="motion",
            args=args(spec),
            cli_why="the keeper takes, renews and releases the hold for what it runs (hwc.client.keeper)",
            summary=summary,
        )
        for action, spec, summary in _HOLD
    ),
)
