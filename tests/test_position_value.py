"""Test-only synthetic geometry in projected meters."""

from types import SimpleNamespace

import numpy as np
import pytest
from shapely import box

from golfseek.hole_strategy import POSITION_OFFSETS, HoleStrategy
from golfseek.player import load_player
from golfseek.position_value import score_positions
from golfseek.surface_lookup import SurfacePolygonLookup


def hole(*features):
    green = box(-9, -9, 9, 9)
    fairway = box(-200, -200, 200, 200)
    for geom, label in features:
        if label == "rough":
            fairway = fairway.difference(geom)
    shapes, labels = zip(*features, (green, "green"), (fairway, "fairway"))
    runtime = SimpleNamespace(
        greens={1: green}, lookup=SurfacePolygonLookup(shapes, labels)
    )
    player = load_player()
    club = next(c for c in player["clubs"] if c["id"] == "iron8")
    club.update(
        typical_carry_yd=150,
        typical_total_yd=154,
        carry_std_yd=10,
        lateral_std_yd=5,
        mishit_probability=0,
    )
    player["clubs"] = [club]
    return HoleStrategy(
        runtime, player, 1, (0, 0), {"wind_speed_m_s": 0, "wind_from_deg": 0}, {}
    )


def test_water_angle_room_and_batch():
    strategy = hole((box(-60, -45, -9, 45), "water"))
    points = [(-149, 0), (149, 0), (151, 0), (0, -140)]
    rows = score_positions(strategy, points)
    wet, clear, farther, side = rows
    assert wet["factors"]["shares"]["water"] > clear["factors"]["shares"]["water"]
    assert wet["expected_strokes"] > max(
        clear["expected_strokes"], farther["expected_strokes"]
    )
    assert side["factors"]["room_m"] == {
        "left": 9,
        "right": 50,
        "short": 50,
        "long": 50,
    }
    assert rows == score_positions(strategy, points)
    rests = [(p, "fairway") for p in points]
    previews = strategy.continuation(rests)
    costs = strategy.continuation(rests, offsets=POSITION_OFFSETS)
    for point, row, preview, cost in zip(points, rows, previews, costs):
        (single,) = score_positions(strategy, [point])
        assert row == single
        assert row["expected_strokes"] == pytest.approx(cost, rel=0, abs=1e-12)
        assert row["expected_strokes"] <= preview + 1e-12


@pytest.mark.parametrize("lie", ["rough", "bunker"])
def test_starting_lie(lie):
    strategy = hole((box(-145, -5, -135, 5), lie))
    bad, good = score_positions(strategy, [(-140, 0), (140, 0)])
    assert bad["surface"] == lie
    assert bad["expected_strokes"] > good["expected_strokes"]


def test_canopy_over_fairway_and_screen_compatibility():
    strategy = hole((box(-80, -5, -75, 5), "tree_canopy"))
    point = (-140, 0)
    row, clear = score_positions(strategy, [point, (140, 0)])
    assert row["factors"]["possible_canopy_obstruction"]
    assert row["factors"]["canopy_height_m"] is None
    assert not clear["factors"]["possible_canopy_obstruction"]
    (charged,) = score_positions(strategy, [point], canopy_cost_strokes=0.25)
    assert charged["expected_strokes"] == row["expected_strokes"] + 0.25
    lines = strategy.lines(point, "fairway", preview=True, offsets=POSITION_OFFSETS)
    args = np.tile(point, (len(lines), 1)), lines, ["fairway"] * len(lines), 16
    before = strategy.screen(*args)
    costs, shares = strategy.screen(*args, explain=True)
    np.testing.assert_array_equal(costs, before)
    best = np.argmin(costs)
    assert row["expected_strokes"] == costs[best]
    assert row["club_id"] == "iron8"
    assert row["aim_azimuth_deg"] == lines[best].azimuth
    assert row["factors"]["shares"] == {k: v[best] for k, v in shares.items()}


def test_invalid_lies_and_putts():
    strategy = hole((box(-80, -5, -75, 5), "water"))
    water, unknown, green, pin = score_positions(
        strategy, [(-77, 0), (300, 0), (0, 4), (0, 0)]
    )
    for row in (water, unknown):
        assert not row["playable"]
        assert row["expected_strokes"] is row["club_id"] is None
    assert green["club_id"] == "putter" and green["expected_strokes"] == 1
    assert pin["expected_strokes"] == 0
