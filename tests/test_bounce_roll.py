"""Bounce and roll on synthetic surfaces (T18); coefficients are assumptions only."""

from __future__ import annotations

import math

import numpy as np
import pytest

from golfseek.grid import grid_from_edges
from golfseek.projectile import (
    ASSUMED_SURFACE_COEFFS,
    apply_impact_bounce,
    ground_height_local,
    simulate_roll_to_stop,
    simulate_shot_to_rest,
    surface_coeffs_at,
)


def _flat_grid(*, width: int = 400, height: int = 40):
    spacing = 1.0
    grid = grid_from_edges(
        crs="EPSG:26917",
        left=0.0,
        bottom=0.0,
        right=float(width * spacing),
        top=float(height * spacing),
        spacing=spacing,
    )
    elevation = np.full((grid.height, grid.width), 200.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    base = 200.0
    return grid, elevation, valid, base


def _east_slope_grid(slope_m_per_m_east: float, *, width: int = 400, height: int = 40):
    spacing = 1.0
    grid = grid_from_edges(
        crs="EPSG:26917",
        left=0.0,
        bottom=0.0,
        right=float(width * spacing),
        top=float(height * spacing),
        spacing=spacing,
    )
    elevation = np.empty((grid.height, grid.width), dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    for row in range(grid.height):
        for col in range(grid.width):
            easting, _ = grid.center(col, row)
            elevation[row, col] = 200.0 + slope_m_per_m_east * (easting - grid.origin_center_x)
    return grid, elevation, valid, 200.0


def test_flat_bounce_splits_normal_and_tangential():
    """One impact on a horizontal plane; not a claim about a particular golf ball."""
    normal = np.array([0.0, 1.0, 0.0])
    velocity_in = np.array([12.0, -8.0, 0.0])
    coeffs = ASSUMED_SURFACE_COEFFS["fairway"]
    velocity_out = apply_impact_bounce(velocity_in, normal, coeffs)
    v_n_in = float(np.dot(velocity_in, normal))
    v_n_out = float(np.dot(velocity_out, normal))
    assert v_n_out == pytest.approx(-coeffs.restitution * v_n_in)
    t_in = velocity_in - v_n_in * normal
    t_out = velocity_out - v_n_out * normal
    t_in_mag = float(np.linalg.norm(t_in))
    t_out_mag = float(np.linalg.norm(t_out))
    assert t_out_mag == pytest.approx(
        max(0.0, t_in_mag - coeffs.impact_friction * abs(v_n_in)), rel=1e-9
    )
    # Tangential direction unchanged on flat ground.
    if t_in_mag > 1e-9:
        assert float(np.dot(t_out / t_out_mag, t_in / t_in_mag)) == pytest.approx(1.0)


def test_unknown_surface_coeffs_differ_from_fairway():
    assert ASSUMED_SURFACE_COEFFS["unknown"].restitution != ASSUMED_SURFACE_COEFFS[
        "fairway"
    ].restitution
    grid, elevation, valid, base = _flat_grid()
    class_grid = np.full((grid.height, grid.width), "fairway", dtype=object)
    fairway = surface_coeffs_at(50.0, 0.0, surface_class_grid=class_grid, grid=grid)
    class_grid[:] = "unknown"
    unknown = surface_coeffs_at(50.0, 0.0, surface_class_grid=class_grid, grid=grid)
    assert unknown.restitution != fairway.restitution
    unlabeled = surface_coeffs_at(50.0, 0.0, surface_class_grid=class_grid, grid=grid)
    assert unlabeled is ASSUMED_SURFACE_COEFFS["unknown"]


def test_roll_stops_on_uphill_slope():
    """Roll uphill on a synthetic east slope until kinetic friction and gravity drain speed."""
    grid, elevation, valid, base = _east_slope_grid(0.12)
    start = np.array([80.0, 0.0, 0.0], dtype=np.float64)
    start[1] = ground_height_local(elevation, valid, grid, base, float(start[0]), float(start[2]))
    velocity = np.array([6.0, 0.0, 0.0], dtype=np.float64)
    coeffs = ASSUMED_SURFACE_COEFFS["fairway"]
    p_rest, v_rest, roll_t = simulate_roll_to_stop(
        start,
        velocity,
        elevation,
        valid,
        grid,
        base,
        coeffs,
        dt_s=0.005,
        stop_speed_m_s=0.08,
    )
    assert roll_t > 0.0
    assert float(np.linalg.norm(v_rest)) < 0.09
    assert p_rest[0] > start[0]
    gh = ground_height_local(
        elevation, valid, grid, base, float(p_rest[0]), float(p_rest[2])
    )
    assert gh == pytest.approx(float(p_rest[1]), abs=1e-5)


def test_shot_to_rest_on_flat_extends_past_flight_contact():
    grid, elevation, valid, base = _flat_grid(width=800)
    speed = 28.0
    angle = math.radians(28.0)
    rest = simulate_shot_to_rest(
        speed,
        angle,
        elevation,
        valid,
        grid,
        base,
        launch_height_local_m=0.0,
        flight_dt_s=0.001,
        roll_dt_s=0.005,
    )
    assert rest.position_m[0] >= rest.flight.position_m[0]
    assert float(np.linalg.norm(rest.velocity_m_s)) < 0.09
    gh = ground_height_local(
        elevation,
        valid,
        grid,
        base,
        float(rest.position_m[0]),
        float(rest.position_m[2]),
    )
    assert gh == pytest.approx(float(rest.position_m[1]), abs=1e-5)