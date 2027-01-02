"""What a run records: one declaration per source, the only list of its fields (a tape header's `channels` and the MCAP file's topics and
schemas are both made from these; hwc.tape.mcap).

A source is one topic of the MCAP file and one kind of line of the tape: `line` is that kind ("tick", which the encoder and the command share,
or an event's `type`). Its fields carry their shape, unit and meaning once. No heavy import: a host loads this."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Field:
    name: str
    shape: tuple[int, ...] = ()
    unit: str = ""
    frame: str = ""  # what it is measured in or against
    kind: str = "number"  # the JSON type of each element

    def channel(self) -> dict:
        """The tape header's form of this field."""
        return {"name": self.name, "shape": list(self.shape), "unit": self.unit, "frame": self.frame}

    def schema(self) -> dict:
        """JSON schema of one value (a non-finite number is null on file)."""
        one: dict = {"type": self.kind}
        for _ in self.shape:
            one = {"type": "array", "items": one}
        return {**one, "description": ", ".join(x for x in (self.unit, self.frame) if x)}


@dataclass(frozen=True)
class Source:
    topic: str  # the MCAP topic without its leading slash
    line: str  # the tape line it is
    about: str
    fields: tuple[Field, ...]

    def schema(self) -> dict:
        return {
            "type": "object",
            "title": self.topic,
            "description": self.about,
            "properties": {f.name: f.schema() for f in self.fields},
        }


@dataclass(frozen=True)
class Ticks:
    """The two sources a tick line is split into, and its fields in the order a header lists them (`channels`)."""

    encoder: Source
    command: Source
    fields: tuple[Field, ...]


T = Field("t", unit="s", frame="host clock")


def tick_sources(n: int, axis: str, setpoint: Field, what: str = "machine") -> Ticks:
    """The tick of a machine of `n` drives: `axis` is what one drive turns, `setpoint` the host's pose, `what` follows a pose stream."""
    sent = Field("sent", (n,), "rad", f"{axis} (sent)")
    stamp = Field("stamp", (n,), "s", "G474 clock")
    theta = Field("theta", unit="s", frame="G474 minus host")
    read = Field("read_q", (n,), "rad", f"{axis} (read, raw encoder)")
    aim = Field(
        "aim_age_ms",
        unit="ms",
        frame=f"since the daemon received the command the {what} is following (null: no pose stream is followed; absent: a tape from before it was kept)",
    )
    return Ticks(
        Source("encoder", "tick", "each drive's last read as the host had it at the tick", (T, stamp, theta, read)),
        Source("command", "tick", "what the tick commanded", (T, sent, setpoint, aim)),
        (T, sent, setpoint, stamp, theta, read, aim),
    )
