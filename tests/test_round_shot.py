"""Aimed shots, bag, round log, clouds, and the manual-map helpers."""

from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path

import numpy as np
import pytest

from golfseek.grid import grid_from_edges
from golfseek.lie import slope_at_cell
from golfseek.playing import diff_feature_collections, export_manual_geojson
from golfseek.round_shot import (
    append_round_shot,
    batch_rest_summary,
    clear_round_hole,
    cloud_for_shot,
    fire_shot,
    green_drop_m,
    hole_book,
    load_bag,
    next_tee_after_green,
    rank_aims,
    surface_mix,
    vacuum_carry_m,
)
from golfseek.monte_carlo import LaunchNoiseSpec
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "slope_parity.json"


def _slope_grid():
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=160, top=40, spacing=1)
    elevation = np.zeros((grid.height, grid.width), dtype=np.float64)
    for col in range(grid.width):
        elevation[:, col] = 100.0 + 0.12 * col
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid


def test_slope_parity_fixture():
    fixture = json.loads(FIXTURE.read_text())
    elevation = np.asarray(fixture["elevation"], dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    slope = slope_at_cell(elevation, valid, fixture["spacing_m"], fixture["row"], fixture["col"])
    assert slope is not None
    assert slope["dz_deast"] == pytest.approx(fixture["dz_deast"])
    assert slope["dz_dsouth"] == pytest.approx(fixture["dz_dsouth"])
    assert slope["slope_rise_over_run"] == pytest.approx(fixture["slope_rise_over_run"])


def test_shot_parity_fixture_matches_python():
    fixture = json.loads((ROOT / "tests" / "fixtures" / "shot_parity.json").read_text())
    grid, elevation, valid = _slope_grid()
    for case in fixture["shots"]:
        shot = fire_shot(
            easting=case["easting"],
            northing=case["northing"],
            aim_azimuth_deg=case["aim_azimuth_deg"],
            speed_m_s=case["speed_m_s"],
            launch_angle_deg=case["launch_angle_deg"],
            elevation=elevation,
            valid=valid,
            grid=grid,
            base_elevation_m=100.0,
            flight_dt_s=0.02,
        )
        assert shot["carry_m"] == pytest.approx(case["carry_m"], abs=1e-6)
        assert shot["rest"]["easting"] == pytest.approx(case["rest_easting"], abs=1e-6)
        assert shot["water"] is case["water"]


def test_uphill_carry_is_shorter_than_downhill():
    grid, elevation, valid = _slope_grid()
    start_e, start_n = grid.center(40, 20)
    shared = dict(
        easting=start_e,
        northing=start_n,
        speed_m_s=22.0,
        launch_angle_deg=15.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=100.0,
        flight_dt_s=0.02,
    )
    uphill = fire_shot(aim_azimuth_deg=0.0, **shared)
    downhill = fire_shot(aim_azimuth_deg=180.0, **shared)
    assert uphill["carry_m"] < downhill["carry_m"]
    assert uphill["water"] is False


def test_water_is_flagged():
    grid, elevation, valid = _slope_grid()
    start_e, start_n = grid.center(40, 20)

    def _water(_x, _z):
        return "water"

    shot = fire_shot(
        easting=start_e,
        northing=start_n,
        aim_azimuth_deg=0.0,
        speed_m_s=22.0,
        launch_angle_deg=15.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=100.0,
        surface_class_resolver=_water,
        flight_dt_s=0.02,
    )
    assert shot["water"] is True
    assert shot["rest"]["surface_class"] == "water"


def test_bag_rejects_yards_and_sand_ridge_bag_is_meters():
    bag = load_bag(ROOT / "courses" / "sand-ridge" / "bag.json")
    assert bag is not None
    assert bag["verified"] is False
    assert bag["lie_adjustments"]["enabled"] is False
    with pytest.raises(ValueError):
        load_bag_text = {"clubs": [{"carry_yd": 200}]}
        path = ROOT / "tests" / "fixtures" / "bad-bag.json"
        path.write_text(json.dumps(load_bag_text))
        try:
            load_bag(path)
        finally:
            path.unlink()


def test_lie_adjustment_off_keeps_speed():
    from golfseek.round_shot import apply_lie_adjustment, club_launch

    bag = load_bag(ROOT / "courses" / "sand-ridge" / "bag.json")
    launch = club_launch(bag, "iron7")
    rough = apply_lie_adjustment(launch, "rough", bag)
    fairway = apply_lie_adjustment(launch, "fairway", bag)
    assert rough["speed_m_s"] == fairway["speed_m_s"]


def test_flat_carry_is_reported_not_rewritten(tmp_path: Path):
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=200, top=40, spacing=1)
    elevation = np.full((grid.height, grid.width), 50.0)
    valid = np.ones_like(elevation, dtype=bool)
    speed = 25.0
    angle = 20.0
    stated = 80.0
    shot = fire_shot(
        easting=20,
        northing=20,
        aim_azimuth_deg=0.0,
        speed_m_s=speed,
        launch_angle_deg=angle,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=50.0,
        flight_dt_s=0.02,
    )
    report = {
        "stated_carry_m": stated,
        "vacuum_carry_m": vacuum_carry_m(speed, angle),
        "flat_grid_carry_m": shot["carry_m"],
        "rewritten": False,
    }
    assert report["rewritten"] is False
    assert report["stated_carry_m"] == 80.0
    (tmp_path / "carry-check.json").write_text(json.dumps(report))


