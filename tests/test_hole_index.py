"""T23 — hole index from numbered fairways."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.features_holes import (
    HOLE_INDEX_NOTE,
    build_hole_index,
)
from golfseek.grid import grid_from_edges, point_in_projected_bounds

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "hole_index_t23.json"
ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE_HOLES = ROOT / "courses" / "sand-ridge" / "holes.json"
SAND_RIDGE_MANIFEST = ROOT / "data" / "processed" / "sand-ridge" / "manifest.json"
SAND_RIDGE_CONFIG = ROOT / "courses" / "sand-ridge" / "config.json"
CRS = "EPSG:26917"


def _load(path: Path) -> dict:
    return json.loads(path.read_text())


def test_fixture_builds_centroids_areas_and_attached_counts():
    doc = _load(FIXTURE)
    grid = grid_from_edges(
        crs=CRS, left=0.0, bottom=0.0, right=500.0, top=500.0, spacing=1.0
    )
    index = build_hole_index(
        doc, horizontal_crs=CRS, geometry_crs=CRS, grid=grid
    )
    assert HOLE_INDEX_NOTE in index["note"]
    assert "not a tee" in index["note"] and "not a green" in index["note"]
    assert len(index["holes"]) == 18
    hole1 = index["holes"][0]
    hole2 = index["holes"][1]
    assert hole1["hole"] == 1
    assert hole1["fairway_area_m2"] == 2500.0
    assert hole1["fairway_polygon_count"] == 1
    assert hole1["attached_polygon_counts"] == {"bunker": 2}
    assert hole1["centroid_projected"]["easting"] == 125.0
    assert hole1["centroid_projected"]["northing"] == 225.0
    assert hole1["centroid_in_prepared_grid"] is True
    assert hole2["attached_polygon_counts"] == {"rough": 1}
    assert hole2["fairway_area_m2"] == 10000.0
    missing = [h for h in index["holes"] if h["fairway_polygon_count"] == 0]
    assert len(missing) == 16


def test_sand_ridge_hole_index_when_fairways_present():
    from golfseek.playing import course_features_path

    playing = course_features_path(ROOT, "sand-ridge")
    if not playing.is_file():
        pytest.skip("sand-ridge playing features missing")
    if not SAND_RIDGE_MANIFEST.is_file():
        pytest.skip("prepared manifest missing; run prepare for sand-ridge")
    if not SAND_RIDGE_HOLES.is_file():
        pytest.skip("courses/sand-ridge/holes.json not present")

    manifest = _load(SAND_RIDGE_MANIFEST)
    from golfseek.grid import grid_spec_from_manifest

    grid = grid_spec_from_manifest(manifest)
    index = _load(SAND_RIDGE_HOLES)
    assert len(index["holes"]) == 18
    assert index.get("course_id") == "sand-ridge"
    assert index.get("features_path", "").endswith("features-manual.geojson")
    for hole_num in range(1, 19):
        record = index["holes"][hole_num - 1]
        assert record["hole"] == hole_num
        assert record["fairway_polygon_count"] >= 1
    for record in index["holes"]:
        if record["fairway_polygon_count"] < 1:
            assert record["centroid_projected"] is None
            continue
        centroid = record["centroid_projected"]
        assert centroid is not None
        assert record["centroid_wgs84"] is not None
        assert record["fairway_area_m2"] > 0
        assert point_in_projected_bounds(
            centroid["easting"], centroid["northing"], grid
        )
        if "centroid_in_prepared_grid" in record:
            assert record["centroid_in_prepared_grid"] is True


def test_sand_ridge_config_still_unverified():
    config = _load(SAND_RIDGE_CONFIG)
    assert config.get("verified") is False