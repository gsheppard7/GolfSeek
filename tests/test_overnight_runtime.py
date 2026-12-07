"""Orchestrator runtime helpers. These tests do not launch an agent session."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from overnight import (
    DEFAULT_MODEL,
    EXIT_COMPLETE,
    agent_output_is_auth_failure,
    cli_login_problem,
    Limits,
    ModelChoice,
    RunRecord,
    SingleInstance,
    choose_model,
    configuration_lines,
    documented_parameter_keys,
    kill_process_group,
    parse_model_catalog,
    parse_model_spec,
    render_report,
    worktree_fingerprint,
)

HELP = """
Usage: agent [options]
  --model <model>  Model to use. Parameterized models accept quoted bracket overrides, e.g. --model 'claude-opus-4-8[context=1m,effort=high,fast=false]'
  --print
"""

CATALOG = """
Available models

composer-2.5 - Composer
other-model - Other (default)

Tip: use --model <id>
"""

GIT_ENV = {
    **os.environ,
    "GIT_AUTHOR_NAME": "Overnight Test",
    "GIT_AUTHOR_EMAIL": "overnight@example.com",
    "GIT_COMMITTER_NAME": "Overnight Test",
    "GIT_COMMITTER_EMAIL": "overnight@example.com",
}


def _git(root: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=root, check=True, env=GIT_ENV, capture_output=True, text=True)


def _repo(tmp_path: Path) -> Path:
    _git(tmp_path, "init")
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "TASKS.md").write_text(
        "## T01 — One\n- status: todo\n- priority: 1\n- depends_on: none\n",
        encoding="utf-8",
    )
    (tmp_path / "note.txt").write_text("a\n", encoding="utf-8")
    return tmp_path


def test_commit_counts_as_progress_when_the_worktree_is_clean(tmp_path: Path):
    root = _repo(tmp_path)
    before_commit = worktree_fingerprint(root)
    _git(root, "add", "note.txt", "docs/TASKS.md")
    staged = worktree_fingerprint(root)
    assert staged != before_commit
    _git(root, "commit", "-m", "first")
    first = worktree_fingerprint(root)
    assert first != staged
    (root / "note.txt").write_text("b\n", encoding="utf-8")
    dirty = worktree_fingerprint(root)
    assert dirty != first
    _git(root, "add", "note.txt")
    _git(root, "commit", "-m", "second")
    second = worktree_fingerprint(root)
    status = subprocess.run(["git", "status", "--porcelain"], cwd=root, check=True, capture_output=True, text=True)
    assert status.stdout == ""
    assert second != first


def test_task_status_change_counts_as_progress(tmp_path: Path):
    root = _repo(tmp_path)
    _git(root, "add", ".")
    _git(root, "commit", "-m", "tasks")
    before = worktree_fingerprint(root)
    text = (root / "docs" / "TASKS.md").read_text(encoding="utf-8").replace("todo", "done")
    (root / "docs" / "TASKS.md").write_text(text, encoding="utf-8")
    assert worktree_fingerprint(root) != before


def test_single_instance_lock_rejects_a_second_holder(tmp_path: Path):
    path = tmp_path / "logs" / "overnight" / "orchestrator.lock"
    first = SingleInstance(path)
    second = SingleInstance(path)
    first.acquire()
    with pytest.raises(RuntimeError, match="Another overnight"):
        second.acquire()
    first.release()
    second.acquire()
    second.release()


def test_kill_process_group_stops_the_child():
    proc = subprocess.Popen(["sleep", "30"], start_new_session=True)
    kill_process_group(proc, grace=2)
    assert proc.poll() is not None
    assert proc.returncode != 0


def test_model_parameters_match_cli_help_and_default_is_composer():
    assert documented_parameter_keys(HELP) == ("context", "effort", "fast")
    model_id, params = parse_model_spec("composer-2.5[effort=low]", ("context", "effort", "fast"))
    assert model_id == "composer-2.5"
    assert params == (("effort", "low"),)
    with pytest.raises(ValueError, match="not documented"):
        parse_model_spec("composer-2.5[reasoning=high]", ("context", "effort", "fast"))
    assert "composer-2.5" in parse_model_catalog(CATALOG)
    chosen = choose_model(None, HELP, "Error: Authentication required\n", False)
    assert chosen.spec == DEFAULT_MODEL == "composer-2.5"
    assert "authentication" in chosen.catalog
    listed = choose_model(None, HELP, CATALOG, True)
    assert listed.model_id == "composer-2.5"
    fallback = choose_model(None, HELP, "Available models\n\nother-model - Other (default)\n", True)
    assert fallback.model_id == "other-model"


def test_installed_cli_documents_the_same_parameter_keys():
    cli = subprocess.run(["cursor-agent", "--help"], check=False, capture_output=True, text=True)
    if cli.returncode != 0:
        pytest.skip("cursor-agent --help failed")
    assert documented_parameter_keys(cli.stdout + "\n" + cli.stderr) == ("context", "effort", "fast")
    models = subprocess.run(["cursor-agent", "models"], check=False, capture_output=True, text=True)
    if models.returncode != 0:
        chosen = choose_model(None, cli.stdout, models.stdout + models.stderr, False)
        assert chosen.spec == "composer-2.5"


def test_missing_login_stops_before_a_stall():
    message = cli_login_problem("Not logged in\n", {})
    assert message is not None
    assert "cursor-agent login" in message
    assert cli_login_problem("Not logged in\n", {"CURSOR_API_KEY": "present"}) is None
    assert cli_login_problem("Logged in as a@example.com\n", {}) is None
    assert agent_output_is_auth_failure("Error: Authentication required. Please run 'agent login' first.\n")


def test_report_records_the_stop_reason_and_four_hour_default(tmp_path: Path):
    limits = Limits(total_seconds=4 * 60 * 60, agent_seconds=30 * 60, iterations=100, stall_limit=3, poll_seconds=5)
    model = ModelChoice(
        spec="composer-2.5",
        model_id="composer-2.5",
        parameters=(),
        source="test",
        parameter_keys=("context", "effort", "fast"),
        catalog="unavailable",
    )
    lines = configuration_lines(cli="cursor-agent", limits=limits, model=model, dry_run=True)
    assert any(line == "max hours: 4" for line in lines)
    assert any(line.startswith("model: composer-2.5") for line in lines)
    record = RunRecord(reason="STOP file exists", exit_code=4, iterations_started=2, last_task="T07")
    text = render_report(record=record, config_lines=lines, next_task="T07")
    assert "stop reason: STOP file exists" in text
    assert "exit code: 4" in text
    assert "max hours: 4" in text
    assert EXIT_COMPLETE == 0
