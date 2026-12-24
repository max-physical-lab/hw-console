"""The table sections the shell tools read (assets, deploy, backup, power): each key is typed and each problem names where, what and a fix."""

import copy

import pytest

from hwc.ops import config
from tests.test_ops_endpoints import OPS

SECTIONS = {
    "assets": {"dirs": ["web/assets"], "marker": "web/assets/rig.json", "fresh_cmd": "uv run check", "build_cmd": "make assets", "clone_from": ["a"]},
    "deploy": {"gated": ["real"], "gate_cmd": "uv run hwc ops gate", "check_cmd": "true", "estimate_cmd": "true", "live_cmd": "true", "legacy": {"sim": "arm-live"}},
    "backup": {"dest": "/Volumes/x/arm", "log_max_mb": 50, "archive": {"globs": ["links/*.raw.*"], "local_h": 12, "index": "links/ARCHIVED.sha256"}},
    "power": {"driving": ["live"], "safe": ["off"], "release_holds_pose": True},
}


def problems(**sections: object) -> dict[str, str]:
    return {p.where: p.message for p in config.check_ops(copy.deepcopy(OPS) | sections)}


def test_the_example_sections_are_well_formed():
    assert problems(**SECTIONS) == {}


@pytest.mark.parametrize(
    "section,change,where,text",
    [
        ("assets", {"dirs": "web"}, "assets.dirs", "expected list"),
        ("assets", {"dirs": [1]}, "assets.dirs", "list of strings"),
        ("assets", {"dirs": [], "marker": "m"}, "assets.dirs", "no directory is listed"),
        ("deploy", {"gated": [3]}, "deploy.gated", "list of strings"),
        ("deploy", {"legacy": {"ghost": "x"}}, "deploy.legacy.ghost", "not a service"),
        ("deploy", {"legacy": {"sim": 3}}, "deploy.legacy.sim", "directory name"),
        ("deploy", {"check_cmd": 1}, "deploy.check_cmd", "expected str"),
        ("deploy", {"live_cmd": 1}, "deploy.live_cmd", "expected str"),
        ("backup", {"log_max_mb": "big"}, "backup.log_max_mb", "expected int"),
        ("backup", {"archive": {"local_h": "x"}}, "backup.archive.local_h", "expected int"),
        ("backup", {"archive": {"globs": [1]}}, "backup.archive.globs", "list of strings"),
        ("power", {"driving": "live"}, "power.driving", "expected list"),
        ("power", {"safe": [0]}, "power.safe", "list of strings"),
        ("power", {"release_holds_pose": "yes"}, "power.release_holds_pose", "expected bool"),
        ("power", {"release_holds_pose": 1}, "power.release_holds_pose", "expected bool"),
        ("power", {"typo": 1}, "power.typo", "unknown key"),
    ],
)
def test_each_section_problem_names_where_and_what(section, change, where, text):
    got = problems(**{section: SECTIONS[section] | change} if section != "assets" or "marker" in change else {section: change})
    assert where in got and text in got[where], got


def test_service_post_deploy_must_be_a_service():
    svc = copy.deepcopy(OPS["services"])
    svc["real"]["post_deploy"] = "ghost"
    assert "not a service" in problems(services=svc)["services.real.post_deploy"]
    svc["real"]["post_deploy"] = "cam"
    assert problems(services=svc) == {}