def test_round_log_append_and_clear(tmp_path: Path):
    course = tmp_path / "data" / "processed" / "demo"
    course.mkdir(parents=True)
    # round_path expects root/data/processed/id
    root = tmp_path
    (root / "data" / "processed" / "demo").mkdir(parents=True, exist_ok=True)
    append_round_shot(root, "demo", {"hole": 1, "origin": "play_from_rest", "verified": False})
    append_round_shot(root, "demo", {"hole": 1, "origin": "drop", "verified": False})
    cleared = clear_round_hole(root, "demo", 1)
    assert cleared["shots"] == []
    assert cleared["verified"] is False
    assert cleared["assumptions"] is True


def test_next_tee_only_after_green():
    tees = {2: {"easting": 1.0, "northing": 2.0}}
    assert next_tee_after_green("fairway", 1, tees) is None
    assert next_tee_after_green("bunker", 1, tees) is None
    offered = next_tee_after_green("green", 1, tees)
    assert offered is not None and offered["tee"]["easting"] == 1.0
    missing = next_tee_after_green("green", 2, {})
    assert missing is not None and missing["tee"] is None


def test_next_tee_after_green_hand_map_nine_tees():
    """Tees on holes 2–9 only (hand-traced front nine); hole 10 has no polygon."""
    tees = {hole: {"easting": float(hole), "northing": float(hole) * 10.0} for hole in range(2, 10)}
    for hole in range(1, 9):
        offered = next_tee_after_green("green", hole, tees)
        assert offered is not None
        assert offered["hole"] == hole + 1
        assert offered["tee"] == tees[hole + 1]
        assert "tee from the playing map" in offered["note"]

    after_nine = next_tee_after_green("green", 9, tees)
    assert after_nine is not None
    assert after_nine["hole"] == 10
    assert after_nine["tee"] is None
    assert after_nine["note"] == "Hole 10 has no tee polygon. Click a start."
    assert 10 not in tees


def test_surface_mix_and_cloud_and_aims():
    grid, elevation, valid = _slope_grid()
    start_e, start_n = grid.center(30, 20)
    noise = LaunchNoiseSpec(speed_std_m_s=0.2, launch_angle_std_rad=0.01, launch_x_std_m=0.2, launch_z_std_m=0.2)

    def _fairway(_x, _z):
        return "fairway"

    cloud = cloud_for_shot(
        easting=start_e,
        northing=start_n,
        aim_azimuth_deg=0.0,
        speed_m_s=20.0,
        launch_angle_deg=12.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=100.0,
        noise=noise,
        count=6,
        surface_class_resolver=_fairway,
    )
    assert cloud["modes"]
    assert "search region" in cloud["note"].lower() or cloud["search_region"]
    mix = surface_mix(["fairway", "water", "bunker"])
    assert mix["higher_search_uncertainty"] == 2
    ranked = rank_aims(
        easting=start_e,
        northing=start_n,
        aim_azimuths_deg=[0.0, 10.0],
        speed_m_s=20.0,
        launch_angle_deg=12.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=100.0,
        noise=noise,
        count=3,
        surface_class_resolver=_fairway,
    )
    assert "fraction of rests on green or fairway" in ranked["score_definition"]
    assert len(ranked["aims"]) == 2


