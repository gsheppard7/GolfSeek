"""T70 / T80 — tee-shots.json shape, Sand Ridge front nine, and second shots."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.config import find_root
from golfseek.features_holes import numbered_green_union
from shapely.geometry import Point, Polygon

from golfseek.tee_shot_carry import (
    TEE_SHOT_REST_SUMMARY_NOTE,
    choose_tee_shot_rest_along_green_aim,
    horizontal_distance_to_green_m,
    summarize_tee_shot_rests,
    validate_tee_shot_record,
    write_tee_shots_json,
)
from tests.test_tee_shot_carry import _flat_grid, _flat_hole_doc

ROOT = find_root()
CRS = "EPSG:26917"


def test_summarize_tee_shot_rests_counts_shot_one_only():
    shots = [
        {"shot": 1, "hole": 1, "rest": {"surface_class": "green"}},
        {"shot": 2, "hole": 1, "rest": {"surface_class": "fairway"}},
        {"shot": 1, "hole": 2, "rest": {"surface_class": "water"}},
        {"shot": 1, "hole": 3, "rest": {"surface_class": "bunker"}},
    ]
    summary = summarize_tee_shot_rests(shots)
    assert summary["tee_shot_count"] == 3
    assert summary["counts"] == {"green": 1, "water": 1, "bunker": 1}
    assert summary["water"] == 1
    assert summary["bunker"] == 1
    assert summary["note"] == TEE_SHOT_REST_SUMMARY_NOTE
    assert "not a measured pattern" in summary["note"]
    assert "not a search result" in summary["note"]


def test_horizontal_distance_to_green_polygon():
    green = Polygon([(0, 0), (10, 0), (10, 10), (0, 10), (0, 0)])
    assert horizontal_distance_to_green_m(green, 5.0, 5.0) == 0.0
    outside = Point(20.0, 5.0)
    assert horizontal_distance_to_green_m(green, outside.x, outside.y) == pytest.approx(
        green.distance(outside)
    )


def test_validate_tee_shot_record_on_synthetic_hole():
    doc = _flat_hole_doc()
    grid, elevation, valid, base = _flat_grid()
    record = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert record is not None
    green_poly = numbered_green_union(doc, 1, horizontal_crs=CRS, geometry_crs=CRS)
    assert green_poly is not None
    rest = record["rest"]
    expected = horizontal_distance_to_green_m(
        green_poly, float(rest["easting"]), float(rest["northing"])
    )
    assert record["distance_to_green_m"] == pytest.approx(expected)
    validate_tee_shot_record(record)


@pytest.mark.skipif(
    not (ROOT / "data" / "processed" / "sand-ridge" / "manifest.json").is_file(),
    reason="Sand Ridge prepared package not present",
)
def test_sand_ridge_tee_shots_json():
    tee_path = write_tee_shots_json(ROOT, "sand-ridge")

    payload = json.loads(tee_path.read_text(encoding="utf-8"))
    assert payload["assumptions"] is True
    assert payload["verified"] is False
    assert payload["missing_holes"] == []

    by_hole: dict[int, list[dict]] = {}
    for shot in payload["shots"]:
        by_hole.setdefault(int(shot["hole"]), []).append(shot)
    assert set(by_hole) == set(range(1, 19))

    for hole in range(1, 19):
        hole_shots = by_hole[hole]
        first_shots = [s for s in hole_shots if s.get("shot") == 1]
        second_shots = [s for s in hole_shots if s.get("shot") == 2]
        assert len(first_shots) == 1
        first = first_shots[0]
        if first["rest"]["surface_class"] == "green":
            assert second_shots == []
            assert len(hole_shots) == 1
        else:
            assert len(second_shots) == 1
            second = second_shots[0]
            assert second["start"]["easting"] == first["rest"]["easting"]
            assert second["start"]["northing"] == first["rest"]["northing"]
            assert len(hole_shots) == 2

    first_rests: dict[str, int] = {}
    for shot in payload["shots"]:
        if shot.get("shot") == 1:
            cls = shot["rest"]["surface_class"]
            first_rests[cls] = first_rests.get(cls, 0) + 1
    summary = payload["tee_shot_rest_summary"]
    assert summary["tee_shot_count"] == 18
    assert summary["counts"] == first_rests
    assert summary["water"] == first_rests.get("water", 0)
    assert summary["bunker"] == first_rests.get("bunker", 0)
    assert summary["note"] == TEE_SHOT_REST_SUMMARY_NOTE

    for shot in payload["shots"]:
        validate_tee_shot_record(shot)
        if shot.get("shot") == 1:
            start = shot["start"]
            assert start["surface_class"] == "tee"
            assert isinstance(start.get("elevation_m"), (int, float))
            assert isinstance(start.get("vertical_datum"), str) and start["vertical_datum"].strip()
            assert isinstance(start.get("slope"), dict)
            assert "slope_rise_over_run" in start["slope"]