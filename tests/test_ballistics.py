"""Ballistic flight checks. Synthetic grids only."""

from __future__ import annotations

import math

import numpy as np
import pytest

from golfseek.ballistics import simulate_ballistic_shot
from golfseek.grid import grid_from_edges
from golfseek.player import mark_distance_limit
from golfseek.projectile import analytical_flat_landing


def _flat(length: float = 700.0, width: float = 80.0, spacing: float = 2.0):
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=length, top=width, spacing=spacing)
    elevation = np.full((grid.height, grid.width), 80.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid


def _shot(speed: float, **kwargs):
    grid, elevation, valid = _flat()
    params = dict(
        ball_speed_m_s=speed,
        launch_angle_deg=12.0,
        aim_azimuth_deg=0.0,
        spin_rpm=2600.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=20.0,
        launch_z_m=40.0,
        dt_s=0.008,
    )
    params.update(kwargs)
    return simulate_ballistic_shot(**params)


def test_drag_shortens_a_no_spin_shot_versus_vacuum():
    vacuum = analytical_flat_landing(55.0, math.radians(14.0))
    shot = _shot(55.0, spin_rpm=0.0, launch_angle_deg=14.0)
    assert shot["carry_m"] < vacuum.range_m * 0.95


def test_backspin_adds_carry_versus_no_spin():
    spinning = _shot(70.0, spin_rpm=3000.0)
    plain = _shot(70.0, spin_rpm=0.0)
    assert spinning["carry_m"] > plain["carry_m"] + 5.0


def test_headwind_is_shorter_than_tailwind():
    head = _shot(70.0, wind_speed_m_s=8.0, wind_from_deg=90.0)
    tail = _shot(70.0, wind_speed_m_s=8.0, wind_from_deg=270.0)
    assert head["carry_m"] < tail["carry_m"] - 3.0


def test_zero_tilt_stays_near_the_aim_line():
    shot = _shot(70.0, spin_axis_tilt_deg=0.0)
    assert abs(shot["rest"]["z"] - 40.0) < 2.0


def test_opposite_spin_tilts_curve_opposite_ways():
    left = _shot(70.0, spin_axis_tilt_deg=20.0)
    right = _shot(70.0, spin_axis_tilt_deg=-20.0)
    assert (left["rest"]["z"] - 40.0) * (right["rest"]["z"] - 40.0) < 0
    assert abs(left["rest"]["z"] - right["rest"]["z"]) > 4.0


def test_uphill_carry_is_shorter_than_downhill():
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=500, top=40, spacing=2)

    def elevation_for(sign: float) -> np.ndarray:
        elevation = np.zeros((grid.height, grid.width), dtype=np.float64)
        for col in range(grid.width):
            elevation[:, col] = 100.0 + sign * 0.06 * col * grid.spacing_x
        return elevation

    valid = np.ones((grid.height, grid.width), dtype=bool)

    def carry(sign: float) -> float:
        shot = simulate_ballistic_shot(
            ball_speed_m_s=60.0,
            launch_angle_deg=16.0,
            aim_azimuth_deg=0.0,
            spin_rpm=4000.0,
            elevation=elevation_for(sign),
            valid=valid,
            grid=grid,
            base_elevation_m=90.0,
            launch_x_m=30.0,
            launch_z_m=20.0,
            dt_s=0.008,
        )
        return float(shot["carry_m"])

    assert carry(1.0) < carry(-1.0) - 2.0


def test_water_stops_without_a_long_roll():
    grid, elevation, valid = _flat()

    def water(_x: float, _z: float) -> str:
        return "water"

    shot = simulate_ballistic_shot(
        ball_speed_m_s=65.0,
        launch_angle_deg=14.0,
        aim_azimuth_deg=0.0,
        spin_rpm=3000.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=20.0,
        launch_z_m=40.0,
        surface_class_resolver=water,
        dt_s=0.008,
    )
    assert shot["rest"]["surface"] == "water"
    assert any(event["type"] == "penalty" for event in shot["events"])
    assert abs(shot["total_m"] - shot["carry_m"]) < 1.0


