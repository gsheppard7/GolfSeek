"""Test-only water geometry and integration checks on the published hand map."""

import json
import math
from pathlib import Path

import numpy as np
import pytest
from shapely import box

from golfseek.hole_strategy import HoleStrategy, stroke_cost
from golfseek.planner import simulate_hole
from golfseek.play_server import CourseRuntime
from golfseek.player import load_player
from golfseek.shot_api import _sample_cloud, ballistic_cloud
from golfseek.surface_lookup import SurfacePolygonLookup
from tests.test_localize import _test_runtime

CALM = dict(wind_speed_m_s=0, wind_from_deg=0)


def test_cost_includes_water_replays_drops_and_failed_integrations():
    assert stroke_cost([2, 2], 0, 0) == 3
    # One wet in three attempts adds half a replay and half a penalty.
    assert stroke_cost([2, 2], 1, 0) == 4
    assert stroke_cost([2, 2], 0, 0, unknown=1) == 3.5
    assert stroke_cost([2], 0, 1) > 3
    assert math.isinf(stroke_cost([], 32, 0))
    assert math.isinf(stroke_cost([], 0, 32))


def test_play_away_from_water_on_an_approach():
    rt = _test_runtime()
    # Test-only lake borders the right side of the target green.
    rt.greens = {1: box(320, 399, 350, 424)}
    rt.lookup = SurfacePolygonLookup(
        [rt.greens[1], box(305, 300, 380, 399), box(0, 0, 900, 700)],
        ["green", "water", "fairway"],
    )
    rt.resolve = lambda x, z: rt.lookup.surface_class_at(
        rt.grid.origin_center_x + x, rt.grid.origin_center_y - z
    )
    player = load_player()
    player["clubs"] = [c for c in player["clubs"] if c["id"] == "iron8"]
    strategy = HoleStrategy(rt, player, 1, (335, 400), CALM, {})
    choice = strategy.choose((200, 400), "fairway")
    direct = next(a for a in choice["alternatives"] if a["offset_deg"] == 0)
    assert choice["offset_deg"] < 0
    assert choice["water"] < direct["water"]
    assert choice["expected_strokes"] < direct["expected_strokes"]
    assert choice["aim"]["z"] < rt.grid.origin_center_y - 400


def test_bias_and_club_settings_follow_the_request_without_saving():
    rt = _test_runtime()
    player = load_player()
    rt.greens = {1: box(300, 300, 330, 330)}
    overrides = dict(
        typical_carry_yd=145, carry_std_yd=0, lateral_std_yd=0, mishit_probability=0
    )
    settings = dict(
        club_ranges=dict(iron8=overrides),
        miss=dict(lateral_bias_yd=8, distance_bias_yd=-4),
    )
    strategy = HoleStrategy(rt, player, 1, (315, 315), CALM, settings)
    club = next(c for c in strategy.clubs if c["id"] == "iron8")
    assert all(club[k] == v for k, v in overrides.items())
    assert player == load_player()
    start = dict(
        easting=200,
        northing=315,
        aim_azimuth_deg=0,
        club_id="iron8",
        profile_spread=True,
        seed=5,
        count=12,
        **settings,
    )

    def sample(**edits):
        return _sample_cloud(rt, {**start, **edits}, scoring=True, player=player)[0][
            "rows"
        ]

    narrow = sample()
    wide = sample(club_ranges=dict(iron8={**overrides, "carry_std_yd": 12}))
    assert np.std([r["carry_m"] for r in wide]) > np.std([r["carry_m"] for r in narrow])
    assert narrow[0]["launch"]["aim_azimuth_deg"] > 0
    assert sample(miss=dict(lateral_bias_yd=0))[0]["launch"]["aim_azimuth_deg"] == 0
    for bad in [
        dict(miss=dict(execution_rate=1.2)),
        dict(club_ranges=dict(iron8=dict(mishit_probability=2))),
    ]:
        with pytest.raises(ValueError):
            HoleStrategy(rt, player, 1, (315, 315), CALM, bad)


def test_sand_ridge_decisions_are_replayable_from_each_new_lie(shot_root):
    rt = CourseRuntime(Path(__file__).resolve().parents[1], "sand-ridge")
    rt.root = shot_root
    params = dict(
        hole=10,
        seed=7,
        miss=dict(execution_rate=1, lateral_bias_yd=3),
        wind_speed_m_s=2,
        wind_from_deg=90,
    )
    result = simulate_hole(rt, params)
    json.dumps(result, allow_nan=False)
    trial = result["trial"]
    assert len(trial["shots"]) >= 2
    assert trial["score"] == len(trial["shots"]) + trial["penalties"] + trial["putts"]
    origin = rt.tee_points()[10]
    for step in trial["shots"]:
        decision = step["decision"]
        request = decision["request"]
        assert request["seed"] != step["request"]["seed"]
        assert step["request"]["count"] == 9
        assert request["miss"]["lateral_bias_yd"] == 3
        assert request["wind_speed_m_s"] == 2
        assert request["club_id"] == step["shot"]["club_id"]
        assert decision["screened"] > len(decision["alternatives"]) > 1
        assert all(
            decision["expected_strokes"] <= a["expected_strokes"]
            for a in decision["alternatives"]
        )
        assert any(a["club"] != step["club"] for a in decision["alternatives"])
        for axis in ("easting", "northing"):
            assert request[axis] == origin[axis] == step["shot"]["start"][axis]
        cloud = ballistic_cloud(rt, request)
        assert cloud["trajectory_count_completed"] == decision["completed"]
        for axis in ("x", "z"):
            assert decision["target"][axis] == pytest.approx(
                np.median(cloud[f"resting_local_{axis}_m"]), abs=0.001
            )
        shot = step["shot"]
        assert shot["trajectory"]
        if not shot["water"]:
            origin = shot.get("drop") or shot["rest"]
    with pytest.raises(ValueError, match="wind"):
        simulate_hole(rt, dict(hole=10, wind_speed_m_s=100))
