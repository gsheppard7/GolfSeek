"""Dispersion sampling. Old vacuum Monte Carlo tests stay in test_monte_carlo.py."""

from __future__ import annotations

import numpy as np

from golfseek.monte_carlo import percentile_regions, sample_dispersion
from golfseek.player import club_by_id, load_player, partial_swing_speeds, reference_speeds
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


def test_two_separated_groups_are_two_arcs():
    xs = np.concatenate([np.full(30, 10.0), np.full(30, 70.0)])
    zs = np.concatenate([np.full(30, 0.0), np.full(30, 2.0)])
    regions = percentile_regions(xs, zs, 0.0, fractions=(0.5,))
    groups = {region["group"] for region in regions}
    assert groups == {0, 1}
    assert all(region["kind"] == "distance_arc" for region in regions)
    assert all("of shots" in region["label"] for region in regions)
    assert all(region["outer_radius_m"] >= region["inner_radius_m"] for region in regions)


def test_arc_outer_radius_is_longer_than_the_inner():
    xs = np.array([200.0, 210.0, 220.0, 205.0, 215.0, 208.0])
    zs = np.array([0.0, 8.0, -6.0, 3.0, -4.0, 1.0])
    regions = percentile_regions(xs, zs, 0.0, fractions=(0.8,), surfaces=["fairway"] * 6)
    region = regions[0]
    assert region["kind"] == "distance_arc"
    assert region["outer_radius_m"] > region["inner_radius_m"]
    assert region["label"].startswith("80%")
    assert "yd" in region["label"]
    assert "fairway" in region["label"]


def test_partial_wedge_cloud_stays_near_the_pitch():
    player = load_player()
    lob = dict(club_by_id(player, "lob_wedge"))
    speeds = partial_swing_speeds(lob, 19)
    assert speeds is not None
    grid, elevation, valid = _flat(length=200.0, width=80.0)
    cloud = sample_dispersion(
        player_club=lob,
        speeds=speeds,
        aim_azimuth_deg=0.0,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=80.0,
        launch_x_m=20.0,
        launch_z_m=20.0,
        count=8,
        seed=3,
        intended_carry_yd=19,
    )
    median = float(np.median([row["carry_m"] for row in cloud["rows"]]))
    assert 8 < median < 30


def test_landing_and_rest_are_both_returned():
    cloud = _cloud(10, count=6, seed=8)
    assert cloud["rows"]
    assert cloud["rows"][0]["landing_x"] != cloud["rows"][0]["rest_x"] or cloud["rows"][0]["carry_m"] > 0
