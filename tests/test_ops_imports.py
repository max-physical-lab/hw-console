"""hwc.ops is stdlib plus psutil: no mujoco, no aiohttp (nor numpy, nor jsonschema) at import, so a shell tool, a launchd job or a spawned
worker that imports it pays for none of them. Each module is imported in a fresh interpreter: another test's imports cannot hide a violation."""

import pkgutil
import subprocess
import sys

import pytest

import hwc.ops

HEAVY = ("mujoco", "aiohttp", "numpy", "jsonschema")
MODULES = [m.name for m in pkgutil.walk_packages(hwc.ops.__path__, "hwc.ops.")] + ["hwc.serve.lifecycle"]


def test_the_modules_are_found():
    assert {"hwc.ops.durable", "hwc.ops.owner", "hwc.ops.config", "hwc.ops.ops_cli"} <= set(MODULES)


@pytest.mark.parametrize("module", MODULES)
def test_import_is_light(module):
    code = f"import sys, {module}; bad = [m for m in {HEAVY!r} if m in sys.modules]; sys.exit(1 if bad else 0)"
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert r.returncode == 0, f"{module} imports a heavy module {HEAVY}: {r.stderr}"
