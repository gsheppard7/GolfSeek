#!/usr/bin/env python3
"""Launch fresh Cursor CLI sessions until GolfSeek is done, blocked, or out of time.

Limits (defaults, overridable at the command line):

- total runtime: 4 hours, measured with time.monotonic
- one agent: 30 minutes
- iterations: 100

Each session is a new process group. A STOP file in the repository root ends
the run, including while an agent is still executing. The next session starts
only after the previous process has exited.

Stop conditions this script detects:

- every task in docs/TASKS.md is done
- no task is runnable because the rest are blocked or depend on blocked work
- the task file is missing or not parseable
- several iterations in a row change neither HEAD, tracked diffs, nor task status
- the time limit or iteration limit is reached
- a STOP file exists
"""

from __future__ import annotations

import argparse
import atexit
import fcntl
import hashlib
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

# --- limits -----------------------------------------------------------------

MAX_TOTAL_SECONDS = 4 * 60 * 60
MAX_AGENT_SECONDS = 30 * 60
MAX_ITERATIONS = 100
STALL_LIMIT = 3
POLL_SECONDS = 5
TERMINATE_GRACE_SECONDS = 10

CLI_NAME = "cursor-agent"
TASKS_PATH = Path("docs/TASKS.md")
LOG_DIR = Path("logs/overnight")
LOCK_PATH = LOG_DIR / "orchestrator.lock"
REPORT_PATH = Path("docs/OVERNIGHT_REPORT.md")
STOP_NAME = "STOP"

# This CLI build rewrites the slug composer-2 to composer-2.5. There is no
# separate --effort or --context flag; those keys belong inside --model.
DEFAULT_MODEL = "composer-2.5"
MODEL_PARAM_KEYS = ("context", "effort", "fast")

REQUIRED_HELP_FLAGS = ("--print", "--force", "--trust", "--workspace", "--output-format", "--model")

ANSI = re.compile(r"\x1b\[[0-9;]*m")
MODEL_SPEC = re.compile(r"^(?P<id>[A-Za-z0-9][A-Za-z0-9._:-]*)(?:\[(?P<params>[^\]]*)\])?$")
MODEL_LINE = re.compile(r"^(\S+)")

EXIT_COMPLETE = 0
EXIT_ERROR = 1
EXIT_BLOCKED = 2
EXIT_STALL = 3
EXIT_STOP_FILE = 4
EXIT_TIME = 5
EXIT_ITERATIONS = 6
EXIT_INTERRUPT = 130

HEADING = re.compile(r"^##\s+(T[A-Z0-9]+)\s+[—–-]\s+(.+?)\s*$")
FIELD = re.compile(r"^-\s+([a-z_]+):\s*(.*?)\s*$")
DONE = {"done"}
RUNNABLE = {"todo", "in_progress"}
BLOCKED = {"blocked"}


@dataclass(frozen=True)
class Task:
    id: str
    title: str
    status: str
    priority: int
    depends_on: tuple[str, ...]
    line: int


@dataclass
class Assessment:
    kind: str
    reason: str
    task: Task | None = None
    tasks: list[Task] = field(default_factory=list)


@dataclass
class Limits:
    total_seconds: float
    agent_seconds: float
    iterations: int
    stall_limit: int
    poll_seconds: float


@dataclass(frozen=True)
class ModelChoice:
    spec: str
    model_id: str
    parameters: tuple[tuple[str, str], ...]
    source: str
    parameter_keys: tuple[str, ...]
    catalog: str


@dataclass
class RunRecord:
    reason: str = "not finished"
    exit_code: int | None = None
    iterations_started: int = 0
    last_task: str = ""
    agent_exits: list[str] = field(default_factory=list)
    started_at: str = ""
    elapsed_seconds: float = 0.0


def parse_depends(raw: str) -> tuple[str, ...]:
    text = raw.strip()
    if text.lower() in {"", "none", "—", "-"}:
        return ()
    parts = [part.strip() for part in text.split(",")]
    return tuple(part for part in parts if part and part.lower() != "none")


