"""Orchestrator task parsing. Does not launch the Cursor CLI."""

from pathlib import Path

from overnight import assess, parse_tasks

ROOT = Path(__file__).resolve().parents[1]


def test_real_roadmap_is_runnable_at_publish_step():
    tasks = parse_tasks((ROOT / "docs" / "TASKS.md").read_text(encoding="utf-8"))
    report = assess(tasks)
    assert report.kind == "run"
    assert report.task is not None
    assert report.task.id == "T07"


def test_complete_and_blocked_graphs():
    done = """
## T01 — One
- status: done
- priority: 1
- depends_on: none
"""
    assert assess(parse_tasks(done)).kind == "complete"

    blocked = """
## T01 — Need a person
- status: blocked
- priority: 1
- depends_on: none
## T02 — Waiting
- status: todo
- priority: 2
- depends_on: T01
"""
    assert assess(parse_tasks(blocked)).kind == "blocked"


def test_in_progress_wins_and_empty_file_is_invalid():
    text = """
## T02 — Later
- status: todo
- priority: 1
- depends_on: none
## T01 — Half
- status: in_progress
- priority: 5
- depends_on: none
"""
    report = assess(parse_tasks(text))
    assert report.task is not None and report.task.id == "T01"
    assert assess(parse_tasks("# Nothing here\n")).kind == "invalid"


def test_unknown_status_is_invalid():
    text = """
## T01 — Odd
- status: finished
- priority: 1
- depends_on: none
"""
    assert assess(parse_tasks(text)).kind == "invalid"
