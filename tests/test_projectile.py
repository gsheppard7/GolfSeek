"""Vacuum flat-ground projectile (T16); no aerodynamics."""

from __future__ import annotations

import math

import pytest

from golfseek.projectile import (
    GRAVITY_M_S2,
    analytical_flat_landing,
    launch_velocity_east_up,
    simulate_flat_projectile,
)


def test_analytical_45_degree_classic_range():
    speed = 50.0
    angle = math.radians(45.0)
    expected_range = speed * speed * math.sin(2.0 * angle) / GRAVITY_M_S2
    expected_time = 2.0 * speed * math.sin(angle) / GRAVITY_M_S2
    landing = analytical_flat_landing(speed, angle)
    assert landing.range_m == pytest.approx(expected_range, rel=1e-9)
    assert landing.time_of_flight_s == pytest.approx(expected_time, rel=1e-9)
    assert landing.position_m[1] == pytest.approx(0.0)


def test_simulation_matches_analytical():
    speed = 42.0
    angle = math.radians(32.0)
    analytic = analytical_flat_landing(speed, angle)
    simulated = simulate_flat_projectile(speed, angle, dt_s=0.001)
    assert simulated.range_m == pytest.approx(analytic.range_m, rel=5e-4)
    assert simulated.time_of_flight_s == pytest.approx(analytic.time_of_flight_s, rel=5e-4)


def test_simulation_with_launch_height():
    speed = 30.0
    angle = math.radians(20.0)
    launch_h = 2.0
    analytic = analytical_flat_landing(speed, angle, launch_height_m=launch_h)
    simulated = simulate_flat_projectile(
        speed, angle, launch_height_m=launch_h, dt_s=0.001
    )
    assert simulated.range_m == pytest.approx(analytic.range_m, rel=5e-4)
    assert simulated.time_of_flight_s == pytest.approx(analytic.time_of_flight_s, rel=5e-4)


def test_zero_launch_angle_refused():
    with pytest.raises(ValueError, match="above horizontal"):
        analytical_flat_landing(40.0, 0.0)
    with pytest.raises(ValueError, match="above horizontal"):
        simulate_flat_projectile(40.0, 0.0)
    with pytest.raises(ValueError, match="above horizontal"):
        launch_velocity_east_up(40.0, 0.0)


def test_negative_launch_angle_refused():
    with pytest.raises(ValueError, match="above horizontal"):
        simulate_flat_projectile(40.0, math.radians(-5.0))