def parse_tasks(text: str) -> list[Task]:
    """Parse task headings and their status fields from docs/TASKS.md."""
    tasks: list[Task] = []
    current: dict | None = None

    def finish() -> None:
        if current is None:
            return
        status = str(current.get("status", "")).strip().lower()
        try:
            priority = int(str(current.get("priority", "100")).strip())
        except ValueError as exc:
            raise ValueError(f"{current['id']} has a non-integer priority") from exc
        tasks.append(
            Task(
                id=current["id"],
                title=current["title"],
                status=status,
                priority=priority,
                depends_on=parse_depends(str(current.get("depends_on", "none"))),
                line=int(current["line"]),
            )
        )

    for lineno, line in enumerate(text.splitlines(), start=1):
        heading = HEADING.match(line)
        if heading:
            finish()
            current = {
                "id": heading.group(1),
                "title": heading.group(2),
                "line": lineno,
                "status": "",
                "priority": "100",
                "depends_on": "none",
            }
            continue
        if current is None:
            continue
        field_match = FIELD.match(line)
        if field_match:
            current[field_match.group(1)] = field_match.group(2)
    finish()
    ids = [task.id for task in tasks]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate task ids in TASKS.md")
    return tasks


def assess(tasks: list[Task]) -> Assessment:
    """Decide whether to launch another agent, or why the run should stop."""
    if not tasks:
        return Assessment("invalid", "docs/TASKS.md has no tasks; refusing to treat that as complete.")
    known = {task.id for task in tasks}
    unknown_status = [task for task in tasks if task.status not in DONE | RUNNABLE | BLOCKED]
    if unknown_status:
        listed = ", ".join(f"{task.id}={task.status or 'missing'}" for task in unknown_status)
        return Assessment("invalid", f"unrecognized task status: {listed}")
    missing_deps = []
    for task in tasks:
        for dep in task.depends_on:
            if dep not in known:
                missing_deps.append(f"{task.id}->{dep}")
    if missing_deps:
        return Assessment("invalid", "unknown dependencies: " + ", ".join(missing_deps))

    by_id = {task.id: task for task in tasks}
    if all(task.status in DONE for task in tasks):
        return Assessment("complete", "every task is done", tasks=tasks)

    visiting: set[str] = set()
    visiting_stack: list[str] = []

    def state(task_id: str) -> str:
        """Return done, runnable, blocked, or stuck."""
        task = by_id[task_id]
        if task.status in DONE:
            return "done"
        if task_id in visiting:
            cycle = " -> ".join(visiting_stack + [task_id])
            raise ValueError(f"dependency cycle: {cycle}")
        visiting.add(task_id)
        visiting_stack.append(task_id)
        dep_states = [state(dep) for dep in task.depends_on]
        visiting.remove(task_id)
        visiting_stack.pop()
        if task.status in BLOCKED:
            return "blocked"
        if any(item in {"blocked", "stuck"} for item in dep_states):
            return "stuck"
        if all(item == "done" for item in dep_states):
            return "runnable"
        return "stuck"

    try:
        states = {task.id: state(task.id) for task in tasks}
    except ValueError as exc:
        return Assessment("invalid", str(exc))

    runnable = [task for task in tasks if states[task.id] == "runnable"]
    if runnable:
        runnable.sort(key=lambda task: (0 if task.status == "in_progress" else 1, task.priority, task.id))
        chosen = runnable[0]
        return Assessment("run", f"next task is {chosen.id}", task=chosen, tasks=tasks)
    return Assessment(
        "blocked",
        "no runnable task remains; unfinished work is blocked or waiting on blocked work",
        tasks=tasks,
    )


def format_clock(seconds: float) -> str:
    total = max(0, int(seconds))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"


def _ignored_repo_path(path: str) -> bool:
    name = path.strip().strip('"')
    if " -> " in name:
        name = name.split(" -> ", 1)[1].strip()
    return (
        name.startswith("logs/")
        or name == STOP_NAME
        or name == REPORT_PATH.as_posix()
        or "node_modules/" in name
        or "__pycache__/" in name
    )


def _git_text(root: Path, args: list[str]) -> tuple[int, str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=root,
        check=False,
        capture_output=True,
        text=True,
    )
    return proc.returncode, proc.stdout


