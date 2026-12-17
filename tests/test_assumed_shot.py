"""T25 — one assumed shot with elevation sampling and polygon surface lookup."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest

from golfseek.assumed_shot import (
    ASSUMED_LAUNCH_ANGLE_DEG,
    ASSUMED_LAUNCH_SPEED_M_S,
    run_assumed_shot_on_prepared,
)
from golfseek.features_holes import (
    aim_azimuth_rad_from_projected_delta,
    all_numbered_fairways_present,
    centroid_to_far_fairway_aim_azimuth_rad,
    fairway_farthest_boundary_point_from_centroid,
    interior_point_in_numbered_fairway,
    numbered_fairway_union,
)
from golfseek.grid import grid_from_edges, point_in_projected_bounds

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "assumed_shot_t25.json"
ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE_FEATURES = ROOT / "courses" / "sand-ridge" / "features.geojson"
SAND_RIDGE_PROCESSED = ROOT / "data" / "processed" / "sand-ridge"
CRS = "EPSG:26917"


def _load(path: Path) -> dict:
    return json.loads(path.read_text())


def _flat_grid(*, width: int = 500, height: int = 80):
    spacing = 1.0
    grid = grid_from_edges(
        crs=CRS,
        left=0.0,
        bottom=0.0,
        right=float(width * spacing),
        top=float(height * spacing),
        spacing=spacing,
    )
    elevation = np.full((grid.height, grid.width), 250.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid, 250.0


def test_aim_helper_on_elongated_fairway():
    doc = _load(FIXTURE)
    merged = numbered_fairway_union(doc, 1, horizontal_crs=CRS, geometry_crs=CRS)
    assert merged is not None
    fx, fy = fairway_farthest_boundary_point_from_centroid(merged)
    cx, cy = float(merged.centroid.x), float(merged.centroid.y)
    assert max(abs(fx - cx), abs(fy - cy)) > 100.0
    aim = centroid_to_far_fairway_aim_azimuth_rad(merged)
    expected = aim_azimuth_rad_from_projected_delta(fx - cx, fy - cy)
    assert aim == pytest.approx(expected)
    assert fx > cx


def test_assumed_shot_on_synthetic_grid():
    doc = _load(FIXTURE)
    grid, elevation, valid, base = _flat_grid()
    start_e, start_n = interior_point_in_numbered_fairway(
        doc, 1, horizontal_crs=CRS, geometry_crs=CRS
    )
    assert point_in_projected_bounds(start_e, start_n, grid)
    result = run_assumed_shot_on_prepared(
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        features_doc=doc,
        hole=1,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        speed_m_s=32.0,
        launch_angle_rad=math.radians(24.0),
        aim_azimuth_rad=0.0,
    )
    assert "assumption" in result["note"].lower()
    assert result["launch_assumptions"]["speed_m_s"] == 32.0
    assert result["start"]["surface_class"] == "fairway"
    assert result["carry_m"] > 0.0
    rest = result["rest"]
    assert point_in_projected_bounds(rest["easting"], rest["northing"], grid)
    assert rest["surface_class"] in {"fairway", "bunker", "unknown"}


def test_sand_ridge_hole_one_shot_when_prepared(shot_root):
    if not SAND_RIDGE_FEATURES.is_file():
        pytest.skip("sand-ridge features.geojson missing")
    from golfseek.features_holes import all_numbered_fairways_present

    doc = _load(SAND_RIDGE_FEATURES)
    if not all_numbered_fairways_present(doc):
        pytest.skip("fewer than 18 numbered fairways")
    manifest_path = SAND_RIDGE_PROCESSED / "manifest.json"
    if not manifest_path.is_file():
        pytest.skip("run prepare for sand-ridge")
    from golfseek.assumed_shot import load_prepared_package, write_hole_shot_result

    grid, elevation, valid, base, _ = load_prepared_package(SAND_RIDGE_PROCESSED)
    result = run_assumed_shot_on_prepared(
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        features_doc=doc,
        hole=1,
        horizontal_crs=CRS,
        geometry_crs="EPSG:4326",
        speed_m_s=ASSUMED_LAUNCH_SPEED_M_S,
        launch_angle_rad=math.radians(ASSUMED_LAUNCH_ANGLE_DEG),
    )
    rest = result["rest"]
    assert point_in_projected_bounds(rest["easting"], rest["northing"], grid)
    out = write_hole_shot_result(shot_root, "sand-ridge", 1)
    assert out == shot_root / "data/processed/sand-ridge/shot-hole-01.json"
    assert out.is_file()


def test_tee_assumed_shot_on_synthetic_grid():
    from tests.test_tee_shot_carry import _flat_grid, _flat_hole_doc

    from golfseek.assumed_shot import (
        PLAYING_SHOTS_FILE_NOTE,
        run_tee_assumed_shot_on_prepared,
    )

    doc = _flat_hole_doc()
    grid, elevation, valid, base = _flat_grid()
    result = run_tee_assumed_shot_on_prepared(
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        features_doc=doc,
        hole=1,
        horizontal_crs=CRS,
        geometry_crs=CRS,
    )
    assert result is not None
    assert "tee polygon" in result["note"].lower() or "green centroid" in result["note"].lower()
    assert result["start"]["surface_class"] == "tee"
    assert "tee" in result["start"]["note"].lower()
    assert result["launch_assumptions"]["speed_m_s"] > 0
    assert result["carry_m"] > 0


def test_sand_ridge_shots_json_uses_tee_start_and_green_aim(shot_root, course_package):
    from golfseek.config import load_course
    from golfseek.playing import course_features_path

    playing = course_features_path(ROOT, "sand-ridge")
    if not playing.is_file():
        pytest.skip("sand-ridge playing features missing")
    config = load_course(ROOT, "sand-ridge")
    if not config.get("playing_features"):
        pytest.skip("sand-ridge has no playing_features config")
    manifest_path = SAND_RIDGE_PROCESSED / "manifest.json"
    if not manifest_path.is_file():
        pytest.skip("run prepare for sand-ridge")
    from golfseek.assumed_shot import (
        PLAYING_SHOTS_FILE_NOTE,
        load_prepared_package,
    )

    grid, _elev, _valid, _base, _ = load_prepared_package(SAND_RIDGE_PROCESSED)
    out = course_package
    assert out == shot_root / "data/processed/sand-ridge/shots.json"
    payload = _load(out)
    assert PLAYING_SHOTS_FILE_NOTE.split(".")[0] in payload["note"]
    assert "tee polygon" in payload["note"].lower()
    assert "green" in payload["note"].lower()
    assert "not a measured" in payload["note"].lower()
    assert payload["missing_holes"] == []
    assert len(payload["shots"]) == 18
    shot_holes = [s["hole"] for s in payload["shots"]]
    assert shot_holes == list(range(1, 19))
    for shot in payload["shots"]:
        assert shot["start"]["surface_class"] == "tee"
        assert shot["launch_assumptions"]["speed_m_s"] > 0
        assert shot["launch_assumptions"]["launch_angle_deg"] == ASSUMED_LAUNCH_ANGLE_DEG
        assert "green" in shot["launch_assumptions"]["aim_note"].lower()
        assert "fairway centroid" not in shot["launch_assumptions"]["aim_note"].lower()
        rest = shot["rest"]
        assert point_in_projected_bounds(rest["easting"], rest["northing"], grid)


def test_monte_carlo_cloud_json_on_synthetic_fairway():
    from golfseek.assumed_shot import _resolver_from_lookup
    from golfseek.monte_carlo import monte_carlo_cloud_to_json, simulate_monte_carlo_resting_cloud
    from golfseek.surface_lookup import SurfacePolygonLookup

    doc = _load(FIXTURE)
    grid, elevation, valid, base = _flat_grid()
    start_e, start_n = interior_point_in_numbered_fairway(
        doc, 1, horizontal_crs=CRS, geometry_crs=CRS
    )
    launch_x, launch_z = grid.local_xz(start_e, start_n)
    lookup = SurfacePolygonLookup.from_features_doc(
        doc, horizontal_crs=CRS, geometry_crs=CRS
    )
    resolver = _resolver_from_lookup(lookup, grid)
    aim = centroid_to_far_fairway_aim_azimuth_rad(
        numbered_fairway_union(doc, 1, horizontal_crs=CRS, geometry_crs=CRS)
    )
    cloud = simulate_monte_carlo_resting_cloud(
        32.0,
        math.radians(24.0),
        elevation,
        valid,
        grid,
        base,
        trajectory_count=40,
        seed=11,
        launch_x_m=launch_x,
        launch_z_m=launch_z,
        aim_azimuth_rad=aim,
        surface_class_resolver=resolver,
        default_surface_without_grid="unknown",
    )
    payload = monte_carlo_cloud_to_json(cloud, extra={"hole": 1})
    assert cloud.trajectory_count_completed >= 30
    assert len(payload["resting_local_x_m"]) == cloud.trajectory_count_completed
    assert payload["modes"]
    assert "assumption" in payload["note"].lower()