"""hwc.serve.app's Config for a machine's session: nothing is kept (the machine is the state), and a host that died is not rebuilt by
the next page: the server restarts."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from hwc.serve.app import Config, Session


def session_config(build: Callable[[Callable[[dict], None]], Session], **settings: Any) -> Config:
    """`build`: emit -> the machine's session; `settings`: Config's other fields."""
    last: list[Session] = []

    def make(emit: Callable[[dict], None]) -> Session:
        if last and last[0].fatal:
            raise RuntimeError("the host died: restart the server (its drives were told stop)")
        last[:] = [build(emit)]
        return last[0]

    return Config(build=make, **settings)