def task_status_digest(root: Path) -> str:
    """Stable id:status lines. A status edit counts as progress even if Git ignores the file."""
    path = root / TASKS_PATH
    if not path.is_file():
        return "tasks missing"
    try:
        tasks = parse_tasks(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        return f"tasks invalid: {exc}"
    return "\n".join(f"{task.id}:{task.status}" for task in tasks)


def worktree_fingerprint(root: Path) -> str:
    """Hash HEAD, tracked diffs, untracked paths, and task statuses.

    A successful commit advances HEAD while `git status` is clean, so a
    status-only hash would treat that commit as a stall.
    """
    digest = hashlib.sha256()
    code, head = _git_text(root, ["rev-parse", "HEAD"])
    digest.update(b"HEAD\n")
    digest.update((head.strip() if code == 0 else "none").encode())
    digest.update(b"\n")
    if code == 0:
        for label, args in (
            ("diff", ["diff", "--binary", "HEAD"]),
            ("cached", ["diff", "--cached", "--binary"]),
        ):
            diff_code, diff = _git_text(root, args)
            digest.update(label.encode() + b"\n")
            if diff_code == 0:
                digest.update(diff.encode())
    status_code, status = _git_text(root, ["status", "--porcelain", "-uall"])
    digest.update(b"status\n")
    if status_code == 0:
        for line in status.splitlines():
            path = line[3:] if len(line) > 3 else line
            if _ignored_repo_path(path):
                continue
            digest.update(line.encode())
            digest.update(b"\n")
    else:
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if _ignored_repo_path(rel):
                continue
            stat = path.stat()
            digest.update(f"{rel}:{stat.st_size}:{stat.st_mtime_ns}\n".encode())
    digest.update(b"tasks\n")
    digest.update(task_status_digest(root).encode())
    return digest.hexdigest()


def strip_ansi(text: str) -> str:
    return ANSI.sub("", text)


def documented_parameter_keys(help_text: str) -> tuple[str, ...]:
    """Keys this CLI documents inside a --model id[key=value] spec."""
    plain = strip_ansi(help_text)
    if "--model" not in plain:
        raise ValueError("Cursor CLI help does not document --model")
    found = []
    for match in re.finditer(r"\[([A-Za-z0-9,=._-]+)\]", plain):
        body = match.group(1)
        if "=" not in body:
            continue
        for piece in body.split(","):
            key = piece.split("=", 1)[0].strip()
            if key and key not in found:
                found.append(key)
    if not found:
        raise ValueError("Cursor CLI help does not document model parameter keys")
    return tuple(found)


def parse_model_spec(spec: str, allowed_keys: tuple[str, ...]) -> tuple[str, tuple[tuple[str, str], ...]]:
    match = MODEL_SPEC.match(spec.strip())
    if not match:
        raise ValueError(f"model spec {spec!r} is not id or id[key=value,...]")
    params: list[tuple[str, str]] = []
    raw = match.group("params")
    if raw:
        for piece in raw.split(","):
            if "=" not in piece:
                raise ValueError(f"model parameter {piece!r} is missing a value")
            key, value = piece.split("=", 1)
            key, value = key.strip(), value.strip()
            if key not in allowed_keys:
                raise ValueError(
                    f"model parameter {key!r} is not documented by this CLI ({', '.join(allowed_keys)})"
                )
            if not value:
                raise ValueError(f"model parameter {key!r} has an empty value")
            params.append((key, value))
    return match.group("id"), tuple(params)


def parse_model_catalog(text: str) -> tuple[str, ...]:
    """Ids from `cursor-agent models`. Empty when the command did not list any."""
    ids: list[str] = []
    for line in strip_ansi(text).splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("Available models") or stripped.startswith("Tip:"):
            continue
        if "Authentication required" in stripped or stripped.startswith("Error:"):
            continue
        match = MODEL_LINE.match(stripped)
        if not match:
            continue
        token = match.group(1)
        if token.startswith("-") or token in {"or", "use"}:
            continue
        ids.append(token)
    return tuple(dict.fromkeys(ids))


def choose_model(requested: str | None, help_text: str, models_text: str, models_ok: bool) -> ModelChoice:
    keys = documented_parameter_keys(help_text)
    catalog_ids = parse_model_catalog(models_text) if models_ok else ()
    if models_ok and not catalog_ids:
        catalog = "cursor-agent models returned no ids"
    elif models_ok:
        catalog = f"{len(catalog_ids)} ids from cursor-agent models"
    elif "Authentication required" in models_text or "Authentication failed" in models_text:
        catalog = "cursor-agent models unavailable (authentication required)"
    else:
        catalog = "cursor-agent models failed"
    if requested:
        model_id, params = parse_model_spec(requested, keys)
        if catalog_ids and model_id not in catalog_ids:
            raise ValueError(f"{model_id} is not in the account model list")
        spec = requested.strip()
        source = "command line"
    else:
        model_id = DEFAULT_MODEL
        if catalog_ids and model_id not in catalog_ids:
            marked = [line.strip() for line in strip_ansi(models_text).splitlines() if "(default)" in line]
            picked = MODEL_LINE.match(marked[0]) if marked else None
            if picked:
                model_id = picked.group(1)
                source = "account default from cursor-agent models; composer-2.5 was not listed"
            else:
                raise ValueError("composer-2.5 is not in the account model list and no default is marked")
        else:
            source = (
                "CLI slug composer-2.5 (this build rewrites composer-2 to it); account catalog was not listed"
                if not catalog_ids
                else "composer-2.5 is in the account model list"
            )
        params = ()
        spec = model_id
    return ModelChoice(
        spec=spec,
        model_id=model_id,
        parameters=params,
        source=source,
        parameter_keys=keys,
        catalog=catalog,
    )


def cli_login_problem(status_text: str, environ: dict[str, str] | None = None) -> str | None:
    """Return a user-facing stop reason when the CLI cannot authenticate."""
    env = os.environ if environ is None else environ
    if any(env.get(name) for name in ("CURSOR_API_KEY", "GROK_BUILD_API_KEY", "CURSOR_AUTH_TOKEN")):
        return None
    plain = strip_ansi(status_text)
    if "Not logged in" in plain or "Authentication required" in plain:
        return (
            "Cursor CLI is not logged in. Run `cursor-agent login`, or set CURSOR_API_KEY, "
            "then start overnight again."
        )
    return None


def agent_output_is_auth_failure(text: str) -> bool:
    plain = strip_ansi(text)
    return "Authentication required" in plain or "Not logged in" in plain


def query_model_support(cli: str) -> tuple[str, str, bool]:
    """Return (help text, models output, whether the catalog command succeeded)."""
    help_proc = subprocess.run([cli, "--help"], check=False, capture_output=True, text=True)
    help_text = (help_proc.stdout or "") + "\n" + (help_proc.stderr or "")
    if help_proc.returncode != 0:
        raise SystemExit(f"`{cli} --help` exited {help_proc.returncode}")
    models_proc = subprocess.run([cli, "models"], check=False, capture_output=True, text=True)
    models_text = (models_proc.stdout or "") + "\n" + (models_proc.stderr or "")
    return help_text, models_text, models_proc.returncode == 0


class SingleInstance:
    """Exclusive flock so a second overnight.py exits instead of launching more agents."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._fd: int | None = None

    def acquire(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            raise RuntimeError(
                f"Another overnight orchestrator holds {self.path}. Leave that run alone or stop it before starting a second one."
            ) from None
        os.ftruncate(fd, 0)
        os.write(fd, f"pid={os.getpid()}\nstarted={datetime.now(timezone.utc).isoformat()}\n".encode())
        self._fd = fd

    def release(self) -> None:
        if self._fd is None:
            return
        fcntl.flock(self._fd, fcntl.LOCK_UN)
        os.close(self._fd)
        self._fd = None


_ACTIVE_AGENT: dict[str, subprocess.Popen | None] = {"proc": None}


def cleanup_active_agent() -> None:
    proc = _ACTIVE_AGENT.get("proc")
    if proc is None or proc.poll() is not None:
        return
    kill_process_group(proc, TERMINATE_GRACE_SECONDS)


def verify_cli(explicit: str | None) -> str:
    """Return the executable path and its help text after checking flags."""
    if explicit:
        path = explicit
        if not Path(path).is_file() and shutil.which(path) is None:
            raise SystemExit(f"Cursor CLI not found at {explicit}")
        if not os.path.isabs(path):
            found = shutil.which(path)
            if found:
                path = found
    else:
        found = shutil.which(CLI_NAME)
        if not found:
            raise SystemExit(
                f"Could not find `{CLI_NAME}` on PATH. Install the Cursor CLI "
                "and retry. This orchestrator does not fall back to the Grok `agent` binary."
            )
        path = found
    proc = subprocess.run([path, "--help"], check=False, capture_output=True, text=True)
    help_text = (proc.stdout or "") + "\n" + (proc.stderr or "")
    if proc.returncode != 0:
        raise SystemExit(f"`{path} --help` exited {proc.returncode}.\n{help_text[-2000:]}")
    missing = [flag for flag in REQUIRED_HELP_FLAGS if flag not in help_text]
    if missing:
        raise SystemExit(
            f"`{path}` does not advertise the non-interactive flags {missing}. "
            "Refusing to launch an interactive session."
        )
    if "Cursor Agent" not in help_text and "--print" not in help_text:
        raise SystemExit(f"`{path}` help text does not look like the Cursor Agent CLI.")
    return path


def agent_prompt(task: Task) -> str:
    return f"""You are a coding agent continuing the existing GolfSeek repository. This is a fresh session. Do not restart the project or replace working code.

Read these files before editing: AGENTS.md, docs/PROGRESS.md, docs/TASKS.md, docs/BLOCKERS.md, docs/DECISIONS.md, docs/ARCHITECTURE.md.

Your only implementation task is {task.id} — {task.title}.
It is currently `{task.status}`. Dependencies: {", ".join(task.depends_on) if task.depends_on else "none"}.

Do that task and nothing else from the roadmap. Preserve working behavior. Do not set a course `verified` flag to true. Do not invent elevations, imagery, hole numbers, or survey accuracy. Do not implement a later milestone early.

Follow the task's acceptance criteria and test strategy. Mark it `done` only after those checks pass. If you cannot finish without a human, set the task to `blocked`, add the reason to docs/BLOCKERS.md, and stop. Update docs/PROGRESS.md with what changed, how you checked it, and the next task id. Record new technical choices in docs/DECISIONS.md.

Do not create the repository's first git commit, do not push, and do not delete a STOP file. Leave the worktree ready for the next fresh session.
"""


def kill_process_group(proc: subprocess.Popen, grace: float) -> None:
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + grace
    while time.monotonic() < deadline and proc.poll() is None:
        time.sleep(0.2)
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            return
        proc.wait(timeout=5)


def stop_file(root: Path) -> bool:
    return (root / STOP_NAME).exists()


def launch_agent(
    *,
    root: Path,
    cli: str,
    task: Task,
    log_path: Path,
    agent_seconds: float,
    deadline: float,
    poll_seconds: float,
    model: str | None,
    iteration: int,
    iterations: int,
    started: float,
) -> tuple[str, int | None]:
    """Run one agent. Return (stop_reason_or_empty, exit_code).

    A non-empty stop reason means the orchestrator itself should exit.
    """
    command = [
        cli,
        "--print",
        "--force",
        "--trust",
        "--output-format",
        "text",
        "--workspace",
        str(root),
    ]
    if model:
        command.extend(["--model", model])
    command.append(agent_prompt(task))
    log_path.parent.mkdir(parents=True, exist_ok=True)
    outcome = ""
    with log_path.open("w", encoding="utf-8") as log:
        log.write(f"# iteration {iteration}\n")
        log.write(f"# started {datetime.now(timezone.utc).isoformat()}\n")
        log.write(f"# task {task.id} {task.title}\n")
        log.write("# command " + " ".join(command[:-1]) + " <prompt>\n\n")
        log.flush()
        proc = subprocess.Popen(
            command,
            cwd=root,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            start_new_session=True,
        )
        _ACTIVE_AGENT["proc"] = proc

        def pump() -> None:
            assert proc.stdout is not None
            for line in proc.stdout:
                log.write(line)
                log.flush()

        reader = threading.Thread(target=pump, name=f"overnight-log-{iteration}", daemon=True)
        reader.start()
        agent_deadline = min(time.monotonic() + agent_seconds, deadline)
        try:
            while proc.poll() is None:
                now = time.monotonic()
                remaining = deadline - now
                print(
                    f"[overnight] iteration {iteration}/{iterations}  "
                    f"elapsed {format_clock(now - started)}  "
                    f"remaining {format_clock(remaining)}  "
                    f"task {task.id}  agent pid {proc.pid}",
                    flush=True,
                )
                if stop_file(root):
                    print("[overnight] STOP file appeared; terminating the agent.", flush=True)
                    kill_process_group(proc, TERMINATE_GRACE_SECONDS)
                    outcome = "stop"
                    break
                if now >= deadline:
                    print("[overnight] total time limit reached; terminating the agent.", flush=True)
                    kill_process_group(proc, TERMINATE_GRACE_SECONDS)
                    outcome = "time"
                    break
                if now >= agent_deadline:
                    print("[overnight] agent time limit reached; terminating the agent.", flush=True)
                    kill_process_group(proc, TERMINATE_GRACE_SECONDS)
                    outcome = ""
                    break
                sleep_for = min(poll_seconds, max(0.2, agent_deadline - time.monotonic()), max(0.2, deadline - time.monotonic()))
                time.sleep(sleep_for)
        except KeyboardInterrupt:
            print("\n[overnight] interrupted; terminating the agent.", flush=True)
            kill_process_group(proc, TERMINATE_GRACE_SECONDS)
            outcome = "interrupt"
        finally:
            if proc.poll() is None:
                kill_process_group(proc, TERMINATE_GRACE_SECONDS)
            if _ACTIVE_AGENT.get("proc") is proc:
                _ACTIVE_AGENT["proc"] = None
        reader.join(timeout=5)
        code = proc.poll()
        log.write(f"\n# finished {datetime.now(timezone.utc).isoformat()} exit={code} orchestrator={outcome or 'agent-exited'}\n")
    return outcome, code


def configuration_lines(
    *,
    cli: str,
    limits: Limits,
    model: ModelChoice,
    dry_run: bool,
) -> list[str]:
    params = ", ".join(f"{key}={value}" for key, value in model.parameters) or "(none)"
    return [
        f"cli: {cli}",
        f"model: {model.spec}",
        f"model id: {model.model_id}",
        f"model parameters: {params}",
        f"model source: {model.source}",
        f"documented parameter keys: {', '.join(model.parameter_keys)}",
        f"account catalog: {model.catalog}",
        f"max hours: {limits.total_seconds / 3600:g}",
        f"max agent minutes: {limits.agent_seconds / 60:g}",
        f"max iterations: {limits.iterations}",
        f"stall limit: {limits.stall_limit}",
        f"poll seconds: {limits.poll_seconds:g}",
        f"terminate grace seconds: {TERMINATE_GRACE_SECONDS}",
        f"dry run: {dry_run}",
    ]


def render_report(
    *,
    record: RunRecord,
    config_lines: list[str],
    next_task: str,
) -> str:
    exits = "\n".join(f"- {line}" for line in record.agent_exits) or "- none"
    return "\n".join(
        [
            "# Overnight report",
            "",
            f"- finished: {datetime.now(timezone.utc).isoformat()}",
            f"- started: {record.started_at or 'not started'}",
            f"- elapsed: {format_clock(record.elapsed_seconds)}",
            f"- stop reason: {record.reason}",
            f"- exit code: {record.exit_code if record.exit_code is not None else 'unset'}",
            f"- iterations started: {record.iterations_started}",
            f"- last task: {record.last_task or 'none'}",
            f"- next runnable task: {next_task}",
            "",
            "## Configuration",
            "",
            *[f"- {line}" for line in config_lines],
            "",
            "## Agent exits",
            "",
            exits,
            "",
        ]
    )


def write_report(root: Path, text: str) -> None:
    path = root / REPORT_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run fresh Cursor CLI sessions on GolfSeek until a stop condition.")
    parser.add_argument("--max-hours", type=float, default=MAX_TOTAL_SECONDS / 3600, help="total runtime limit (default: 4)")
    parser.add_argument("--max-agent-minutes", type=float, default=MAX_AGENT_SECONDS / 60, help="per-agent limit (default: 30)")
    parser.add_argument("--max-iterations", type=int, default=MAX_ITERATIONS)
    parser.add_argument("--stall-limit", type=int, default=STALL_LIMIT, help="unchanged worktree iterations before stopping")
    parser.add_argument("--poll-seconds", type=float, default=POLL_SECONDS)
    parser.add_argument(
        "--model",
        default=None,
        help=f"--model value for cursor-agent (default: {DEFAULT_MODEL}; parameters go inside the id as key=value)",
    )
    parser.add_argument("--cli", default=None, help="Cursor CLI executable (default: cursor-agent on PATH)")
    parser.add_argument("--dry-run", action="store_true", help="verify the CLI and print the next task, then exit")
    return parser


def limits_from_args(args: argparse.Namespace) -> Limits:
    if args.max_hours <= 0 or args.max_agent_minutes <= 0 or args.max_iterations <= 0:
        raise SystemExit("runtime limits must be positive")
    if args.stall_limit <= 0 or args.poll_seconds <= 0:
        raise SystemExit("stall limit and poll interval must be positive")
    return Limits(
        total_seconds=args.max_hours * 3600,
        agent_seconds=args.max_agent_minutes * 60,
        iterations=args.max_iterations,
        stall_limit=args.stall_limit,
        poll_seconds=args.poll_seconds,
    )


def _finish(record: RunRecord, code: int, reason: str) -> int:
    record.exit_code = code
    record.reason = reason
    return code


def _next_task_label(tasks_file: Path) -> str:
    if not tasks_file.is_file():
        return "tasks file missing"
    try:
        report = assess(parse_tasks(tasks_file.read_text(encoding="utf-8")))
    except ValueError as exc:
        return str(exc)
    if report.task is not None:
        return report.task.id
    return report.reason


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    root = Path(__file__).resolve().parent
    os.chdir(root)
    record = RunRecord(started_at=datetime.now(timezone.utc).isoformat())
    started = time.monotonic()
    config_lines: list[str] = []
    lock: SingleInstance | None = None
    previous_signals: dict[int, signal.Handlers] = {}
    code = EXIT_ERROR

    def on_signal(signum: int, _frame: object) -> None:
        print(f"\n[overnight] signal {signum}; terminating the active agent.", flush=True)
        cleanup_active_agent()
        raise KeyboardInterrupt

    try:
        limits = limits_from_args(args)
        cli = verify_cli(args.cli)
        help_text, models_text, models_ok = query_model_support(cli)
        try:
            model = choose_model(args.model, help_text, models_text, models_ok)
        except ValueError as exc:
            record.reason = str(exc)
            print(f"[overnight] {exc}", file=sys.stderr)
            code = EXIT_ERROR
            return code
        config_lines = configuration_lines(cli=cli, limits=limits, model=model, dry_run=args.dry_run)
        print("[overnight] configuration", flush=True)
        for line in config_lines:
            print(f"[overnight]   {line}", flush=True)
        tasks_file = root / TASKS_PATH
        if not tasks_file.is_file():
            print(f"[overnight] missing {TASKS_PATH}", file=sys.stderr)
            code = _finish(record, EXIT_ERROR, f"missing {TASKS_PATH}")
            return code
        try:
            tasks = parse_tasks(tasks_file.read_text(encoding="utf-8"))
            report = assess(tasks)
        except ValueError as exc:
            print(f"[overnight] {exc}", file=sys.stderr)
            code = _finish(record, EXIT_ERROR, str(exc))
            return code
        print(f"[overnight] {report.reason}", flush=True)
        if args.dry_run:
            if report.kind in {"run", "complete", "blocked"}:
                code = _finish(record, EXIT_COMPLETE, f"dry-run: {report.reason}")
            else:
                code = _finish(record, EXIT_ERROR, f"dry-run: {report.reason}")
            return code
        if report.kind == "complete":
            code = _finish(record, EXIT_COMPLETE, report.reason)
            return code
        if report.kind == "blocked":
            code = _finish(record, EXIT_BLOCKED, report.reason)
            return code
        if report.kind != "run" or report.task is None:
            print(f"[overnight] {report.reason}", file=sys.stderr)
            code = _finish(record, EXIT_ERROR, report.reason)
            return code
        if stop_file(root):
            print("[overnight] STOP file exists; not launching.", flush=True)
            code = _finish(record, EXIT_STOP_FILE, "STOP file exists")
            return code
        status_proc = subprocess.run([cli, "status"], check=False, capture_output=True, text=True)
        login_problem = cli_login_problem((status_proc.stdout or "") + "\n" + (status_proc.stderr or ""))
        if login_problem:
            print(f"[overnight] {login_problem}", file=sys.stderr)
            code = _finish(record, EXIT_ERROR, login_problem)
            return code

        lock = SingleInstance(root / LOCK_PATH)
        try:
            lock.acquire()
        except RuntimeError as exc:
            print(f"[overnight] {exc}", file=sys.stderr)
            code = _finish(record, EXIT_ERROR, str(exc))
            lock = None
            return code
        atexit.register(cleanup_active_agent)
        for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            previous_signals[sig] = signal.signal(sig, on_signal)

        deadline = started + limits.total_seconds
        previous = worktree_fingerprint(root)
        stalls = 0
        (root / LOG_DIR).mkdir(parents=True, exist_ok=True)

        for iteration in range(1, limits.iterations + 1):
            now = time.monotonic()
            if now >= deadline:
                print(f"[overnight] total time limit reached before iteration {iteration}.", flush=True)
                code = _finish(record, EXIT_TIME, "total time limit reached")
                return code
            if stop_file(root):
                print("[overnight] STOP file exists; stopping.", flush=True)
                code = _finish(record, EXIT_STOP_FILE, "STOP file exists")
                return code
            try:
                tasks = parse_tasks(tasks_file.read_text(encoding="utf-8"))
                report = assess(tasks)
            except ValueError as exc:
                print(f"[overnight] {exc}", file=sys.stderr)
                code = _finish(record, EXIT_ERROR, str(exc))
                return code
            if report.kind == "complete":
                print("[overnight] project complete.", flush=True)
                code = _finish(record, EXIT_COMPLETE, report.reason)
                return code
            if report.kind == "blocked":
                print(f"[overnight] {report.reason}", flush=True)
                code = _finish(record, EXIT_BLOCKED, report.reason)
                return code
            if report.kind != "run" or report.task is None:
                print(f"[overnight] {report.reason}", file=sys.stderr)
                code = _finish(record, EXIT_ERROR, report.reason)
                return code
            remaining = deadline - time.monotonic()
            if remaining < 1:
                print("[overnight] less than a second remains; not starting another agent.", flush=True)
                code = _finish(record, EXIT_TIME, "less than a second remains")
                return code
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            log_path = root / LOG_DIR / f"{stamp}-iter{iteration:03d}.log"
            record.iterations_started = iteration
            record.last_task = report.task.id
            print(
                f"[overnight] starting iteration {iteration}/{limits.iterations}  "
                f"elapsed {format_clock(time.monotonic() - started)}  "
                f"remaining {format_clock(remaining)}  "
                f"task {report.task.id}  model {model.spec}  log {log_path.relative_to(root)}",
                flush=True,
            )
            outcome, agent_code = launch_agent(
                root=root,
                cli=cli,
                task=report.task,
                log_path=log_path,
                agent_seconds=min(limits.agent_seconds, remaining),
                deadline=deadline,
                poll_seconds=limits.poll_seconds,
                model=model.spec,
                iteration=iteration,
                iterations=limits.iterations,
                started=started,
            )
            record.agent_exits.append(f"iteration {iteration} task {report.task.id} outcome={outcome or 'ok'} exit={agent_code}")
            print(f"[overnight] iteration {iteration} finished outcome={outcome or 'ok'} exit={agent_code}", flush=True)
            log_text = log_path.read_text(encoding="utf-8", errors="replace") if log_path.is_file() else ""
            if agent_output_is_auth_failure(log_text):
                print(
                    "[overnight] Cursor CLI is not logged in. Run `cursor-agent login`, or set CURSOR_API_KEY, then start overnight again.",
                    file=sys.stderr,
                )
                code = _finish(record, EXIT_ERROR, "Cursor CLI authentication required")
                return code
            if agent_code not in (0, None):
                detail = " ".join(line.strip() for line in log_text.splitlines() if line.strip() and not line.startswith("#"))
                if detail:
                    print(f"[overnight] agent error: {detail[:500]}", file=sys.stderr)
            if outcome == "stop":
                code = _finish(record, EXIT_STOP_FILE, "STOP file during an agent run")
                return code
            if outcome == "time":
                code = _finish(record, EXIT_TIME, "total time limit during an agent run")
                return code
            if outcome == "interrupt":
                code = _finish(record, EXIT_INTERRUPT, "keyboard interrupt")
                return code
            current = worktree_fingerprint(root)
            if current == previous:
                stalls += 1
                print(f"[overnight] no HEAD, diff, or task-status change ({stalls}/{limits.stall_limit}).", flush=True)
                if stalls >= limits.stall_limit:
                    print("[overnight] stopping because the repository stopped changing.", flush=True)
                    code = _finish(record, EXIT_STALL, "no progress across iterations")
                    return code
            else:
                stalls = 0
                previous = current

        print("[overnight] iteration limit reached.", flush=True)
        code = _finish(record, EXIT_ITERATIONS, "iteration limit reached")
        return code
    except KeyboardInterrupt:
        cleanup_active_agent()
        print("\n[overnight] interrupted.", flush=True)
        code = _finish(record, EXIT_INTERRUPT, "keyboard interrupt")
        return code
    except SystemExit as exc:
        cleanup_active_agent()
        status = exc.code
        code = status if isinstance(status, int) else EXIT_ERROR
        if record.reason == "not finished":
            record.reason = str(exc) or "exited"
        record.exit_code = code
        return code
    finally:
        record.elapsed_seconds = time.monotonic() - started
        for sig, handler in previous_signals.items():
            signal.signal(sig, handler)
        if lock is not None:
            lock.release()
        try:
            write_report(
                root,
                render_report(
                    record=record,
                    config_lines=config_lines,
                    next_task=_next_task_label(root / TASKS_PATH),
                ),
            )
            print(f"[overnight] wrote {REPORT_PATH}", flush=True)
        except OSError as exc:
            print(f"[overnight] could not write {REPORT_PATH}: {exc}", file=sys.stderr)


if __name__ == "__main__":
    raise SystemExit(main())
