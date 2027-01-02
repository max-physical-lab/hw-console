"""A tape's lines as an MCAP file, and back: one topic per source (hwc.tape.fields, declared by the machine's Layout). The payloads are the
tape's own line dicts (JSON, a non-finite number as null), so a reader gets the same dicts from either file, and the file opens in Foxglove and
PlotJuggler as it is.

`log_time` = `publish_time` = the line's host time (link s) in ns; a line without one takes the last (the header: the first). A tick is two
messages, /encoder and /command, paired by `sequence`. A line no source declares is kept whole on /other: nothing is dropped."""

from __future__ import annotations

import json
import struct
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import IO

from mcap.exceptions import McapError
from mcap.reader import NonSeekingReader
from mcap.writer import CompressionType, Writer

from hwc.ops import durable
from hwc.tape.fields import T, Source, Ticks
from hwc.tape.jsonsafe import json_safe
from hwc.tape.names import MCAP

_PLAIN = {"header": "env", "end": "end", "stat": "stat"}  # the lines that are not samples: one topic each, no schema of fields


@dataclass(frozen=True)
class Layout:
    """A machine's container: the MCAP profile and writer name, the schema names' `namespace`, the tick's two sources and the event sources.
    `attach(header)` gives the (name, bytes) attached with the header line (what the run ran on), before the first chunk."""

    profile: str
    library: str
    namespace: str
    ticks: Ticks
    events: tuple[Source, ...] = ()
    attach: Callable[[dict], Iterable[tuple[str, bytes]]] | None = None
    media: str = "application/json"

    @property
    def sources(self) -> tuple[Source, ...]:
        return (self.ticks.encoder, self.ticks.command, *self.events)


class _Out:
    def __init__(self, layout: Layout, writer: Writer):
        self.layout, self.writer, self.channels = layout, writer, {}
        self.topic_of = {s.line: s.topic for s in layout.events}
        self.schemas = {s.topic: s.schema() for s in layout.sources}
        self.encoder_only = tuple(f.name for f in layout.ticks.encoder.fields if f != T)
        self.ns: int | None = None  # the last line's time
        self.waiting: list[tuple[str, dict, int]] = []  # lines before the first that has a time (the header)
        self.ticks = 0

    def _channel(self, topic: str) -> int:
        if (cid := self.channels.get(topic)) is None:
            schema = self.schemas.get(topic, {"type": "object", "title": topic})
            sid = self.writer.register_schema(
                name=f"{self.layout.namespace}/{topic}", encoding="jsonschema", data=json.dumps(schema).encode()
            )
            cid = self.channels[topic] = self.writer.register_channel(
                topic=f"/{topic}", message_encoding="json", schema_id=sid
            )
        return cid

    def _write(self, topic: str, payload: dict, sequence: int) -> None:
        try:
            data = json.dumps(payload, allow_nan=False).encode()
        except ValueError:  # a NaN or inf: null, as JSON has it (the check costs a pass only for the lines that have one)
            data = json.dumps(json_safe(payload), allow_nan=False).encode()
        ns = self.ns or 0
        self.writer.add_message(self._channel(topic), log_time=ns, publish_time=ns, data=data, sequence=sequence)

    def _put(self, topic: str, payload: dict, sequence: int = 0) -> None:
        if self.ns is None:
            self.waiting.append((topic, payload, sequence))
        else:
            self._write(topic, payload, sequence)

    def flush(self) -> None:
        for held in self.waiting:
            self._write(*held)
        self.waiting.clear()

    def add(self, line: dict) -> None:
        rest = dict(line)
        kind = rest.pop("kind", None)
        t = rest.get("t", rest.get("t_ready"))
        if isinstance(t, (int, float)) and t >= 0:
            self.ns = round(t * 1e9)
            self.flush()
        if kind == "tick":
            read = {k: rest.pop(k) for k in self.encoder_only if k in rest}
            self._put(self.layout.ticks.encoder.topic, {**({"t": rest["t"]} if "t" in rest else {}), **read}, self.ticks)
            self._put(self.layout.ticks.command.topic, rest, self.ticks)
            self.ticks += 1
        elif kind in _PLAIN:
            self._put(_PLAIN[kind], rest)
        elif kind == "event" and rest.get("type") in self.topic_of:
            topic = self.topic_of[rest.pop("type")]
            self._put(topic, rest)
        else:
            self._put("other", line)


class Stream:
    """Tape lines into an MCAP file as they come. A chunk reaches the file when it holds `chunk_size` bytes: a process killed before `finish`
    loses only the chunk it was filling, and `lines` reads the rest."""

    def __init__(self, layout: Layout, raw: IO[bytes], chunk_size: int = 1024 * 1024):  # (the mcap package's own default)
        self.layout = layout
        self.writer = Writer(raw, compression=CompressionType.ZSTD, chunk_size=chunk_size)
        self.writer.start(profile=layout.profile, library=layout.library)
        self.out = _Out(layout, self.writer)

    def add(self, line: dict) -> None:
        if line.get("kind") == "header" and self.layout.attach:  # before the first chunk, so a cut file keeps it
            for name, data in self.layout.attach(line):
                self.writer.add_attachment(create_time=0, log_time=0, name=name, media_type=self.layout.media, data=data)
        self.out.add(line)

    def finish(self) -> None:
        self.out.flush()
        self.writer.finish()


def write(layout: Layout, path: Path, lines: Iterable[dict]) -> Path:
    """`lines` (tape line dicts, in their order) as one MCAP file, committed atomically; an existing `path` is FileExistsError."""
    path = Path(path)
    if path.suffix != MCAP:
        raise ValueError(f"{path}: a tape is written as a {MCAP} file")

    def body(raw: IO[bytes]) -> None:
        stream = Stream(layout, raw)
        for line in lines:
            stream.add(line)
        stream.finish()

    durable.write_file(path, body, exclusive=True)
    return path


def _until_cut(messages: Iterator) -> Iterator:
    try:
        yield from messages
    except (McapError, struct.error):  # (the record the kill cut off)
        return


def lines(layout: Layout, path: str | Path) -> Iterator[dict]:
    """The tape line dicts of an MCAP file, in the order they were written. A file cut short (its writer was killed: no footer, a chunk
    half there) reads up to the cut; the missing `end` line says it is not whole."""
    kind_of_topic = {topic: kind for kind, topic in _PLAIN.items()}
    line_of = {s.topic: s.line for s in layout.events}
    encoder, command = layout.ticks.encoder.topic, layout.ticks.command.topic
    with open(path, "rb") as f:
        tick: dict | None = None  # an /encoder message waiting for its /command
        sequence = -1
        for _, channel, message in _until_cut(
            NonSeekingReader(f, validate_crcs=True).iter_messages(log_time_order=False)
        ):
            topic, d = channel.topic.removeprefix("/"), json.loads(message.data)
            if tick is not None:
                if topic == command and message.sequence == sequence:
                    yield {**tick, **d}
                    tick = None
                    continue
                yield tick
                tick = None
            if topic == encoder:
                tick, sequence = {"kind": "tick", **d}, message.sequence
            elif topic == command:
                yield {"kind": "tick", **d}
            elif topic == "other":
                yield d
            elif topic in kind_of_topic:
                yield {"kind": kind_of_topic[topic], **d}
            else:
                yield {"kind": "event", "type": line_of[topic], **d}
        if tick is not None:
            yield tick
