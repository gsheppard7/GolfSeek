"""Scorecard totals and a geometry report that does not edit polygons."""

from __future__ import annotations

import json
from pathlib import Path

from golfseek.config import find_root
from golfseek.scorecard import load_scorecard, validate_scorecard, yardage_report


def test_sand_ridge_scorecard_totals_and_par():
    root = find_root()
    card = load_scorecard(root / "courses" / "sand-ridge" / "scorecard.json")
    assert card["verified"] is False
    assert len(card["holes"]) == 18
    assert sum(hole["par"] for hole in card["holes"]) == 72
    viewer = json.loads((root / "viewer" / "public" / "scorecards" / "sand-ridge.json").read_text())
    assert viewer == card
    assert card["holes"][4]["multiple_greens"] is True
    assert card["holes"][17]["split_fairway"] is True
    assert card["tee_sets"][0]["womens_rating"] is None
    assert card["tee_sets"][0]["mens_rating"] == 75.8


def test_bad_total_is_rejected():
    root = find_root()
    card = json.loads((root / "courses" / "sand-ridge" / "scorecard.json").read_text())
    card["tee_sets"][0]["total_yards"] = 1
    problems = validate_scorecard(card)
    assert any("double_diamond" in problem for problem in problems)


def test_report_flags_a_delta_and_leaves_the_file_alone(tmp_path: Path):
    root = find_root()
    manual = root / "courses" / "sand-ridge" / "features-manual.geojson"
    before = manual.read_bytes()
    square = lambda coords: {"type": "Polygon", "coordinates": [coords]}
    features = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"class": "tee", "hole": 1},
                "geometry": square([(0, 0), (12, 0), (12, 12), (0, 12), (0, 0)]),
            },
            {
                "type": "Feature",
                "properties": {"class": "green", "hole": 1},
                "geometry": square([(200, 0), (220, 0), (220, 16), (200, 16), (200, 0)]),
            },
        ],
    }
    card = {
        "holes": [
            {
                "hole": 1,
                "name": "Test",
                "par": 4,
                "yards": {"double_diamond": 100},
                "multiple_greens": False,
            },
            {"hole": 2, "name": "Missing", "par": 3, "yards": {"double_diamond": 150}, "multiple_greens": False},
        ]
    }
    report = yardage_report(features, card, geometry_crs="EPSG:26917", horizontal_crs="EPSG:26917")
    assert report["holes"][0]["status"] == "mapped"
    assert abs(report["holes"][0]["delta_yards"]) > 50
    assert report["holes"][1]["status"] == "unmapped"
    assert "not changed" in report["note"]
    assert manual.read_bytes() == before
    snapshot = json.loads(json.dumps(features))
    yardage_report(features, card, geometry_crs="EPSG:26917", horizontal_crs="EPSG:26917")
    assert json.loads(json.dumps(features)) == snapshot
    assert not (tmp_path / "features.geojson").exists()
