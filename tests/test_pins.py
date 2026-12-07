"""Default pins sit inside the green. A move off the green is rejected."""

from __future__ import annotations

import pytest
from shapely.geometry import Point

from golfseek.features_holes import numbered_green_union
from golfseek.pins import default_pin, pin_position, reset_pin, save_pin


def _green(lon: float, lat: float) -> dict:
    ring = [
        [lon, lat],
        [lon + 0.0004, lat],
        [lon + 0.0004, lat + 0.0003],
        [lon, lat + 0.0003],
        [lon, lat],
    ]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"class": "green", "hole": 1},
                "geometry": {"type": "Polygon", "coordinates": [ring]},
            }
        ],
    }


def test_default_pin_is_inside_the_green(tmp_path):
    features = _green(-81.21, 41.53)
    pin = default_pin(features, 1, "EPSG:26917")
    assert pin is not None
    green = numbered_green_union(features, 1, horizontal_crs="EPSG:26917", geometry_crs="EPSG:4326")
    assert green.covers(Point(*pin))
    active = pin_position(features, 1, root=tmp_path, horizontal_crs="EPSG:26917")
    assert active == pin


def test_pin_must_stay_on_the_green(tmp_path):
    features = _green(-81.21, 41.53)
    pin = default_pin(features, 1, "EPSG:26917")
    assert pin is not None
    saved = save_pin(features, root=tmp_path, horizontal_crs="EPSG:26917", hole=1, easting=pin[0], northing=pin[1])
    placed = next(row for row in saved["pins"] if row["hole"] == 1)
    assert placed["source"] == "placed"
    with pytest.raises(ValueError, match="green"):
        save_pin(features, root=tmp_path, horizontal_crs="EPSG:26917", hole=1, easting=pin[0] + 500, northing=pin[1])
    reset = reset_pin(features, root=tmp_path, horizontal_crs="EPSG:26917", hole=1)
    assert next(row for row in reset["pins"] if row["hole"] == 1)["source"] == "green_interior"
