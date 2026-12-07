"""T66 — holes with tee, fairway, and green on the playing map."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.features_holes import holes_with_tee_fairway_and_green

ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / "courses" / "sand-ridge" / "features-manual.geojson"


def _square(hole: int, class_name: str, x0: float, y0: float) -> dict:
    return {
        "type": "Feature",
        "properties": {"class": class_name, "hole": hole},
        "geometry": {
            "type": "Polygon",
            "coordinates": [
                [[x0, y0], [x0 + 1, y0], [x0 + 1, y0 + 1], [x0, y0 + 1], [x0, y0]]
            ],
        },
    }


def test_holes_with_all_three_playing_surfaces():
    doc = {
        "type": "FeatureCollection",
        "features": [
            _square(1, "tee", 0, 0),
            _square(1, "fairway", 10, 0),
            _square(1, "green", 20, 0),
            _square(2, "tee", 0, 10),
            _square(2, "fairway", 10, 10),
            _square(3, "tee", 0, 20),
            _square(3, "fairway", 10, 20),
            _square(3, "green", 20, 20),
        ],
    }
    assert holes_with_tee_fairway_and_green(doc) == [1, 3]


def test_sand_ridge_manual_front_nine():
    if not MANUAL.is_file():
        pytest.skip("courses/sand-ridge/features-manual.geojson not present")
    doc = json.loads(MANUAL.read_text())
    assert holes_with_tee_fairway_and_green(doc) == list(range(1, 19))