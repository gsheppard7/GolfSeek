"""Lie scales are assumptions applied before integration."""

from __future__ import annotations

import pytest

from golfseek.lie import apply_lie, lie_spec


def test_rough_is_slower_and_wider_than_fairway():
    club = {"launch_angle_deg": 20.0, "lateral_std_yd": 8.0}
    speeds = {"typical_ball_speed_m_s": 50.0, "max_ball_speed_m_s": 60.0}
    fairway, fairway_speeds, _ = apply_lie(club, speeds, "fairway")
    rough, rough_speeds, warnings = apply_lie(club, speeds, "rough")
    assert fairway_speeds["typical_ball_speed_m_s"] == 50.0
    assert rough_speeds["typical_ball_speed_m_s"] == pytest.approx(45.0)
    assert rough["lateral_std_yd"] > fairway["lateral_std_yd"]
    assert warnings


def test_bunker_adds_launch_angle():
    club = {"launch_angle_deg": 24.0, "lateral_std_yd": 8.0}
    bunker, _, _ = apply_lie(club, None, "bunker")
    assert bunker["launch_angle_deg"] == pytest.approx(26.0)
    assert lie_spec("bunker")["speed_scale"] == pytest.approx(0.78)


def test_water_is_not_a_playable_lie():
    with pytest.raises(ValueError, match="water"):
        lie_spec("water")
