"""Default player caps. The calm reference is not pinned to the maximum."""

from __future__ import annotations

from golfseek.ballistics import YARD_M, simulate_ballistic_shot
from golfseek.player import apply_distance_tendency, club_by_id, load_player, partial_swing_speeds, reference_speeds, resolve_ball_speed
from tests.test_ballistics import _flat


def test_default_driver_maxima_are_the_stated_limits():
    player = load_player()
    driver = club_by_id(player, "driver")
    assert driver is not None
    assert driver["typical_carry_yd"] == 280
    assert driver["max_carry_yd"] == 300
    assert driver["max_total_yd"] > driver["max_carry_yd"]
    assert driver["max_source"] == "stated"
    assert driver["typical_carry_yd"] < driver["max_carry_yd"]
    names = [club["id"] for club in player["clubs"]]
    assert "putter" in names
    assert "pitching_wedge" in names
    assert all(
        club.get("source") in {"provisional", "entered_in_viewer"} or club.get("max_source") == "stated"
        for club in player["clubs"]
    )


def test_partial_lob_speed_is_below_the_full_swing():
    player = load_player()
    lob = club_by_id(player, "lob_wedge")
    assert lob is not None
    full = reference_speeds(lob)
    partial = partial_swing_speeds(lob, 19)
    assert full is not None and partial is not None
    assert partial["carry_target_yd"] == 19
    assert partial["typical_ball_speed_m_s"] < full["typical_ball_speed_m_s"]
    assert partial["max_ball_speed_m_s"] <= full["max_ball_speed_m_s"]
    biased = apply_distance_tendency(lob, partial, 10, 19, full["max_ball_speed_m_s"])
    assert biased["typical_ball_speed_m_s"] > partial["typical_ball_speed_m_s"]
    assert biased["max_ball_speed_m_s"] <= full["max_ball_speed_m_s"] + 1e-6


def test_calm_driver_is_under_the_cap_and_not_the_maximum():
    player = load_player()
    driver = club_by_id(player, "driver")
    assert driver is not None
    speeds = reference_speeds(driver)
    assert speeds is not None
    assert speeds["typical_ball_speed_m_s"] < speeds["max_ball_speed_m_s"]
    grid, elevation, valid = _flat(length=900.0, width=40.0)
    shot = simulate_ballistic_shot(
        ball_speed_m_s=speeds["typical_ball_speed_m_s"],
        launch_angle_deg=float(driver["launch_angle_deg"]),
        aim_azimuth_deg=0.0,
        spin_rpm=float(driver["spin_rpm"]),
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=20.0,
        launch_z_m=20.0,
        dt_s=0.01,
    )
    carry_yd = shot["carry_m"] / YARD_M
    total_yd = shot["total_m"] / YARD_M
    assert carry_yd < driver["max_carry_yd"]
    assert total_yd < driver["max_total_yd"]
    assert carry_yd < driver["max_carry_yd"] - 10


def test_player_mode_clamps_an_excessive_requested_speed():
    player = load_player()
    driver = club_by_id(player, "driver")
    assert driver is not None
    speed, warnings = resolve_ball_speed(driver, mode="player", requested_m_s=120.0, advanced_launch=True)
    speeds = reference_speeds(driver)
    assert speeds is not None
    assert speed is not None
    assert speed <= speeds["max_ball_speed_m_s"] + 1e-6
    assert any("limited" in warning for warning in warnings)


def test_putter_is_not_a_flight():
    player = load_player()
    putter = club_by_id(player, "putter")
    assert putter is not None
    speed, warnings = resolve_ball_speed(putter, mode="player", requested_m_s=None, advanced_launch=False)
    assert speed is None
    assert any("Putter" in warning for warning in warnings)