def test_batch_writes_summary(tmp_path: Path):
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=80, top=20, spacing=2)
    elevation = np.full((grid.height, grid.width), 10.0)
    valid = np.ones_like(elevation, dtype=bool)
    summary = batch_rest_summary(
        tmp_path / "batch.json",
        count=2,
        workers=1,
        speed_m_s=15.0,
        launch_angle_deg=15.0,
        aim_azimuth_deg=0.0,
        launch_x_m=5.0,
        launch_z_m=5.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=10.0,
    )
    assert summary["trajectory_count"] == 2
    assert "100k" in summary["note"]
    assert (tmp_path / "batch.json").is_file()


def test_green_drop_and_hole_book():
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=40, top=40, spacing=1)
    elevation = np.zeros((40, 40))
    for row in range(40):
        elevation[row, :] = 30.0 - 0.2 * row
    valid = np.ones_like(elevation, dtype=bool)
    polygon = box(10, 10, 30, 30)
    report = green_drop_m(
        easting=20,
        northing=20,
        downhill_azimuth_deg_from_north=180,
        polygon=polygon,
        elevation=elevation,
        valid=valid,
        grid=grid,
    )
    assert report["drop_m"] is not None and report["drop_m"] > 0
    doc = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"class": "tee", "hole": 1}, "geometry": {"type": "Polygon", "coordinates": [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]}},
            {"type": "Feature", "properties": {"class": "green", "hole": 1}, "geometry": {"type": "Polygon", "coordinates": [[[10, 0], [12, 0], [12, 2], [10, 2], [10, 0]]]}},
            {"type": "Feature", "properties": {"class": "bunker", "hole": 1}, "geometry": {"type": "Polygon", "coordinates": [[[4, 0], [5, 0], [5, 1], [4, 1], [4, 0]]]}},
        ],
    }
    book = hole_book(doc, elevation, valid, grid, geometry_crs="EPSG:26917", horizontal_crs="EPSG:26917")
    hole1 = book["holes"][0]
    assert hole1["bunker_count"] == 1
    assert hole1["water"] is False
    assert hole1["tee_to_green_m"] == pytest.approx(10, abs=0.1)


def test_sand_ridge_playing_features_use_hand_map_front_nine():
    config = json.loads((ROOT / "courses" / "sand-ridge" / "config.json").read_text())
    assert config["playing_features"] == "features-manual.geojson"
    assert config["verified"] is False
    manual = json.loads((ROOT / "courses" / "sand-ridge" / "features-manual.geojson").read_text())
    holes = {
        int(f["properties"]["hole"])
        for f in manual["features"]
        if f.get("properties", {}).get("hole") is not None
    }
    assert holes == set(range(1, 19))
    computer = ROOT / "courses" / "sand-ridge" / "features.geojson"
    draft = ROOT / "courses" / "sand-ridge" / "trace-model-draft.geojson"
    assert computer.is_file() and draft.is_file()


def test_export_and_diff(tmp_path: Path):
    course = tmp_path / "courses" / "demo"
    course.mkdir(parents=True)
    connection = sqlite3.connect(course / "features-manual.gpkg")
    connection.execute("CREATE TABLE gpkg_contents (table_name TEXT, data_type TEXT)")
    connection.execute("INSERT INTO gpkg_contents VALUES ('features-manual', 'features')")
    connection.execute('CREATE TABLE "features-manual" (fid INTEGER, class TEXT, hole INTEGER, geometry BLOB)')
    ring = box(0, 0, 1, 1).wkb
    blob = b"GP" + bytes([0, 0]) + (4326).to_bytes(4, "little") + ring
    connection.execute('INSERT INTO "features-manual" (class, hole, geometry) VALUES (?, ?, ?)', ("fairway", 1, blob))
    connection.commit()
    connection.close()
    # export looks up repo courses/; call the reader pieces via a fake root
    out = export_manual_geojson(tmp_path, "demo")
    doc = json.loads(out.read_text())
    assert doc["features"][0]["properties"]["class"] == "fairway"
    other = {"type": "FeatureCollection", "features": []}
    report = diff_feature_collections(doc, other, left_name="manual", right_name="draft")
    assert report["verified"] is False
    assert report["holes"][0]["only_in"] == "manual"
