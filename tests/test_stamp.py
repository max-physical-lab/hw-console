"""stamp: moves when an input, the consumer's code or the hwc package changes, and not otherwise."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from hwc import stamp as st
from hwc.stamp import StampError, check, closure, parts, stamp


@pytest.fixture
def tree(tmp_path):
    """A consumer tree (base) with an input, a package, an imported helper package and a module nobody imports,
    and a private copy of the hwc package to edit."""
    base = tmp_path / "src"
    (base / "app").mkdir(parents=True)
    (base / "lib").mkdir()
    (base / "app" / "__init__.py").write_text("")
    (base / "app" / "core.py").write_text('"""Doc."""\nfrom .util import f\n\ndef run(x):\n    return f(x)  # a comment\n')
    (base / "app" / "util.py").write_text("def f(x):\n    from lib import helper\n    return helper.g(x)\n")
    (base / "lib" / "__init__.py").write_text("")
    (base / "lib" / "helper.py").write_text("def g(x):\n    return x + 1\n")
    (base / "other.py").write_text("X = 1\n")
    (base / "data").mkdir()
    (base / "data" / "a.json").write_text('{"a": 1}')
    hw = tmp_path / "hwc_copy"
    shutil.copytree(st.HWC_ROOT, hw, ignore=shutil.ignore_patterns("__pycache__", "web"))
    return base, hw


def S(tree, inputs=("data/a.json",), roots=("app",)):
    base, hw = tree
    return stamp([base / i for i in inputs], list(roots), base, hw)


def test_stable_and_hex(tree):
    s = S(tree)
    assert s == S(tree) and len(s) == 64 and int(s, 16) >= 0


def test_input_change_moves_it(tree):
    base, _ = tree
    s = S(tree)
    (base / "data" / "a.json").write_text('{"a": 2}')
    assert S(tree) != s


def test_input_directory_and_new_file(tree):
    base, _ = tree
    s = S(tree, inputs=("data",))
    (base / "data" / "b.json").write_text("{}")
    assert S(tree, inputs=("data",)) != s


def test_code_change_moves_it_but_comments_and_docstrings_do_not(tree):
    base, _ = tree
    s = S(tree)
    core = base / "app" / "core.py"
    core.write_text('"""Another doc."""\n\n\nfrom .util import f\n\n\ndef run(x):\n    """Now with a docstring."""\n    # another comment\n    return f(x)\n')
    assert S(tree) == s
    core.write_text(core.read_text().replace("return f(x)", "return f(x) + 0"))
    assert S(tree) != s


def test_imports_are_followed_at_any_depth_and_unimported_code_is_not(tree):
    base, _ = tree
    s = S(tree)
    names = {p.relative_to(base.resolve()).as_posix() for p in closure(["app"], base)}
    assert names == {"app/__init__.py", "app/core.py", "app/util.py", "lib/__init__.py", "lib/helper.py"}  # util imports lib inside a function
    (base / "other.py").write_text("X = 2\n")
    assert S(tree) == s
    (base / "lib" / "helper.py").write_text("def g(x):\n    return x + 2\n")
    assert S(tree) != s


def test_a_new_import_pulls_a_module_in(tree):
    base, _ = tree
    s = S(tree)
    (base / "app" / "util.py").write_text("import other\n\ndef f(x):\n    return x\n")
    s2 = S(tree)
    (base / "other.py").write_text("X = 3\n")
    assert S(tree) != s2 != s


def test_moving_code_changes_it(tree):
    base, _ = tree
    s = S(tree)
    shutil.move(base / "app" / "util.py", base / "app" / "util2.py")
    (base / "app" / "core.py").write_text((base / "app" / "core.py").read_text().replace(".util", ".util2"))
    assert S(tree) != s


def test_hwc_package_change_moves_it_and_parts_say_which(tree):
    base, hw = tree
    before = parts([base / "data" / "a.json"], ["app"], base, hw)
    s = S(tree)
    f = hw / "tol.py"
    f.write_text(f.read_text() + "\nSOMETHING = 1\n")
    after = parts([base / "data" / "a.json"], ["app"], base, hw)
    assert S(tree) != s and [k for k in before if before[k] != after[k]] == ["hwc"]
    f.write_text(f.read_text().replace("\nSOMETHING = 1\n", ""))
    assert S(tree) == s
    shutil.move(hw / "tol.py", hw / "tol2.py")  # moved, not edited
    assert S(tree) != s


def test_hwc_schema_change_moves_it(tree):
    _, hw = tree
    s = S(tree)
    f = hw / "schema" / "run.schema.json"
    f.write_text(f.read_text() + " ")
    assert S(tree) != s


def test_default_hwc_root_is_the_installed_package_and_location_does_not_matter(tree):
    base, _ = tree
    assert stamp([base / "data" / "a.json"], ["app"], base) == S(tree)  # the copy has the same content at another path


def test_errors_name_the_fix(tree):
    base, hw = tree
    with pytest.raises(StampError, match="neither a package directory nor a module"):
        stamp([base / "data"], ["nope"], base, hw)
    with pytest.raises(StampError, match="does not exist"):
        stamp([base / "gone.json"], ["app"], base, hw)
    (base / "app" / "broken.py").write_text("def (:\n")
    with pytest.raises(StampError, match="cannot be parsed"):
        stamp([base / "data"], ["app"], base, hw)


def test_check(tree, tmp_path):
    s = S(tree)
    p = tmp_path / "product.json"
    p.write_text(json.dumps({"stamp": s, "x": 1}))
    check(p, s)
    with pytest.raises(StampError, match="is stale"):
        check(p, "0" * 64)
    p.write_text("{}")
    with pytest.raises(StampError, match="carries no stamp"):
        check(p, s)
    with pytest.raises(StampError, match="cannot read"):
        check(Path(tmp_path / "gone.json"), s)
    p.write_text("[")
    with pytest.raises(StampError, match="not valid JSON"):
        check(p, s)
