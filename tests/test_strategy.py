"""Heuristic recommendations. Samples are injected so the test does not invent a physics result."""

from __future__ import annotations

import random

from golfseek.player import club_by_id, load_player
from golfseek.shot_api import apply_club_ranges
from golfseek.strategy import FORMULA, WEDGE_IDS, assumed_putts, build_candidates, choose_rest, club_can_reach, outcome_cost, recommend


def _wedge_only_player():
    player = load_player()
    wedge = next(club for club in player["clubs"] if club["id"] == "sand_wedge")
    wedge = dict(wedge)
    wedge["max_total_yd"] = 100
    wedge["max_carry_yd"] = 98
    wedge["typical_carry_yd"] = 80
    return {"id": "wedge-only", "clubs": [wedge, next(club for club in player["clubs"] if club["id"] == "putter")]}


def test_unreachable_green_is_not_a_candidate_for_a_short_club():
    player = _wedge_only_player()
    candidates = build_candidates(
        player,
        start_easting=0,
        start_northing=0,
        aim_azimuth_deg=0,
        targets=[{"label": "green", "easting": 280, "northing": 0}, {"label": "layup", "easting": 70, "northing": 0}],
    )
    assert candidates
    assert all(item["target_label"] != "green" for item in candidates)
    assert any(item["target_label"] == "layup" for item in candidates)
    assert not club_can_reach(player["clubs"][0], 280)


def test_conservative_preference_rejects_a_water_heavy_aim():
    candidates = [
        {"club_id": "driver", "club_name": "Driver", "aim_azimuth_deg": 0, "target_label": "over water", "reachable": True},
        {"club_id": "iron7", "club_name": "7-iron", "aim_azimuth_deg": 10, "target_label": "layup", "reachable": True},
    ]

    def sample(candidate):
        if candidate["target_label"] == "over water":
            return [{"surface": "water", "distance_remaining_m": 40}] * 8
        return [{"surface": "fairway", "distance_remaining_m": 90}] * 8

    result = recommend(candidates, sample, preference="conservative")
    assert result["formula"] == FORMULA
    assert result["recommendation"]["target_label"] == "layup"
    assert "heuristic" in result["formula"]


def test_water_costs_more_than_a_fairway_at_the_same_distance():
    assert outcome_cost("water", 80, preference="balanced") > outcome_cost("fairway", 80, preference="balanced")


def test_green_then_fairway_then_rough():
    assert outcome_cost("green", 15, preference="balanced") < outcome_cost("fairway", 15, preference="balanced")
    assert outcome_cost("fairway", 80, preference="balanced") < outcome_cost("rough", 80, preference="balanced")
    assert outcome_cost("fairway", 40, preference="balanced") < outcome_cost("fairway", 160, preference="balanced")
    assert outcome_cost("fairway", 160, preference="balanced") < outcome_cost("rough", 40, preference="balanced")
    assert outcome_cost("water", 20, preference="balanced") > outcome_cost("fairway", 250, preference="balanced")


def test_recommendation_changes_when_the_ball_moves():
    player = load_player()

    def samples_for(distance_m: float):
        def sample(candidate):
            typical_m = next(club["typical_carry_yd"] for club in player["clubs"] if club["id"] == candidate["club_id"]) * 0.9144
            miss = abs(typical_m - distance_m)
            surface = "green" if miss < 25 else "rough"
            return [{"surface": surface, "distance_remaining_m": miss}] * 6

        return sample

    near = build_candidates(
        player,
        start_easting=0,
        start_northing=0,
        aim_azimuth_deg=0,
        targets=[{"label": "green", "easting": 100, "northing": 0}],
    )
    far = build_candidates(
        player,
        start_easting=0,
        start_northing=0,
        aim_azimuth_deg=0,
        targets=[{"label": "green", "easting": 230, "northing": 0}],
    )
    near_pick = recommend(near, samples_for(100), preference="balanced")["recommendation"]["club_id"]
    far_pick = recommend(far, samples_for(230), preference="balanced")["recommendation"]["club_id"]
    assert near_pick != far_pick


def test_pitches_through_the_58_use_only_the_58():
    player = load_player()

    def clubs_for(yards: float) -> set[str]:
        distance_m = yards * 0.9144
        candidates = build_candidates(
            player,
            start_easting=0,
            start_northing=0,
            aim_azimuth_deg=0,
            targets=[{"label": "pin", "easting": distance_m, "northing": 0}],
        )
        return {item["club_id"] for item in candidates}

    assert clubs_for(5) == {"lob_wedge"}
    assert clubs_for(40) == {"lob_wedge"}
    assert clubs_for(105) == {"lob_wedge"}
    longer = clubs_for(115)
    assert "lob_wedge" not in longer
    assert "sand_wedge" in longer


def test_nineteen_yards_is_a_partial_wedge():
    distance_m = 19 * 0.9144
    candidates = build_candidates(
        load_player(),
        start_easting=0,
        start_northing=0,
        aim_azimuth_deg=0,
        targets=[{"label": "pin", "easting": distance_m, "northing": 0}],
    )
    assert candidates
    assert {item["club_id"] for item in candidates} <= WEDGE_IDS
    assert all(abs(item["carry_target_yd"] - 19) < 1 for item in candidates)
    assert all(not str(item["target_label"]).startswith("aim") for item in candidates)


def test_five_iron_yards_do_not_change_the_lob_wedge():
    lob = club_by_id(load_player(), "lob_wedge")
    assert lob is not None
    untouched = apply_club_ranges(
        lob,
        {
            "club_ranges": {
                "club_id": "iron5",
                "typical_carry_yd": 180,
                "typical_total_yd": 185,
                "max_carry_yd": 190,
                "max_total_yd": 195,
            }
        },
    )
    assert untouched["typical_carry_yd"] == lob["typical_carry_yd"]
    changed = apply_club_ranges(
        lob,
        {
            "club_ranges": {
                "lob_wedge": {"typical_carry_yd": 65, "typical_total_yd": 66, "max_carry_yd": 75, "max_total_yd": 76},
                "iron5": {"typical_carry_yd": 180, "typical_total_yd": 185, "max_carry_yd": 190, "max_total_yd": 195},
            }
        },
    )
    assert changed["typical_carry_yd"] == 65


def test_assumed_putts_and_which_rest_is_played():
    assert assumed_putts(4) == 1
    assert assumed_putts(6) == 1
    assert assumed_putts(15) == 2
    rests = [{"i": 0}, {"i": 1}, {"i": 2}]
    rng = random.Random(1)
    assert all(choose_rest(rests, execution_rate=1, rng=rng, highlight_index=1)["i"] == 1 for _ in range(8))
    rng = random.Random(2)
    picked = [choose_rest(rests, execution_rate=0, rng=rng, highlight_index=0)["i"] for _ in range(30)]
    assert any(item != 0 for item in picked)
