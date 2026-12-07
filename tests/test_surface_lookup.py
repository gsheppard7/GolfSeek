"""T24 — surface class lookup on features polygons (EPSG easting/northing)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.surface_lookup import (
    SURFACE_OVERLAP_ORDER,
    SurfacePolygonLookup,
    lookup_surface_class_at,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "surface_lookup_t24.json"
ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE = ROOT / "courses" / "sand-ridge" / "features.geojson"
CRS = "EPSG:26917"


def _load(path: Path) -> dict:
    return json.loads(path.read_text())


def test_point_in_bunker_inside_fairway_returns_bunker():
    doc = _load(FIXTURE)
    lookup = SurfacePolygonLookup.from_features_doc(
        doc, horizontal_crs=CRS, geometry_crs=CRS
    )
    assert lookup.surface_class_at(500047.0, 4600055.0) == "bunker"
    assert (
        lookup_surface_class_at(doc, 500047.0, 4600055.0, horizontal_crs=CRS, geometry_crs=CRS)
        == "bunker"
    )


def test_point_in_fairway_only_returns_fairway():
    doc = _load(FIXTURE)
    lookup = SurfacePolygonLookup.from_features_doc(
        doc, horizontal_crs=CRS, geometry_crs=CRS
    )
    assert lookup.surface_class_at(500010.0, 4600010.0) == "fairway"


def test_point_outside_polygons_returns_unknown():
    doc = _load(FIXTURE)
    lookup = SurfacePolygonLookup.from_features_doc(
        doc, horizontal_crs=CRS, geometry_crs=CRS
    )
    assert lookup.surface_class_at(499900.0, 4600000.0) == "unknown"


def test_overlap_priority_order_matches_task_spec():
    assert SURFACE_OVERLAP_ORDER[0] == "bunker"
    assert SURFACE_OVERLAP_ORDER[-1] == "tree_canopy"


def test_sand_ridge_lookup_sample_inside_prepared_extent():
    if not SAND_RIDGE.is_file():
        pytest.skip("courses/sand-ridge/features.geojson not present")
    lookup = SurfacePolygonLookup.from_geojson_path(
        SAND_RIDGE, horizontal_crs=CRS, geometry_crs="EPSG:4326"
    )
    manifest = ROOT / "data" / "processed" / "sand-ridge" / "manifest.json"
    if not manifest.is_file():
        pytest.skip("Sand Ridge manifest not prepared")
    from golfseek.grid import grid_spec_from_manifest

    grid = grid_spec_from_manifest(json.loads(manifest.read_text()))
    easting = (grid.left + grid.right) / 2
    northing = (grid.bottom + grid.top) / 2
    label = lookup.surface_class_at(easting, northing)
    assert label in {
        "fairway",
        "rough",
        "deep_rough",
        "bunker",
        "water",
        "green",
        "tee",
        "tree_canopy",
        "cart_path",
        "unknown",
    }