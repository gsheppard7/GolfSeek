"""Terrain intersection on synthetic sloped grids (T17); analysis grid only."""

from __future__ import annotations

import math

import numpy as np
import pytest

from golfseek.grid import grid_from_edges
from golfseek.projectile import (
    analytical_slope_along_x_landing,
    ground_height_local,
    simulate_flat_projectile,
    simulate_terrain_projectile,
)
from golfseek.sample import sample_height


def _east_slope_grid(slope_m_per_m_east: float, *, width: int = 320, height: int = 20):
    """Plane: elevation = 100 + slope * easting offset; constant along south."""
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
            easting, northing = grid.center(col, row)
            elevation[row, col] = 100.0 + slope_m_per_m_east * (easting - grid.origin_center_x)
    base = 100.0
    return grid, elevation, valid, base


def test_ground_height_matches_sample_height():
    grid, elevation, valid, base = _east_slope_grid(0.5)
    easting, northing = grid.center(10, 3)
    expected = sample_height(elevation, valid, grid, easting, northing) - base
    x, z = grid.local_xz(easting, northing)
    assert ground_height_local(elevation, valid, grid, base, x, z) == pytest.approx(expected)


def test_flat_grid_matches_flat_simulator():
    grid, elevation, valid, base = _east_slope_grid(0.0)
    speed = 38.0
    angle = math.radians(28.0)
    flat = simulate_flat_projectile(speed, angle, dt_s=0.001)
    terrain = simulate_terrain_projectile(
        speed,
        angle,
        elevation,
        valid,
        grid,
        base,
        launch_height_local_m=0.0,
        dt_s=0.001,
    )
    assert terrain.range_m == pytest.approx(flat.range_m, rel=5e-4)
    assert terrain.time_of_flight_s == pytest.approx(flat.time_of_flight_s, rel=5e-4)


@pytest.mark.parametrize("slope_dy_per_dx", [0.35, -0.25])
def test_simulation_matches_analytical_along_east_slope(slope_dy_per_dx: float):
    grid, elevation, valid, base = _east_slope_grid(slope_dy_per_dx)
    speed = 44.0
    angle = math.radians(36.0)
    analytic = analytical_slope_along_x_landing(
        speed, angle, slope_dy_per_dx=slope_dy_per_dx, launch_height_local_m=0.0
    )
    simulated = simulate_terrain_projectile(
        speed,
        angle,
        elevation,
        valid,
        grid,
        base,
        launch_height_local_m=0.0,
        dt_s=0.001,
    )
    assert simulated.range_m == pytest.approx(analytic.range_m, rel=5e-3)
    assert simulated.time_of_flight_s == pytest.approx(analytic.time_of_flight_s, rel=5e-3)
    assert simulated.position_m[0] == pytest.approx(analytic.position_m[0], rel=5e-3)
    assert simulated.position_m[1] == pytest.approx(analytic.position_m[1], abs=0.05)
    # Contact sits on the sampled surface (vertical scale 1:1 with the grid).
    g_at_land = ground_height_local(
        elevation,
        valid,
        grid,
        base,
        float(simulated.position_m[0]),
        float(simulated.position_m[2]),
    )
    assert g_at_land == pytest.approx(float(simulated.position_m[1]), abs=1e-6)


def test_uphill_shorter_than_flat():
    speed = 40.0
    angle = math.radians(30.0)
    flat = simulate_flat_projectile(speed, angle, dt_s=0.001)
    grid, elevation, valid, base = _east_slope_grid(0.4)
    uphill = simulate_terrain_projectile(
        speed, angle, elevation, valid, grid, base, launch_height_local_m=0.0, dt_s=0.001
    )
    assert uphill.range_m < flat.range_m


def test_downhill_longer_than_flat():
    speed = 40.0
    angle = math.radians(30.0)
    flat = simulate_flat_projectile(speed, angle, dt_s=0.001)
    grid, elevation, valid, base = _east_slope_grid(-0.3)
    downhill = simulate_terrain_projectile(
        speed, angle, elevation, valid, grid, base, launch_height_local_m=0.0, dt_s=0.001
    )
    assert downhill.range_m > flat.range_m


def test_sampled_plane_matches_grid_fixture_formula():
    """Same bilinear plane as tests/test_grid_and_sample._plane (sample_height path)."""
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=200, top=20, spacing=1)
    rows = np.arange(grid.height)[:, None]
    cols = np.arange(grid.width)[None, :]
    elevation = (100.0 + 2.0 * cols + 3.0 * rows).astype(np.float64)
    valid = np.ones(elevation.shape, dtype=bool)
    base = 100.0
    speed = 35.0
    angle = math.radians(25.0)
    launch_y = ground_height_local(elevation, valid, grid, base, 0.0, 0.0)
    assert launch_y == pytest.approx(0.0)
    simulated = simulate_terrain_projectile(
        speed,
        angle,
        elevation,
        valid,
        grid,
        base,
        launch_height_local_m=0.0,
        dt_s=0.001,
    )
    g_at_land = ground_height_local(
        elevation,
        valid,
        grid,
        base,
        float(simulated.position_m[0]),
        float(simulated.position_m[2]),
    )
    assert g_at_land == pytest.approx(float(simulated.position_m[1]), abs=1e-5)
    # Uphill along +X at fixed Z should land sooner than the same shot on flat ground.
    flat = simulate_flat_projectile(speed, angle, dt_s=0.001)
    assert simulated.range_m < flat.range_m