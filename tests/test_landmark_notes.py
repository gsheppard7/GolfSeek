"""T09 — unverified landmark notes beside the course config."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE = ROOT / "courses" / "sand-ridge"
LANDMARKS = SAND_RIDGE / "landmarks-unverified.geojson"
CONFIG = SAND_RIDGE / "config.json"


def test_sand_ridge_verified_stays_false():
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    assert config["verified"] is False


def test_landmark_geojson_records_clubhouse_and_extent_limits():
    doc = json.loads(LANDMARKS.read_text(encoding="utf-8"))
    assert doc.get("non_authoritative") is True
    assert doc.get("verified_extent") is False
    assert doc.get("eighteen_holes_confirmed") is False
    note_blob = json.dumps(doc).lower()
    assert "18" in note_blob or "eighteen" in note_blob
    assert "hole" in note_blob

    features = doc["features"]
    assert len(features) >= 1
    clubhouse = next(
        f for f in features if f.get("properties", {}).get("label") == "published clubhouse check"
    )
    lon, lat = clubhouse["geometry"]["coordinates"]
    assert lon == pytest.approx(-81.205)
    assert lat == pytest.approx(41.535)
    props = clubhouse["properties"]
    assert props["inside_working_aoi"] is True
    assert props["elevation_analysis_grid_m"] == pytest.approx(364.2, abs=0.1)

    imagery = doc["imagery_support"]["display_texture"]
    assert "gea_2025" in imagery["footprint_at_aoi_center"]
    assert "2.58" in imagery["export_pixels"] or "2.58" in json.dumps(imagery)