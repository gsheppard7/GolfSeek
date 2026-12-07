"""Mayfield discovery and prepare artifacts (T11–T12). Does not call the National Map API."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_mayfield_discovery_on_disk_and_config_unverified():
    config = json.loads((ROOT / "courses/mayfield/config.json").read_text(encoding="utf-8"))
    assert config["verified"] is False

    discovery_path = ROOT / "data/processed/mayfield/discovery.json"
    assert discovery_path.is_file(), "run: python -m golfseek.discover --course mayfield"
    discovery = json.loads(discovery_path.read_text(encoding="utf-8"))
    assert discovery["course_id"] == "mayfield"
    assert discovery["verified"] is False

    tnm = discovery["tnm"]
    assert tnm["api_ok"] is True
    assert tnm["dataset_used"] == "Digital Elevation Model (DEM) 1 meter"
    assert len(tnm["products"]) == 1
    assert len(discovery["local_dem"]) == 1
    assert discovery["local_dem"][0]["name"].startswith("USGS_1M_17_x45y460")
    assert len(discovery["local_imagery"]) == 1
    assert discovery["local_imagery"][0]["name"] == "osip-export.tif"


def test_mayfield_qa_after_prepare():
    qa_path = ROOT / "data/processed/mayfield/qa.json"
    assert qa_path.is_file(), "run: python -m golfseek.prepare --course mayfield"
    qa = json.loads(qa_path.read_text(encoding="utf-8"))
    assert qa["course_id"] == "mayfield"
    assert qa["coverage_complete"] is True
    assert qa["valid_fraction"] == 1.0
    assert qa["output_resolution_m"] == 1.0
    assert qa["width"] > 0 and qa["height"] > 0
    assert qa["elevation_min_m"] < qa["elevation_max_m"]


def test_mayfield_published_to_viewer_without_sand_ridge_features():
    """T32: Mayfield terrain is in the viewer tree; no copied hole overlay."""
    config = json.loads((ROOT / "courses/mayfield/config.json").read_text(encoding="utf-8"))
    assert config["verified"] is False

    viewer_dir = ROOT / "viewer" / "public" / "courses" / "mayfield"
    manifest_path = viewer_dir / "manifest.json"
    assert manifest_path.is_file(), "run: python -m golfseek.publish --course mayfield"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["course_name"] == "Mayfield Country Club"
    assert manifest["verified_extent"] is False
    assert not (viewer_dir / "features.geojson").exists()
    assert not (viewer_dir / "holes.json").exists()
    assert not (viewer_dir / "shots.json").exists()

    sand_ridge_features = ROOT / "viewer" / "public" / "courses" / "sand-ridge" / "features.geojson"
    if sand_ridge_features.is_file():
        sand_body = sand_ridge_features.read_text(encoding="utf-8")
        mayfield_features = viewer_dir / "features.geojson"
        assert not mayfield_features.is_file() or mayfield_features.read_text(encoding="utf-8") != sand_body