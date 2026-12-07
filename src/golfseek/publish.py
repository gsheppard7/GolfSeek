"""Publish a prepared course package into the Vite viewer public tree.

`python -m golfseek.publish --course <id>`

Copies or symlinks viewer-facing files from ``data/processed/<id>`` to
``viewer/public/courses/<id>``. Symlinks are the default on Unix so large
binaries and PNGs are not duplicated; pass ``--copy`` to materialize files.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from pathlib import Path

from golfseek.config import ConfigError, find_root

REQUIRED_NAMES = (
    "manifest.json",
    "elevation.bin",
    "valid-mask.bin",
    "texture.png",
    "hillshade.png",
    "qa.json",
    "discovery.json",
)
OPTIONAL_NAMES = ("features.geojson", "shots.json", "tee-shots.json")
SHOT_ARTIFACT_RE = re.compile(r"^shot-hole-\d{2}(-cloud)?\.json$")


class PublishError(Exception):
    def __init__(self, message: str, code: int = 1) -> None:
        super().__init__(message)
        self.code = code


def processed_dir(root: Path, course_id: str) -> Path:
    return root / "data" / "processed" / course_id


def viewer_course_dir(root: Path, course_id: str) -> Path:
    return root / "viewer" / "public" / "courses" / course_id


def publish_names(processed: Path) -> list[str]:
    names = list(REQUIRED_NAMES)
    for name in OPTIONAL_NAMES:
        if artifact_path(processed / name).is_file():
            names.append(name)
    for path in sorted(processed.iterdir()):
        if not path.is_file() and not path.is_symlink():
            continue
        if SHOT_ARTIFACT_RE.match(path.name) and artifact_path(path).is_file():
            names.append(path.name)
    return names


def artifact_path(path: Path) -> Path:
    """Return a regular file path, rejecting broken symlinks."""
    if path.is_symlink():
        try:
            target = path.resolve(strict=True)
        except OSError as exc:
            raise PublishError(f"Broken symlink {path}: {exc}") from exc
        return target
    return path


def _viewer_courses_parent(root: Path) -> Path:
    return root / "viewer" / "public" / "courses"


def _link_or_copy(src: Path, dst: Path, *, use_copy: bool) -> None:
    if dst.exists() or dst.is_symlink():
        dst.unlink()
    if use_copy:
        shutil.copy2(src, dst)
        return
    rel = os.path.relpath(src.resolve(), dst.parent.resolve())
    dst.symlink_to(rel)


def publish(
    root: Path,
    course_id: str,
    *,
    use_copy: bool | None = None,
    viewer_root: Path | None = None,
) -> list[Path]:
    """Publish processed artifacts. Returns the destination paths written."""
    if use_copy is None:
        use_copy = os.name == "nt"

    src_dir = processed_dir(root, course_id)
    if not src_dir.is_dir():
        raise PublishError(
            f"Missing processed package {src_dir}. Run prepare for {course_id} first.",
        )

    missing = [name for name in REQUIRED_NAMES if not artifact_path(src_dir / name).is_file()]
    if missing:
        raise PublishError(
            f"{src_dir} is incomplete (missing {', '.join(missing)}). "
            f"Run discover and prepare for {course_id}.",
        )

    courses_parent = _viewer_courses_parent(root)
    if courses_parent.is_symlink():
        target = courses_parent.resolve()
        if target == (root / "data" / "processed").resolve():
            raise PublishError(
                "viewer/public/courses is a symlink to data/processed. "
                "Replace it with a normal directory so publish can copy or link viewer files separately.",
            )

    if viewer_root is None:
        dest_dir = viewer_course_dir(root, course_id)
    else:
        dest_dir = viewer_root / course_id

    if src_dir.resolve() == dest_dir.resolve():
        raise PublishError(
            f"Refusing to publish {course_id} into the same directory as data/processed/{course_id}.",
        )

    dest_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for name in publish_names(src_dir):
        src = artifact_path(src_dir / name)
        dst = dest_dir / name
        link = use_copy or src.resolve() == dst.resolve()
        _link_or_copy(src, dst, use_copy=link)
        written.append(dst)
    from golfseek.playing import install_playing_features

    playing = install_playing_features(root, course_id, dest_dir)
    if playing is not None and playing not in written:
        written.append(playing)
    return written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Publish processed terrain into viewer/public/courses for the browser viewer.",
    )
    parser.add_argument("--course", required=True)
    parser.add_argument(
        "--copy",
        action="store_true",
        help="Copy files instead of symlinking (default on Windows).",
    )
    args = parser.parse_args(argv)
    try:
        root = find_root()
        paths = publish(root, args.course, use_copy=args.copy if args.copy else None)
    except (ConfigError, PublishError) as exc:
        print(exc, file=sys.stderr)
        code = exc.code if isinstance(exc, PublishError) else 1
        return code

    dest_dir = paths[0].parent if paths else viewer_course_dir(root, args.course)
    mode = "copied" if (args.copy or os.name == "nt") else "linked"
    print(f"{mode.capitalize()} {len(paths)} file(s) into {dest_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())