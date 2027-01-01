"""A command line's words, from a row's `cli` string: which are the command's, how a listing says it, and one handed over as a single word."""

from __future__ import annotations

from hwc.serve.verbs import Verb


def command_words(cli: str) -> list[str]:
    """A row's command words: its leading lowercase tokens (placeholders are upper case, flags start with -, [ is optional)."""
    out = []
    for tok in cli.split():
        if tok[0] in "[-" or not tok.islower() or any(c in tok for c in ",=|"):
            break
        out.append(tok)
    return out


def listed(row, full: bool) -> dict:
    """A command's line in a listing (`--help`, `<head> --help`): its usage after its words; with --full, its summary's first line."""
    if full:
        text = row.summary.split("\n")[0] if isinstance(row, Verb) else ""
    else:
        text = " ".join((row.cli or "").split()[len(command_words(row.cli or "")) :])
    return (
        {"help": text.replace("%", "%%")} if text else {}
    )  # (argparse %-formats a `help` string, not a `description`)


def unsplit(argv: list[str], heads: set[str]) -> list[str]:
    """A command handed over as one word (`"mode --help"`, `"sim place"`) as the words it names: zsh does not split a variable, so a loop over
    commands sends each as the command's name. Only the command's own word, and only one that starts with a command."""
    i = 0
    while i < len(argv) and argv[i].startswith("--"):  # (the client's own options come first: --hub H, --hub=H)
        i += 1 if "=" in argv[i] else 2
    if i >= len(argv) or len(words := argv[i].split()) < 2 or words[0] not in heads:
        return argv
    return [*argv[:i], *words, *argv[i + 1 :]]
