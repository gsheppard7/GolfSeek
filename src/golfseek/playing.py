"""Which polygon file is the playing surface.

``playing_features`` in the course config names a GeoJSON beside ``config.json``.
The computer map ``features.geojson`` stays on disk. Publish copies the playing
file into the viewer as ``features.geojson`` and writes ``features-source.json``.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from golfseek.config import ConfigError, load_course
from golfseek.trace_model import gpkg_wkb

from shapely import from_wkb
from shapely.geometry import mapping


def course_features_path(root: Path, course_id: str) -> Path:
    """GeoJSON used for holes, shots, and the viewer overlay."""
    config = load_course(root, course_id)
    name = str(config.get("playing_features") or "features.geojson")
    path = root / "courses" / course_id / name
    if not path.is_file():
        raise ConfigError(f"Playing features file is missing: {path}")
    return path


def playing_source_record(root: Path, course_id: str) -> dict[str, Any]:
    path = course_features_path(root, course_id)
    rel = path.relative_to(root).as_posix()
    return {
        "source": rel,
        "verified": False,
        "note": "Playing surface for the viewer. Not a survey. verified stays false.",
    }


def install_playing_features(root: Path, course_id: str, dest_dir: Path) -> Path | None:
    """Copy the playing GeoJSON into ``dest_dir/features.geojson`` when configured."""
    config = load_course(root, course_id)
    if not config.get("playing_features"):
        return None
    src = course_features_path(root, course_id)
    dest_dir.mkdir(parents=True, exist_ok=True)
    dst = dest_dir / "features.geojson"
    # Publish may have symlinked this name at the processed package. Replace the
    # link so the playing file does not overwrite data/processed features.
    if dst.is_symlink() or dst.exists():
        dst.unlink()
    dst.write_text(src.read_text())
    bag = root / "courses" / course_id / "bag.json"
    if bag.is_file():
        bag_dst = dest_dir / "bag.json"
        if bag_dst.is_symlink() or bag_dst.exists():
            bag_dst.unlink()
        bag_dst.write_text(bag.read_text())
    source_path = dest_dir / "features-source.json"
    if source_path.is_symlink() or source_path.exists():
        source_path.unlink()
    source_path.write_text(json.dumps(playing_source_record(root, course_id), indent=2))
    return dst


def export_manual_geojson(root: Path, course_id: str) -> Path:
    """Write ``features-manual.geojson`` from the QGIS GeoPackage. Does not switch the config."""
    gpkg = root / "courses" / course_id / "features-manual.gpkg"
    if not gpkg.is_file():
        raise FileNotFoundError(gpkg)
    connection = sqlite3.connect(f"file:{gpkg}?mode=ro", uri=True)
    try:
        contents = connection.execute(
            "SELECT table_name FROM gpkg_contents WHERE data_type = 'features'"
        ).fetchall()
        if not contents:
            raise ValueError(f"{gpkg} has no feature table")
        table = contents[0][0]
        rows = connection.execute(
            f'SELECT class, hole, geometry FROM "{table}" WHERE geometry IS NOT NULL'
        ).fetchall()
    finally:
        connection.close()
    features = []
    for class_name, hole, blob in rows:
        if not class_name or blob is None:
            continue
        geom = from_wkb(gpkg_wkb(blob))
        if geom.is_empty:
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "class": str(class_name).strip().lower().replace(" ", "_"),
                    "hole": int(hole) if hole is not None else None,
                    "source": "features-manual.gpkg",
                },
                "geometry": mapping(geom),
            }
        )
    out = root / "courses" / course_id / "features-manual.geojson"
    out.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "properties": {
                    "verified_extent": False,
                    "note": "Export of the hand trace. playing_features is not changed by this file.",
                },
                "features": features,
            }
        )
    )
    return out


def _areas_by_hole(doc: dict[str, Any]) -> dict[int, dict[str, float]]:
    from shapely.geometry import shape

    totals: dict[int, dict[str, float]] = {}
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        hole = props.get("hole")
        if hole is None:
            continue
        try:
            hole_n = int(hole)
        except (TypeError, ValueError):
            continue
        geom = feature.get("geometry")
        if not geom:
            continue
        polygon = shape(geom)
        name = str(props.get("class") or "unknown")
        bucket = totals.setdefault(hole_n, {})
        bucket[name] = bucket.get(name, 0.0) + float(polygon.area)
    return totals


def diff_feature_collections(left: dict[str, Any], right: dict[str, Any], *, left_name: str, right_name: str) -> dict[str, Any]:
    """Area by class per hole. Does not choose a winner."""
    a = _areas_by_hole(left)
    b = _areas_by_hole(right)
    holes = sorted(set(a) | set(b))
    rows = []
    for hole in holes:
        rows.append(
            {
                "hole": hole,
                "only_in": (
                    left_name if hole not in b else right_name if hole not in a else None
                ),
                left_name: a.get(hole, {}),
                right_name: b.get(hole, {}),
            }
        )
    return {
        "verified": False,
        "note": "Area comparison in the file's coordinate units. Not a survey and not a choice of map.",
        "holes": rows,
    }


def main(argv: list[str] | None = None) -> int:
    import argparse

    from golfseek.config import find_root

    parser = argparse.ArgumentParser(description="Playing-surface helpers.")
    parser.add_argument("command", choices=("export-manual", "diff"))
    parser.add_argument("--course", required=True)
    parser.add_argument("--left", help="GeoJSON path for diff (default: playing features)")
    parser.add_argument("--right", help="GeoJSON path for diff (default: features-manual.geojson)")
    args = parser.parse_args(argv)
    root = find_root()
    if args.command == "export-manual":
        path = export_manual_geojson(root, args.course)
        print(f"Wrote {path}. playing_features was not changed.")
        return 0
    left_path = Path(args.left) if args.left else course_features_path(root, args.course)
    right_path = Path(args.right) if args.right else root / "courses" / args.course / "features-manual.geojson"
    report = diff_feature_collections(
        json.loads(left_path.read_text()),
        json.loads(right_path.read_text()),
        left_name=left_path.name,
        right_name=right_path.name,
    )
    out = root / "courses" / args.course / "features-diff.json"
    out.write_text(json.dumps(report, indent=2))
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
