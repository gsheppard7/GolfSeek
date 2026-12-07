"""Observation weights for a search region. Confirmed finds stay out of course files."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from golfseek.localize import condition_cloud, confirm_find, sample_weight
from golfseek.monte_carlo import dispersion_payload


def _rows():
    rows = []
    for lateral in (-20, -5, 5, 22):
        rows.append(
            {
                "landing_x": 100,
                "landing_z": lateral,
                "rest_x": 140,
                "rest_z": lateral,
                "carry_m": 150,
                "total_m": 160,
                "surface": "rough",
                "landing_surface": "fairway",
                "lateral_m": lateral,
                "early_lateral_m": lateral,
                "curve_m": lateral * 0.2,
                "mishit": lateral > 15,
                "trajectory": None,
            }
        )
    return rows


def test_right_observation_downweights_a_left_start():
    left = {"early_lateral_m": -20, "curve_m": -4, "lateral_m": -20, "carry_m": 150, "mishit": False}
    right = {"early_lateral_m": 18, "curve_m": 6, "lateral_m": 18, "carry_m": 150, "mishit": False}
    observation = {"observed_start": "right", "observed_curve": "right", "confidence": "high"}
    assert sample_weight(left, observation) < sample_weight(right, observation) * 0.5


def test_missing_observations_keep_a_broad_note():
    cloud = {"rows": _rows(), "seed": 3, "trajectory_count_requested": 4, "trajectory_count_completed": 4, "elapsed_s": 0.1, "dt_s": 0.01, "note": "test"}
    payload = condition_cloud(cloud, {"confidence": "low", "seed": 3}, 0.0)
    assert "broad" in payload["uncertainty"]
    assert abs(sum(payload["weights"]) - 1) < 1e-6
    assert payload["regions"]["rest"]


def test_confirm_writes_local_json_only(tmp_path: Path):
    course = tmp_path / "courses" / "sand-ridge"
    course.mkdir(parents=True)
    features = course / "features-manual.geojson"
    features.write_text('{"type":"FeatureCollection","features":[]}')
    before = features.read_bytes()
    result = confirm_find(
        tmp_path,
        {"course_id": "sand-ridge", "hole": 1, "club_id": "driver", "easting": 1, "northing": 2, "surface": "rough"},
    )
    assert result["saved"] is True
    saved = json.loads((tmp_path / "data" / "local" / "finds.json").read_text())
    assert saved[0]["easting"] == 1
    assert saved[0]["verified"] is False
    assert features.read_bytes() == before
    assert not np.any(np.array(dispersion_payload({"rows": _rows(), "seed": 1, "trajectory_count_requested": 4, "trajectory_count_completed": 4, "elapsed_s": 0, "dt_s": 0.01, "note": "n"}, 0)["resting_local_x_m"]) == 0)
