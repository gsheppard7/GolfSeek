"""Sand Ridge hole 1 trace in features.geojson (T13)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FEATURES = ROOT / "courses" / "sand-ridge" / "features.geojson"
CONFIG = ROOT / "courses" / "sand-ridge" / "config.json"


def _load_features() -> dict:
    assert FEATURES.is_file(), "courses/sand-ridge/features.geojson is required for T13"
    return json.loads(FEATURES.read_text())


def test_sand_ridge_config_still_unverified():
    config = json.loads(CONFIG.read_text())
    assert config.get("verified") is False


def test_hole_one_features_validate():
    doc = _load_features()
    assert doc["type"] == "FeatureCollection"
    assert doc.get("properties", {}).get("verified_extent") is False
    features = doc["features"]
    assert len(features) == 3
    by_class: dict[str, dict] = {}
    for feature in features:
        props = feature["properties"]
        cls = props["class"]
        assert props.get("hole") == 1
        assert props.get("hole_name") == "Overture"
        assert props.get("imagery_footprint_name")
        assert props.get("imagery_export_retrieved_utc")
        geom = feature["geometry"]
        assert geom["type"] == "Polygon"
        ring = geom["coordinates"][0]
        assert len(ring) >= 4
        assert ring[0] == ring[-1]
        for lon, lat in ring:
            assert -180 <= lon <= 180 and -90 <= lat <= 90
        by_class[cls] = feature
    assert set(by_class) == {"tee", "green", "fairway"}


def test_prepare_copies_sand_ridge_features(tmp_path: Path):
    """Prepare integration is covered on synthetic courses; spot-check copy for Sand Ridge layout."""
    processed = ROOT / "data" / "processed" / "sand-ridge" / "features.geojson"
    if not processed.is_file():
        pytest.skip("run prepare --course sand-ridge to populate processed features.geojson")
    copied = json.loads(processed.read_text())
    source = _load_features()
    assert copied == source