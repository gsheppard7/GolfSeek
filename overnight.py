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
- several iterations in a row leave the worktree unchanged
- the time limit or iteration limit is reached
- a STOP file exists
"""

from __future__ import annotations

import argparse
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
STOP_NAME = "STOP"

REQUIRED_HELP_FLAGS = ("--print", "--force", "--trust", "--workspace", "--output-format")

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


def worktree_fingerprint(root: Path) -> str:
    """Hash git status, ignoring orchestrator logs and the STOP file."""
    proc = subprocess.run(
        ["git", "status", "--porcelain", "-uall"],
        cwd=root,
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        digest = hashlib.sha256()
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if rel.startswith("logs/") or rel == STOP_NAME or "node_modules/" in rel or "__pycache__/" in rel:
                continue
            stat = path.stat()
            digest.update(f"{rel}:{stat.st_size}:{stat.st_mtime_ns}".encode())
        return digest.hexdigest()
    kept = []
    for line in proc.stdout.splitlines():
        path = line[3:].strip().strip('"')
        if path.startswith("logs/") or path == STOP_NAME or "node_modules/" in path or "__pycache__/" in path:
            continue
        kept.append(line)
    return hashlib.sha256("\n".join(kept).encode()).hexdigest()


def verify_cli(explicit: str | None) -> tuple[str, str]:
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
    return path, help_text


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
        reader.join(timeout=5)
        code = proc.poll()
        log.write(f"\n# finished {datetime.now(timezone.utc).isoformat()} exit={code} orchestrator={outcome or 'agent-exited'}\n")
    return outcome, code


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run fresh Cursor CLI sessions on GolfSeek until a stop condition.")
    parser.add_argument("--max-hours", type=float, default=MAX_TOTAL_SECONDS / 3600, help="total runtime limit (default: 4)")
    parser.add_argument("--max-agent-minutes", type=float, default=MAX_AGENT_SECONDS / 60, help="per-agent limit (default: 30)")
    parser.add_argument("--max-iterations", type=int, default=MAX_ITERATIONS)
    parser.add_argument("--stall-limit", type=int, default=STALL_LIMIT, help="unchanged worktree iterations before stopping")
    parser.add_argument("--poll-seconds", type=float, default=POLL_SECONDS)
    parser.add_argument("--model", default=None, help="optional --model value passed to cursor-agent")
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


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    limits = limits_from_args(args)
    root = Path(__file__).resolve().parent
    os.chdir(root)
    cli, _help = verify_cli(args.cli)
    tasks_file = root / TASKS_PATH
    if not tasks_file.is_file():
        print(f"[overnight] missing {TASKS_PATH}", file=sys.stderr)
        return EXIT_ERROR
    try:
        tasks = parse_tasks(tasks_file.read_text(encoding="utf-8"))
        report = assess(tasks)
    except ValueError as exc:
        print(f"[overnight] {exc}", file=sys.stderr)
        return EXIT_ERROR
    print(f"[overnight] CLI {cli}", flush=True)
    print(f"[overnight] {report.reason}", flush=True)
    if args.dry_run:
        return EXIT_COMPLETE if report.kind in {"run", "complete", "blocked"} else EXIT_ERROR
    if report.kind == "complete":
        return EXIT_COMPLETE
    if report.kind == "blocked":
        return EXIT_BLOCKED
    if report.kind != "run" or report.task is None:
        print(f"[overnight] {report.reason}", file=sys.stderr)
        return EXIT_ERROR
    if stop_file(root):
        print("[overnight] STOP file exists; not launching.", flush=True)
        return EXIT_STOP_FILE

    started = time.monotonic()
    deadline = started + limits.total_seconds
    previous = worktree_fingerprint(root)
    stalls = 0
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    for iteration in range(1, limits.iterations + 1):
        now = time.monotonic()
        if now >= deadline:
            print(f"[overnight] total time limit reached before iteration {iteration}.", flush=True)
            return EXIT_TIME
        if stop_file(root):
            print("[overnight] STOP file exists; stopping.", flush=True)
            return EXIT_STOP_FILE
        try:
            tasks = parse_tasks(tasks_file.read_text(encoding="utf-8"))
            report = assess(tasks)
        except ValueError as exc:
            print(f"[overnight] {exc}", file=sys.stderr)
            return EXIT_ERROR
        if report.kind == "complete":
            print("[overnight] project complete.", flush=True)
            return EXIT_COMPLETE
        if report.kind == "blocked":
            print(f"[overnight] {report.reason}", flush=True)
            return EXIT_BLOCKED
        if report.kind != "run" or report.task is None:
            print(f"[overnight] {report.reason}", file=sys.stderr)
            return EXIT_ERROR
        remaining = deadline - time.monotonic()
        if remaining < 1:
            print("[overnight] less than a second remains; not starting another agent.", flush=True)
            return EXIT_TIME
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        log_path = root / LOG_DIR / f"{stamp}-iter{iteration:03d}.log"
        print(
            f"[overnight] starting iteration {iteration}/{limits.iterations}  "
            f"elapsed {format_clock(time.monotonic() - started)}  "
            f"remaining {format_clock(remaining)}  "
            f"task {report.task.id}  log {log_path.relative_to(root)}",
            flush=True,
        )
        try:
            outcome, code = launch_agent(
                root=root,
                cli=cli,
                task=report.task,
                log_path=log_path,
                agent_seconds=min(limits.agent_seconds, remaining),
                deadline=deadline,
                poll_seconds=limits.poll_seconds,
                model=args.model,
                iteration=iteration,
                iterations=limits.iterations,
                started=started,
            )
        except KeyboardInterrupt:
            print("\n[overnight] interrupted.", flush=True)
            return EXIT_INTERRUPT
        print(f"[overnight] iteration {iteration} finished outcome={outcome or 'ok'} exit={code}", flush=True)
        if outcome == "stop":
            return EXIT_STOP_FILE
        if outcome == "time":
            return EXIT_TIME
        if outcome == "interrupt":
            return EXIT_INTERRUPT
        current = worktree_fingerprint(root)
        if current == previous:
            stalls += 1
            print(f"[overnight] worktree unchanged ({stalls}/{limits.stall_limit}).", flush=True)
            if stalls >= limits.stall_limit:
                print("[overnight] stopping because the worktree stopped changing.", flush=True)
                return EXIT_STALL
        else:
            stalls = 0
            previous = current

    print("[overnight] iteration limit reached.", flush=True)
    return EXIT_ITERATIONS


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\n[overnight] interrupted.", flush=True)
        raise SystemExit(EXIT_INTERRUPT)
