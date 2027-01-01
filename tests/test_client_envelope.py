"""hwc.client.envelope: the one document a command ends with, also when the reader left early."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from hwc.client import envelope

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    "doc,code",
    [
        ("envelope.success('status', {'a': 'b' * 1_000_000}, None)", 0),
        ("envelope.failure('move', 'refused', 'b' * 1_000_000, None)", envelope.REFUSED),
    ],
)
def test_a_reader_that_left_ends_the_command_with_its_own_code_and_no_traceback(doc, code):
    """A cold agent piped an answer into a program that read nothing: two chained tracebacks, 4 KB of them, over the command's own result."""
    program = f"from hwc.client import envelope; envelope.emit({doc})"
    with subprocess.Popen([sys.executable, "-c", program], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as p:
        assert p.stdout and p.stderr
        p.stdout.close()
        said = p.stderr.read()
    assert (p.returncode, said) == (code, b"")