def test_rough_rolls_less_than_fairway():
    fairway = _shot(68.0)
    grid, elevation, valid = _flat()

    def rough(_x: float, _z: float) -> str:
        return "rough"

    rough_shot = simulate_ballistic_shot(
        ball_speed_m_s=68.0,
        launch_angle_deg=12.0,
        aim_azimuth_deg=0.0,
        spin_rpm=2600.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=20.0,
        launch_z_m=40.0,
        surface_class_resolver=rough,
        dt_s=0.008,
    )
    assert rough_shot["total_m"] - rough_shot["carry_m"] < fairway["total_m"] - fairway["carry_m"]


def test_nodata_is_not_replaced_with_zero():
    grid, elevation, valid = _flat(length=200.0, width=40.0)
    valid[:, 40:] = False
    with pytest.raises(ValueError, match="nodata|valid terrain"):
        simulate_ballistic_shot(
            ball_speed_m_s=70.0,
            launch_angle_deg=12.0,
            aim_azimuth_deg=0.0,
            spin_rpm=2000.0,
            elevation=elevation,
            valid=valid,
            grid=grid,
            base_elevation_m=80.0,
            launch_x_m=20.0,
            launch_z_m=20.0,
            dt_s=0.008,
        )


def test_finer_timestep_changes_carry_only_slightly():
    coarse = _shot(62.0, dt_s=0.008, spin_rpm=2000.0)
    fine = _shot(62.0, dt_s=0.002, spin_rpm=2000.0)
    assert abs(coarse["carry_m"] - fine["carry_m"]) < 3.0


def test_invalid_speed_is_rejected():
    with pytest.raises(ValueError, match="ball_speed_m_s"):
        _shot(0.0)


def test_limit_flag_does_not_change_the_path():
    shot = _shot(70.0)
    original = [point["x"] for point in shot["trajectory"]]
    club = {"max_carry_yd": 1, "max_total_yd": 1, "flight": "full"}
    flagged = mark_distance_limit(shot, club, "player")
    assert flagged["limit_exceeded"] is True
    assert [point["x"] for point in flagged["trajectory"]] == original
    assert any("full integration" in warning for warning in flagged["warnings"])


def test_driver_rolls_more_than_short_irons_on_fairway():
    driver = _shot(74.0, launch_angle_deg=11.0, spin_rpm=2400.0)
    seven_iron = _shot(54.0, launch_angle_deg=17.0, spin_rpm=6800.0)
    pitching_wedge = _shot(46.0, launch_angle_deg=24.0, spin_rpm=9200.0)
    assert driver["roll_m"] > seven_iron["roll_m"] > pitching_wedge["roll_m"]


def test_short_irons_stick_more_than_long_iron_on_green():
    def green(_x: float, _z: float) -> str:
        return "green"

    four_iron = _shot(61.0, launch_angle_deg=12.0, spin_rpm=4500.0, surface_class_resolver=green, green_stimp_ft=10.0)
    seven_iron = _shot(54.0, launch_angle_deg=17.0, spin_rpm=6800.0, surface_class_resolver=green, green_stimp_ft=10.0)
    pitching_wedge = _shot(46.0, launch_angle_deg=24.0, spin_rpm=9200.0, surface_class_resolver=green, green_stimp_ft=10.0)
    assert four_iron["roll_m"] > seven_iron["roll_m"] > pitching_wedge["roll_m"]
    assert pitching_wedge["roll_m"] < 3.0


def test_faster_green_stimp_increases_rollout():
    def green(_x: float, _z: float) -> str:
        return "green"

    slow = _shot(54.0, launch_angle_deg=17.0, spin_rpm=6800.0, surface_class_resolver=green, green_stimp_ft=8.0)
    firm = _shot(54.0, launch_angle_deg=17.0, spin_rpm=6800.0, surface_class_resolver=green, green_stimp_ft=13.0)
    assert firm["roll_m"] > slow["roll_m"]
    assert firm["green_stimp_ft"] == 13.0
    assert slow["green_stimp_ft"] == 8.0


def test_roll_metadata_and_curved_roll_samples_are_recorded():
    shot = _shot(74.0, launch_angle_deg=11.0, spin_rpm=2400.0)
    assert shot["roll_m"] == pytest.approx(shot["total_m"] - shot["carry_m"], abs=0.05)
    assert shot["roll_start_t"] is not None
    assert shot["roll_start_t"] <= shot["trajectory"][-1]["t"]
