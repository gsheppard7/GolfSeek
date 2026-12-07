"""T68 — first-shot aim from tee toward green centroid."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from golfseek.features_holes import (
    aim_azimuth_rad_from_projected_delta,
    centroid_to_far_fairway_aim_azimuth_rad,
    numbered_fairway_union,
    tee_first_shot_aim_azimuth_rad,
    tee_first_shot_start,
)

ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / "courses" / "sand-ridge" / "features-manual.geojson"
CRS = "EPSG:26917"


def _feature(hole: int, class_name: str, coords: list) -> dict:
    return {
        "type": "Feature",
        "properties": {"class": class_name, "hole": hole},
        "geometry": {"type": "Polygon", "coordinates": [coords]},
    }


def test_tee_west_of_green_aims_at_green_not_far_fairway_corner():
    """Elongated fairway with a far northern spur; aim still follows the green."""
    tee = [(0, 8), (8, 8), (8, 12), (0, 12), (0, 8)]
    fairway = [
        (0, 0),
        (120, 0),
        (120, 40),
        (40, 40),
        (40, 200),
        (20, 200),
        (20, 40),
        (0, 40),
        (0, 0),
    ]
    green = [(100, 8), (118, 8), (118, 12), (100, 12), (100, 8)]
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(1, "tee", tee),
            _feature(1, "fairway", fairway),
            _feature(1, "green", green),
        ],
    }
    start = tee_first_shot_start(doc, 1, geometry_crs=CRS)
    assert start is not None
    merged = numbered_fairway_union(doc, 1, geometry_crs=CRS)
    assert merged is not None

    aim = tee_first_shot_aim_azimuth_rad(doc, 1, geometry_crs=CRS)
    assert aim is not None
    gx = 109.0
    gy = 10.0
    expected = aim_azimuth_rad_from_projected_delta(gx - start[0], gy - start[1])
    assert aim == pytest.approx(expected)
    assert abs(aim) < math.radians(25.0)

    fairway_aim = centroid_to_far_fairway_aim_azimuth_rad(merged)
    assert fairway_aim < math.radians(-30.0)
    assert aim - fairway_aim > math.radians(40.0)


def test_hole_without_green_has_no_tee_aim():
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(3, "tee", [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]),
            _feature(3, "fairway", [[10, 0], [30, 0], [30, 8], [10, 8], [10, 0]]),
        ],
    }
    assert tee_first_shot_start(doc, 3, geometry_crs=CRS) is not None
    assert tee_first_shot_aim_azimuth_rad(doc, 3, geometry_crs=CRS) is None


def test_sand_ridge_manual_front_nine_has_green_aim():
    if not MANUAL.is_file():
        pytest.skip("courses/sand-ridge/features-manual.geojson not present")
    doc = json.loads(MANUAL.read_text())
    for hole in range(1, 19):
        assert tee_first_shot_aim_azimuth_rad(doc, hole, geometry_crs="EPSG:4326") is not None