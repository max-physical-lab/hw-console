"""Build port.c and the core into one program for a machine.

    python -m hwc.motor.linux.build --machine <dir of machine.h and board.h> --out <program> [--target aarch64-linux-gnu.2.36]

`--target` cross-compiles with zig; without it the system's C compiler builds for this computer (what SIM runs)."""

from __future__ import annotations

import argparse
import os
import subprocess
import zlib
from pathlib import Path

from hwc.motor.fwcfg import CORE

HERE = Path(__file__).resolve().parent
ZIG = ("uvx", "--from", "ziglang==0.17.1", "python-zig", "cc", "-target")
FLAGS = (
    "-std=c11",
    "-D_GNU_SOURCE",
    "-O2",
    "-g",
    "-ffp-contract=off",
    "-Wall",
    "-Wextra",
    "-Werror=implicit-function-declaration",
    "-Wno-unused-parameter",
    "-DFW_BUS_STAMPS=0",
)


def sources() -> list[Path]:
    return [*sorted(CORE.glob("*.c")), HERE / "port.c"]


def build(machine: Path, out: Path, target: str = "") -> int:
    """Write `out` and return the id it reports (a crc of everything that went into it)."""
    crc = zlib.crc32(" ".join((*FLAGS, target)).encode())
    for f in [
        *sources(),
        *sorted(CORE.glob("*.h")),
        machine / "machine.h",
        machine / "board.h",
    ]:
        crc = zlib.crc32(f.read_bytes(), crc)
    cc = [*ZIG, target] if target else [os.environ.get("CC", "cc")]
    out.parent.mkdir(parents=True, exist_ok=True)
    includes = [f"-I{CORE}", f"-I{machine}"]
    subprocess.run(
        [
            *cc,
            *FLAGS,
            f"-DFW_ID={crc:#010x}U",
            *includes,
            *map(str, sources()),
            "-lm",
            "-lpthread",
            "-o",
            str(out),
        ],
        check=True,
    )
    return crc


def main() -> None:
    p = argparse.ArgumentParser(description="the Linux controller of one machine")
    p.add_argument("--machine", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--target", default="")
    a = p.parse_args()
    print(f"FW_ID {build(a.machine.resolve(), a.out, a.target):#010x}")


if __name__ == "__main__":
    main()
