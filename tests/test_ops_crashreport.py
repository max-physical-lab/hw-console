"""hwc/ops/sh/crashreport.sh: one crash loop files one issue. The issue of a signature is the one this machine recorded when it opened it
(<state>/crashes/issues.tsv), never a GitHub search (the search answers nothing for a flagged organisation: #527-#531, five issues for one
loop). A fake `gh` on PATH records every call; no test touches GitHub."""

import os
import re
import subprocess
from pathlib import Path

import pytest

TOOL = Path(__file__).resolve().parent.parent / "hwc" / "ops" / "sh" / "crashreport.sh"
FATAL = '{"ts": "2026-12-11T14:06:42.000+00:00", "level": "CRITICAL", "event": "fatal", "logger": "vision.camd", "msg": "camera died: unplugged"}'

GH = """#!/bin/sh
echo "gh $*" >> "$FAKE_CALLS"
[ -n "$FAKE_OFFLINE" ] && exit 1
case "$1 $2" in
  "repo view") exit 0 ;;
  "issue view") [ -n "$FAKE_STATE" ] || exit 1; cat "$FAKE_STATE"; exit 0 ;;
  "issue create") n=$(cat "$FAKE_NEXT"); echo $((n + 1)) > "$FAKE_NEXT"; echo "https://github.com/fake/crash-repo/issues/$n"; exit 0 ;;
  "issue comment") exit 0 ;;
  "label create") exit 0 ;;
esac
exit 2
"""


@pytest.fixture
def world(tmp_path):
    state = tmp_path / "state"
    (state / "logs").mkdir(parents=True)
    (state / "logs" / "camd.err.log").write_text(FATAL + "\n")
    bindir = tmp_path / "bin"
    bindir.mkdir()
    gh = bindir / "gh"
    gh.write_text(GH)
    gh.chmod(0o755)
    nxt = tmp_path / "next"
    nxt.write_text("9\n")  # the next issue number GitHub hands out
    state_file = tmp_path / "state-of-issue"
    state_file.write_text("OPEN\n")
    calls = tmp_path / "calls"
    env = {
        **os.environ,
        "PATH": f"{bindir}:{os.environ['PATH']}",
        "FAKE_CALLS": str(calls),
        "FAKE_NEXT": str(nxt),
        "FAKE_STATE": str(state_file),
        "CRASH_REPO": "fake/crash-repo",
    }
    return {
        "state": state,
        "env": env,
        "calls": calls,
        "state_file": state_file,
        "tmp": tmp_path,
    }


def crash(
    world, status: int = 1, errlog: str | None = FATAL
) -> subprocess.CompletedProcess:
    if errlog is not None:
        (world["state"] / "logs" / "camd.err.log").write_text(errlog + "\n")
    return subprocess.run(
        ["sh", str(TOOL), "camd", str(status), str(world["state"]), str(world["tmp"])],
        env=world["env"],
        capture_output=True,
        text=True,
        timeout=60,
    )


def crashes(world, n: int) -> None:
    """n crashes of the same signature in a row (the reporter files the 1st and every 10th of a window: 10 runs reach the next filing)."""
    for _ in range(n):
        r = crash(world)
        assert r.returncode == 0, r.stderr


def calls(world) -> list[str]:
    return world["calls"].read_text().splitlines() if world["calls"].exists() else []


def record(world) -> list[str]:
    f = world["state"] / "crashes" / "issues.tsv"
    return f.read_text().splitlines() if f.exists() else []


def test_the_first_crash_opens_an_issue_and_records_it(world):
    r = crash(world)
    assert r.returncode == 0, r.stderr
    assert [
        c for c in calls(world) if c.startswith("gh issue create")
    ] and "issues/9" in r.stderr
    assert (
        len(record(world)) == 1
        and record(world)[0].startswith("camd ")
        and record(world)[0].endswith(" 9")
    )


def test_repeats_of_an_open_signature_comment_on_the_recorded_issue_and_open_nothing(
    world,
):
    crashes(world, 20)  # filed at the 1st, the 10th and the 20th
    assert sum(c.startswith("gh issue create") for c in calls(world)) == 1, calls(world)
    assert sum(c.startswith("gh issue comment 9 ") for c in calls(world)) == 2, calls(
        world
    )


def test_no_search_is_made_for_the_signature(world):
    crashes(world, 10)
    assert not [
        c for c in calls(world) if c.startswith("gh issue list") or "--search" in c
    ], calls(world)


def test_a_closed_issue_takes_the_next_filing_as_a_new_one(world):
    crashes(world, 1)  # opens 9
    world["state_file"].write_text("CLOSED\n")
    crashes(world, 9)  # the 10th finds 9 closed: a new issue (10), recorded after it
    assert sum(c.startswith("gh issue create") for c in calls(world)) == 2
    assert record(world)[-1].endswith(" 10")
    world["state_file"].write_text("OPEN\n")
    crashes(
        world, 10
    )  # the 20th: the newest recorded one is open, the repeat comments on it
    assert [c for c in calls(world) if c.startswith("gh issue comment 10 ")]


def test_a_state_that_cannot_be_read_comments_on_the_recorded_issue(world):
    crashes(world, 1)
    world[
        "state_file"
    ].unlink()  # `gh issue view` fails: the comment is the safe side, never a second issue
    crashes(world, 9)
    assert sum(c.startswith("gh issue create") for c in calls(world)) == 1
    assert [c for c in calls(world) if c.startswith("gh issue comment 9 ")]


def test_a_missing_error_log_says_so_in_the_report(world):
    (world["state"] / "logs" / "camd.err.log").unlink(
        missing_ok=True
    )  # (a service whose stderr went elsewhere)
    r = subprocess.run(
        ["sh", str(TOOL), "camd", "1", str(world["state"]), str(world["tmp"])],
        env=world["env"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert r.returncode == 0, r.stderr
    text = next((world["state"] / "crashes").glob("report-*.md")).read_text()
    assert "The error log does not exist" in text


def test_offline_writes_the_report_and_files_nothing(world):
    """GitHub not answering (gh repo view fails): no issue is opened, commented or labelled; the report is written and says why."""
    world["env"]["FAKE_OFFLINE"] = "1"
    r = crash(world)
    assert r.returncode == 0, r.stderr
    assert "GitHub did not answer" in r.stderr and "the report is" in r.stderr
    assert calls(world) == ["gh repo view fake/crash-repo --json name"], calls(world)
    assert len(list((world["state"] / "crashes").glob("report-*.md"))) == 1
    assert record(world) == []  # nothing was filed, so nothing is recorded as filed


def test_a_probe_stop_is_reported_as_one_not_as_an_old_error_line(world):
    """One signature whatever the silence lasted; the old ERROR line stays in the body with its age."""
    error = '{"ts": "2026-12-11T07:24:00.000+00:00", "level": "ERROR", "msg": "zerocheck failed"}'
    (world["state"] / "crashes").mkdir()
    for missed in (60, 70):
        (world["state"] / "crashes" / "camd.run").write_text(f"start=1\nfrom=0\nprobe_missed={missed}\n")
        assert crash(world, 70, error).returncode == 0
    assert len({ln.split()[1] for ln in (world["state"] / "crashes" / "camd.crashes").read_text().splitlines()}) == 1
    assert "--title crash: camd: camd did not answer its probe for 60 s: stopped by the wrapper " in "\n".join(calls(world))
    text = next((world["state"] / "crashes").glob("report-*.md")).read_text()
    assert re.search(r"Last ERROR line of this run \(\d+ s before this report\):\n```\n.*zerocheck failed", text)
