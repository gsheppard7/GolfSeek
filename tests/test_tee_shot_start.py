"""T67 — first shot starts on the tee polygon."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from shapely.geometry import Point

from golfseek.features_holes import (
    numbered_fairway_union,
    numbered_tee_union,
    tee_first_shot_start,
)
from golfseek.surface_lookup import lookup_surface_class_at

ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / "courses" / "sand-ridge" / "features-manual.geojson"


def _feature(hole: int, class_name: str, coords: list) -> dict:
    return {
        "type": "Feature",
        "properties": {"class": class_name, "hole": hole},
        "geometry": {"type": "Polygon", "coordinates": [coords]},
    }


def test_concave_tee_centroid_outside_uses_interior_start():
    """C-shaped tee: centroid outside; start still on tee class, not fairway."""
    tee = [(0, 0), (12, 0), (12, 3), (4, 3), (4, 9), (12, 9), (12, 12), (0, 12), (0, 0)]
    fairway = [(20, 0), (30, 0), (30, 8), (20, 8), (20, 0)]
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(1, "tee", tee),
            _feature(1, "fairway", fairway),
        ],
    }
    merged = numbered_tee_union(doc, 1, geometry_crs="EPSG:26917")
    assert merged is not None
    assert not merged.covers(merged.centroid)

    start = tee_first_shot_start(doc, 1, geometry_crs="EPSG:26917")
    assert start is not None
    assert merged.covers(Point(*start))
    assert lookup_surface_class_at(doc, *start, geometry_crs="EPSG:26917") == "tee"
    fairway_merged = numbered_fairway_union(doc, 1, geometry_crs="EPSG:26917")
    assert fairway_merged is not None
    assert not fairway_merged.covers(Point(*start))


def test_hole_without_tee_stays_missing():
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(2, "fairway", [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]),
            _feature(2, "green", [[10, 0], [12, 0], [12, 2], [10, 2], [10, 0]]),
        ],
    }
    assert tee_first_shot_start(doc, 2, geometry_crs="EPSG:26917") is None


def test_sand_ridge_manual_tee_starts():
    if not MANUAL.is_file():
        pytest.skip("courses/sand-ridge/features-manual.geojson not present")
    doc = json.loads(MANUAL.read_text())
    for hole in range(1, 19):
        start = tee_first_shot_start(doc, hole, geometry_crs="EPSG:4326")
        assert start is not None
        assert lookup_surface_class_at(doc, *start, geometry_crs="EPSG:4326") == "tee"