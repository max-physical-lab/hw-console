"""The one line iterator of a tape, whatever file holds it: MCAP (.mcap, hwc.tape.mcap: what a recording is written as) or JSON lines
(.jsonl, .gz: recordings from before MCAP). `main` is a machine's converter command: SRC rewritten as MCAP (SRC is read, never changed; an
existing DST is refused)."""

from __future__ import annotations

import argparse
import gzip
import json
from collections.abc import Iterator
from pathlib import Path
from typing import TYPE_CHECKING

from hwc.tape.names import MCAP

if TYPE_CHECKING:
    from hwc.tape.mcap import Layout


def lines(layout: Layout, path: str | Path) -> Iterator[dict]:
    """The tape's lines as dicts, one at a time (the file is open while they are read)."""
    if str(path).endswith(MCAP):
        from hwc.tape import mcap  # lazy: a host that reads no MCAP file does not load the mcap package

        yield from mcap.lines(layout, path)
        return
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt") as f:
        for ln in f:
            if ln.strip():
                yield json.loads(ln)


def convert(layout: Layout, source: str | Path, dest: str | Path) -> Path:
    from hwc.tape import mcap  # lazy: as in `lines`

    return mcap.write(layout, Path(dest), lines(layout, source))


def main(layout: Layout, argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="a tape rewritten as MCAP")
    ap.add_argument("source")
    ap.add_argument("dest")
    a = ap.parse_args(argv)
    print(convert(layout, a.source, a.dest))
