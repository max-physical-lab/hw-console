"""The wheel carries what a consumer needs of hwc.ops: py.typed (PEP 561, so a consumer's strict type check reads the annotations) and every
module. A build from the working tree, not an import from it: the wheel is what a git-rev consumer installs."""

import shutil
import subprocess
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_the_wheel_has_py_typed_and_the_ops_modules(tmp_path):
    assert shutil.which("uv"), "uv is how hwc is built"
    subprocess.run(["uv", "build", "--wheel", "--out-dir", str(tmp_path)], cwd=ROOT, check=True, capture_output=True, text=True)
    (wheel,) = tmp_path.glob("hwc-*.whl")
    names = set(zipfile.ZipFile(wheel).namelist())
    assert "hwc/py.typed" in names
    on_disk = {p.relative_to(ROOT).as_posix() for p in (ROOT / "hwc" / "ops").rglob("*") if p.is_file() and "__pycache__" not in p.parts}
    assert on_disk <= names, f"in hwc/ops but not in the wheel: {sorted(on_disk - names)}"
    assert "hwc/serve/lifecycle.py" in names
    assert {"hwc/ops/sh/deploy.sh", "hwc/ops/sh/ops-lib.sh", "hwc/ops/sh/plat.sh"} <= names, "the shell tools `hwc ops <tool>` execs"
