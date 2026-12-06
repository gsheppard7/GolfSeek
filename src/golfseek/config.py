"""Course configuration.

A course is a JSON file. Nothing in the pipeline assumes Sand Ridge's
coordinates; Mayfield is another config with the same shape.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


class ConfigError(Exception):
    pass


def find_root(start: Path | None = None) -> Path:
    cur = (start or Path.cwd()).resolve()
    for candidate in (cur, *cur.parents):
        if (candidate / "pyproject.toml").is_file() and (candidate / "courses").is_dir():
            return candidate
    raise ConfigError(
        "Could not find the GolfSeek repo (looked for pyproject.toml and courses/). "
        "Run this from the repository directory."
    )


def load_course(root: Path, course_id: str) -> dict[str, Any]:
    path = root / "courses" / course_id / "config.json"
    if not path.is_file():
        raise ConfigError(f"No course config at {path}")
    with path.open() as handle:
        config = json.load(handle)
    if config.get("id") != course_id:
        raise ConfigError(f"{path} id is {config.get('id')!r}, expected {course_id!r}")
    if "aoi" not in config:
        raise ConfigError(f"{path} is missing aoi")
    if "verified" not in config:
        raise ConfigError(f"{path} must say verified true or false explicitly")
    config["_path"] = str(path)
    config.setdefault("horizontal_crs", "EPSG:26917")
    config.setdefault("render_spacing_m", 3.0)
    inputs = config.setdefault("inputs", {})
    inputs.setdefault("dem", f"data/raw/{course_id}/dem")
    inputs.setdefault("imagery", f"data/raw/{course_id}/imagery")
    inputs.setdefault("reference", [])
    return config


def search_aoi(config: dict[str, Any]) -> dict[str, Any]:
    """AOI used to discover source products. Broader than the working extent when both exist."""
    return config.get("discovery_aoi") or config["aoi"]
