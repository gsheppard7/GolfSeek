"""Start the local shot server and the Vite viewer together.

    python -m golfseek.dev --course sand-ridge

Stops both processes when either exits or when this process is interrupted.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

from golfseek.config import find_root
from golfseek.play_server import PORT


def server_command(course_id: str, port: int, python: str | None = None) -> list[str]:
    return [python or sys.executable, "-m", "golfseek.play_server", "--course", course_id, "--port", str(port)]


def viewer_command() -> list[str]:
    return ["npm", "run", "dev"]


def _stop(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Start the GolfSeek shot server and viewer.")
    parser.add_argument("--course", default="sand-ridge")
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args(argv)
    root = find_root()
    viewer_dir = root / "viewer"
    if not (viewer_dir / "package.json").is_file():
        print(f"viewer package.json is missing at {viewer_dir}", file=sys.stderr)
        return 1
    server = subprocess.Popen(server_command(args.course, args.port), cwd=root)
    viewer = subprocess.Popen(viewer_command(), cwd=viewer_dir)
    print(f"shot server on {args.port} for {args.course}; viewer dev server starting", flush=True)
    exit_code = 0
    try:
        while True:
            if server.poll() is not None:
                exit_code = server.returncode or 0
                break
            if viewer.poll() is not None:
                exit_code = viewer.returncode or 0
                break
            time.sleep(0.3)
    except KeyboardInterrupt:
        exit_code = 0
    finally:
        _stop(viewer)
        _stop(server)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
