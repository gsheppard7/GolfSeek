"""Monte Carlo resting cloud on synthetic holes (T19); noise is declared, not calibrated."""

from __future__ import annotations

import math

import numpy as np
import pytest

from golfseek.grid import grid_from_edges
from golfseek.monte_carlo import (
    LaunchNoiseSpec,
    assign_resting_modes,
    merged_single_disk_would_obscure_bimodality,
    simulate_monte_carlo_resting_cloud,
)
from golfseek.projectile import simulate_shot_to_rest


def _synthetic_bimodal_hole(*, width: int = 420, height: int = 60):
    """Flat fairway with a narrow high-friction bunker strip in the landing zone.

    Speed noise splits carry: short landings stop in the bunker (near mode), longer
    carries land past the strip and roll farther (far mode).
    """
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
    surface = np.full((grid.height, grid.width), "fairway", dtype=object)
    # Bunker strip ~15 m wide centered near expected carry for nominal launch.
    bunker_x0, bunker_x1 = 118.0, 133.0
    for row in range(grid.height):
        for col in range(grid.width):
            easting, _ = grid.center(col, row)
            x_local = easting - grid.origin_center_x
            if bunker_x0 <= x_local <= bunker_x1:
                surface[row, col] = "bunker"
    return grid, elevation, valid, 200.0, surface


def test_deterministic_seed_repeats_resting_points():
    grid, elevation, valid, base, surface = _synthetic_bimodal_hole()
    noise = LaunchNoiseSpec(speed_std_m_s=2.2, launch_angle_std_rad=math.radians(1.5))
    kwargs = dict(
        speed_m_s=32.0,
        launch_angle_rad=math.radians(27.0),
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=base,
        noise=noise,
        trajectory_count=250,
        seed=424242,
        surface_class_grid=surface,
    )
    a = simulate_monte_carlo_resting_cloud(**kwargs)
    b = simulate_monte_carlo_resting_cloud(**kwargs)
    assert a.trajectory_count_completed >= 200
    assert np.array_equal(a.resting_x_m, b.resting_x_m)
    assert np.array_equal(a.resting_z_m, b.resting_z_m)
    assert len(a.modes) == len(b.modes)


def test_bimodal_fixture_keeps_two_modes_not_one_disk():
    grid, elevation, valid, base, surface = _synthetic_bimodal_hole()
    noise = LaunchNoiseSpec(speed_std_m_s=2.8, launch_angle_std_rad=math.radians(2.0))
    cloud = simulate_monte_carlo_resting_cloud(
        32.0,
        math.radians(27.0),
        elevation,
        valid,
        grid,
        base,
        noise=noise,
        trajectory_count=400,
        seed=19,
        surface_class_grid=surface,
    )
    assert cloud.trajectory_count_completed >= 300
    assert len(cloud.modes) == 2, "expected two resting modes on the synthetic hole"
    separation = math.hypot(
        cloud.modes[0].center_x_m - cloud.modes[1].center_x_m,
        cloud.modes[0].center_z_m - cloud.modes[1].center_z_m,
    )
    assert separation >= 15.0
    assert merged_single_disk_would_obscure_bimodality(
        cloud.resting_x_m, cloud.resting_z_m, cloud.modes
    )
    # Per-mode 90% disks should each hold most of their cluster.
    xy = np.column_stack([cloud.resting_x_m, cloud.resting_z_m])
    _, _, labels = _labels_for_test(xy)
    for mode in cloud.modes:
        mask = labels == mode.mode_index
        cluster = xy[mask]
        cx, cz = mode.center_x_m, mode.center_z_m
        r90 = mode.disk_containing_90.radius_m
        inside = np.linalg.norm(cluster - np.array([cx, cz]), axis=1) <= r90 + 1e-6
        assert np.mean(inside) >= 0.88


def _labels_for_test(xy: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    from golfseek.monte_carlo import _kmeans_two

    return _kmeans_two(xy)


def test_nominal_shot_completes_on_synthetic_hole():
    """Sanity: deterministic shot stays on the synthetic grid."""
    grid, elevation, valid, base, surface = _synthetic_bimodal_hole()
    rest = simulate_shot_to_rest(
        32.0,
        math.radians(27.0),
        elevation,
        valid,
        grid,
        base,
        surface_class_grid=surface,
    )
    assert 0.0 < rest.position_m[0] < grid.width * grid.spacing_x
    assert rest.flight.position_m[0] > 50.0


def test_assign_modes_unimodal_when_points_are_single_cluster():
    rng = np.random.default_rng(1)
    x = rng.normal(50.0, 3.0, 120)
    z = rng.normal(0.0, 1.0, 120)
    modes, count = assign_resting_modes(x, z)
    assert count == 1
    assert len(modes) == 1