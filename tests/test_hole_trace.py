"""Sand Ridge features GeoJSON checks (T13 trace superseded by color draft + T21)."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FEATURES = ROOT / "courses" / "sand-ridge" / "features.geojson"
CONFIG = ROOT / "courses" / "sand-ridge" / "config.json"


def _load_features() -> dict:
    assert FEATURES.is_file(), "courses/sand-ridge/features.geojson is required"
    return json.loads(FEATURES.read_text())


def test_sand_ridge_config_still_unverified():
    config = json.loads(CONFIG.read_text())
    assert config.get("verified") is False


def test_features_collection_not_verified():
    doc = _load_features()
    assert doc["type"] == "FeatureCollection"
    props = doc.get("properties") or {}
    assert props.get("verified_extent") is False or props.get("course_config_verified") is False


def test_prepare_copies_sand_ridge_features(tmp_path: Path):
    """Prepare integration is covered on synthetic courses; spot-check copy for Sand Ridge layout."""
    processed = ROOT / "data" / "processed" / "sand-ridge" / "features.geojson"
    if not processed.is_file():
        import pytest

        pytest.skip("run prepare --course sand-ridge to populate processed features.geojson")
    copied = json.loads(processed.read_text())
    source = _load_features()
    assert copied == source