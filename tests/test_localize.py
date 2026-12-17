"""Observation weights for a search region. Confirmed finds stay out of course files."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from golfseek.localize import condition_cloud, confirm_find, sample_weight
from golfseek.monte_carlo import dispersion_payload
from golfseek.shot_api import ballistic_cloud, find_response
from tests.test_ballistics import _flat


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


def _test_runtime():
    """Test-only flat terrain with room to translate the same launch."""
    grid, elevation, valid = _flat(length=1100, width=800)
    return SimpleNamespace(
        root=Path(__file__).resolve().parents[1], grid=grid, elevation=elevation,
        valid=valid, base=80.0, resolve=lambda x, z: "fairway",
    )


def test_finder_bands_follow_the_launch_after_weighting():
    runtime = _test_runtime()
    body = dict(easting=101, northing=599, club_id="driver", aim_azimuth_deg=0,
                count=20, seed=13, observed_start="right")
    first = find_response(runtime, body)
    shifted = find_response(runtime, {**body, "easting": 501, "northing": 299})
    assert first["weights"] == shifted["weights"]
    assert first["distance_to_search_m"] == pytest.approx(shifted["distance_to_search_m"])
    assert shifted["search_center"]["northing"] == pytest.approx(first["search_center"]["northing"] - 300)
    for kind in ("landing", "rest"):
        assert first["regions"][kind]
        for a, b in zip(first["regions"][kind], shifted["regions"][kind], strict=True):
            assert a["label"] == b["label"]
            assert a["inner_radius_m"] == b["inner_radius_m"]
            assert a["outer_radius_m"] == b["outer_radius_m"]
            for p, q in zip(a["points"], b["points"], strict=True):
                assert q["x"] == pytest.approx(p["x"] + 400, abs=0.002)
                assert q["z"] == pytest.approx(p["z"] + 300, abs=0.002)
    assert "rows" not in first and "highlight" not in first
    assert first["verified"] is False
    ordinary = ballistic_cloud(runtime, body)
    assert ordinary["highlight"]["seed"] == body["seed"]
    assert ordinary["club_id"] == first["club_id"] == "driver"


def test_weighted_split_and_empty_search():
    # Test-only draws, with short and full shots separated in range from the ball.
    rows = [
        {**row, "landing_x": 400 + distance, "rest_x": 410 + distance,
         "landing_z": 300 + row["landing_z"], "rest_z": 300 + row["rest_z"]}
        for distance in (70, 170) for row in _rows()
    ]
    cloud = dict(rows=rows, launch_x_m=400, launch_z_m=300, seed=3,
                 trajectory_count_requested=8, trajectory_count_completed=8,
                 elapsed_s=0.1, dt_s=0.01, note="test")
    payload = condition_cloud(cloud, {"observed_start": "right"}, 0.0)
    for kind in ("landing", "rest"):
        assert {band["group"] for band in payload["regions"][kind]} == {0, 1}
    empty = condition_cloud({**cloud, "rows": [], "trajectory_count_completed": 0}, {}, 0.0)
    assert empty["regions"] == {"landing": [], "rest": []}
    assert "search_center_local" not in empty
    assert "No completed" in empty["uncertainty"]
