"""Run a hub with time stamps on a stream target's way through it, for hwc.probe.drag (`--tap`). Patches nothing else, and no file of the
hub: any revision of any machine can be measured.

    python tap.py --out stamps.txt --rx pkg.mod:Class.command --set pkg.mod:Class.set -- host.server 8890 127.0.0.1 …

`--rx`: the method the server hands a page's command to (hwc.serve.machine.live:Live.command); `--set`: where the certified target reaches
the player's filter (a Stream's set). A line per stamp: `rx|set <monotonic s> <x> <y>`. Stdlib only, run as a file: it needs no installed hwc."""

from __future__ import annotations

import importlib
import os
import runpy
import sys
import time


def _hook(spec: str, wrap) -> None:
    module, _, path = spec.partition(":")
    owner = importlib.import_module(module)
    *parents, name = path.split(".")
    for p in parents:
        owner = getattr(owner, p)
    setattr(owner, name, wrap(getattr(owner, name)))


def main(argv: list[str]) -> None:
    cut = argv.index("--")
    opts = dict(zip(argv[:cut:2], argv[1:cut:2], strict=True))
    module, args = argv[cut + 1], argv[cut + 2 :]
    sys.path[0] = os.getcwd()  # as `python -m` has it, not this file's folder
    out = open(opts["--out"], "w", buffering=1)

    def stamp(kind: str, pose) -> None:
        out.write(f"{kind} {time.monotonic():.6f} {float(pose[0]):.6f} {float(pose[1]):.6f}\n")

    def rx(command):
        def command_(self, msg, page=None):
            if isinstance(msg, dict) and msg.get("type") == "stream":
                stamp("rx", msg["target"])
            return command(self, msg, page)

        return command_

    def applied(set_):
        def set__(self, pose):
            stamp("set", pose)
            return set_(self, pose)

        return set__

    _hook(opts["--rx"], rx)
    _hook(opts["--set"], applied)
    sys.argv = [module, *args]
    runpy.run_module(module, run_name="__main__", alter_sys=True)


if __name__ == "__main__":
    main(sys.argv[1:])
