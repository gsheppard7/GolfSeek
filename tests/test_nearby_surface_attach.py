"""T22 — attach unnumbered surfaces to the nearest numbered fairway within 40 m."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.features_holes import (
    NEAR_FAIRWAY_ATTACH_M,
    attach_nearby_surfaces_to_numbered_fairways,
    nearest_numbered_fairway_hole,
    parse_hole_number,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "nearby_surface_attach_t22.json"
ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE = ROOT / "courses" / "sand-ridge" / "features.geojson"
CONFIG = ROOT / "courses" / "sand-ridge" / "config.json"
CRS = "EPSG:26917"


def _load(path: Path) -> dict:
    return json.loads(path.read_text())


def _props_by_class(doc: dict, class_name: str) -> list[dict]:
    return [f["properties"] for f in doc["features"] if f["properties"]["class"] == class_name]


def test_near_bunker_gets_hole_far_bunker_stays_unlabeled():
    doc = _load(FIXTURE)
    out, changed = attach_nearby_surfaces_to_numbered_fairways(
        doc, horizontal_crs=CRS, geometry_crs=CRS, max_distance_m=NEAR_FAIRWAY_ATTACH_M
    )
    assert changed == 2
    bunkers = _props_by_class(out, "bunker")
    near, far = bunkers[0], bunkers[1]
    assert near["hole"] == 7
    assert far["hole"] is None
    rough = _props_by_class(out, "rough")[0]
    assert rough["class"] == "rough"
    assert rough["hole"] == 7


def test_existing_hole_numbers_are_not_overwritten():
    doc = _load(FIXTURE)
    doc["features"][0]["properties"]["hole"] = 3
    out, _ = attach_nearby_surfaces_to_numbered_fairways(
        doc, horizontal_crs=CRS, geometry_crs=CRS
    )
    assert out["features"][0]["properties"]["hole"] == 3


def test_sand_ridge_attached_polygons_stay_within_distance():
    if not SAND_RIDGE.is_file():
        pytest.skip("courses/sand-ridge/features.geojson not present")
    doc = _load(SAND_RIDGE)
    from golfseek.features_holes import _numbered_fairway_geometries

    fairways = _numbered_fairway_geometries(doc, horizontal_crs=CRS, geometry_crs="EPSG:4326")
    for feature in doc["features"]:
        props = feature.get("properties") or {}
        hole = parse_hole_number(props.get("hole"))
        if hole is None or props.get("class") == "fairway":
            continue
        assigned = nearest_numbered_fairway_hole(
            feature["geometry"],
            fairways,
            horizontal_crs=CRS,
            geometry_crs="EPSG:4326",
            max_distance_m=NEAR_FAIRWAY_ATTACH_M,
        )
        assert assigned == hole


def test_sand_ridge_config_still_unverified():
    config = _load(CONFIG)
    assert config.get("verified") is False