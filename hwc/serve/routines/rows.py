"""The `routines` rows of a verb table: compile a generator's parameters, read, list, save and delete a routine. None of them touches the machine (a
compile walks a copy of it, a save writes a file), so none takes the lease or a power state. The handler is registry.py's; running a saved routine is
the machine's own verb."""

from __future__ import annotations

from typing import Any

from hwc.serve.verbs import ClientOpt, Verb, args

SAVE = ClientOpt(
    "save",
    "str",
    "save what was compiled as NAME, if it may run (and with `--tol` is predicted to hold): no id to copy",
    "NAME",
)
FULL = ClientOpt(
    "full",
    "flag",
    "print the preview, recipe and stamp too (the command line leaves them out)",
)


def rows(
    generators: str,
    judged: str = "judged for this machine and stamped",
    said: str = "",
    client_opts: tuple[ClientOpt, ...] = (),
    options: str = "",
) -> tuple[Verb, ...]:
    """The five rows. `generators`: the names, for the help; `judged`: what a compile does with the table; `said`, `client_opts`, `options`: what a
    machine's command line adds to a compile."""
    quiet: dict[str, Any] = dict(lease="free", paused_ok=True, data=True, drives=False, scope="motion")
    read: dict[str, Any] = dict(lease="free", paused_ok=True, data=True, observe=True)
    return (
        Verb(
            "routines",
            "compile",
            **quiet,  # a plan drives nothing: it is asked at each pause in editing, paused or not
            args=args("gen:str@ params:json req?:int"),
            client_opts=(FULL, SAVE, *client_opts),
            cli=f"routines compile GEN --params JSON|FILE|k=v [--req N] [--full]{options} [--save NAME]",  # GEN: the generators
            summary=f"compile a generator (GEN: {generators}) into a routine: {judged}, with its own id. --params: JSON, a FILE, or k=v; `{{}}`: the defaults. Not run; saved only with `--save NAME` (`saved`, or `not_saved` with why).{said}",
        ),
        Verb(
            "routines",
            "get",
            **read,
            args=args("name:slug@"),
            cli="routines get NAME",
            summary="a saved routine's document (id, size, spacing, peak, recipe, a small preview, the conditions it was compiled under), answered to this page: {type: routines, action: got, data: {routine}}",
        ),
        Verb(
            "routines",
            "list",
            **read,
            args=args(""),
            cli="routines list",
            summary="every saved routine of this hub's catalogue, answered to this page: {type: routines, action: listed, data: {routines}}",
        ),
        Verb(
            "routines",
            "save",
            **quiet,
            args=args("name:slug@ compiled:str"),
            cli="routines save NAME --compiled ID",
            summary="save the routine a compile answered with (`compiled`: its id; this hub keeps the last few) as NAME, with the conditions it was compiled under. A name that is taken by another routine is refused; the same compiled routine already saved (under this name or another) is not stored twice, and the command line answers it with the name it is under: `result.name`",
        ),
        Verb(
            "routines",
            "delete",
            **quiet,
            args=args("name:slug@"),
            cli="routines delete NAME",
            summary="move a saved routine's two files to the routines folder's .trash (never an unlink)",
        ),
    )
