"""T82 — shared tee-aim parity fixture."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from golfseek.features_holes import (
    aim_azimuth_rad_from_projected_delta,
    tee_first_shot_aim_azimuth_rad,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "tee_aim_parity.json"


def _load() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_tee_aim_parity_fixture_matches_recomputed_aim():
    data = _load()
    assert data["label"].startswith("test-only")
    crs = data["crs"]
    tee_e = data["tee_easting_m"]
    tee_n = data["tee_northing_m"]
    green_e = data["green_centroid_easting_m"]
    green_n = data["green_centroid_northing_m"]
    expected_deg = data["aim_azimuth_deg_from_east"]

    aim_rad = aim_azimuth_rad_from_projected_delta(green_e - tee_e, green_n - tee_n)
    assert math.degrees(aim_rad) == pytest.approx(expected_deg)

    doc = data["features"]
    hole = doc["features"][0]["properties"]["hole"]
    pipeline_rad = tee_first_shot_aim_azimuth_rad(doc, hole, geometry_crs=crs)
    assert pipeline_rad is not None
    assert math.degrees(pipeline_rad) == pytest.approx(expected_deg)