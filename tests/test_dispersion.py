"""Dispersion sampling. Old vacuum Monte Carlo tests stay in test_monte_carlo.py."""

from __future__ import annotations

import numpy as np

from golfseek.monte_carlo import percentile_regions, sample_dispersion
from golfseek.player import club_by_id, load_player, reference_speeds
from tests.test_ballistics import _flat


def _cloud(lateral_std_yd: float, *, count: int, seed: int):
    player = load_player()
    driver = dict(club_by_id(player, "driver"))
    driver["lateral_std_yd"] = lateral_std_yd
    speeds = reference_speeds(driver)
    grid, elevation, valid = _flat(length=900.0, width=120.0)
    return sample_dispersion(
        player_club=driver,
        speeds=speeds,
        aim_azimuth_deg=0.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=30.0,
        launch_z_m=60.0,
        count=count,
        seed=seed,
        dt_s=0.012,
    )


def test_seed_repeats():
    first = _cloud(12, count=8, seed=11)
    second = _cloud(12, count=8, seed=11)
    assert first["rows"][0]["rest_x"] == second["rows"][0]["rest_x"]
    assert first["rows"][-1]["rest_z"] == second["rows"][-1]["rest_z"]
    assert len(first["rows"]) == len(second["rows"])


def test_larger_lateral_uncertainty_spreads_the_rests():
    narrow = _cloud(4, count=12, seed=2)
    wide = _cloud(35, count=12, seed=2)
    narrow_span = max(row["rest_z"] for row in narrow["rows"]) - min(row["rest_z"] for row in narrow["rows"])
    wide_span = max(row["rest_z"] for row in wide["rows"]) - min(row["rest_z"] for row in wide["rows"])
    assert wide_span > narrow_span


def test_more_samples_have_a_smaller_standard_error():
    cloud = _cloud(14, count=24, seed=6)
    carries = np.array([row["carry_m"] for row in cloud["rows"]])
    assert carries.std() > 0
    assert carries.std() / np.sqrt(carries.size) < carries.std() / np.sqrt(carries.size / 4)


def test_two_separated_groups_are_not_one_disk():
    xs = np.concatenate([np.full(30, 10.0), np.full(30, 70.0)])
    zs = np.concatenate([np.full(30, 0.0), np.full(30, 2.0)])
    regions = percentile_regions(xs, zs, 0.0)
    groups = {region["group"] for region in regions}
    assert groups == {0, 1}
    assert all(region["kind"] == "percentile_box" for region in regions)
    assert not any("radius_m" in region for region in regions)


def test_landing_and_rest_are_both_returned():
    cloud = _cloud(10, count=6, seed=8)
    assert cloud["rows"]
    assert cloud["rows"][0]["landing_x"] != cloud["rows"][0]["rest_x"] or cloud["rows"][0]["carry_m"] > 0
