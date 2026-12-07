"""Build courses/<id>/holes.json from numbered fairway corridors (Gate C).

    python -m golfseek.holes_index --course sand-ridge
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from golfseek.config import find_root, load_course
from golfseek.features_holes import all_numbered_fairways_present, build_hole_index
from golfseek.grid import grid_spec_from_manifest
from golfseek.playing import course_features_path


def write_holes_index(root: Path, course_id: str) -> Path:
    config = load_course(root, course_id)
    features_path = course_features_path(root, course_id)
    if not features_path.is_file():
        raise FileNotFoundError(f"No features at {features_path}")
    doc = json.loads(features_path.read_text())
    horizontal_crs = config.get("horizontal_crs") or "EPSG:26917"
    geometry_crs = "EPSG:4326"
    grid = None
    manifest_path = root / "data" / "processed" / course_id / "manifest.json"
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text())
        grid = grid_spec_from_manifest(manifest)
    index = build_hole_index(
        doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
        grid=grid,
    )
    index["course_id"] = course_id
    index["features_path"] = features_path.relative_to(root).as_posix()
    if manifest_path.is_file():
        index["manifest_path"] = f"data/processed/{course_id}/manifest.json"
    out = root / "courses" / course_id / "holes.json"
    out.write_text(json.dumps(index, indent=2) + "\n")
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Write hole index JSON from numbered fairway polygons."
    )
    parser.add_argument("--course", required=True)
    args = parser.parse_args(argv)
    root = find_root()
    features_path = course_features_path(root, args.course)
    doc = json.loads(features_path.read_text())
    out = write_holes_index(root, args.course)
    print(f"Wrote {out}")
    if all_numbered_fairways_present(doc):
        print("Numbered fairways: 18 holes present")
    else:
        print("Numbered fairways: fewer than 18 holes on fairway polygons")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())