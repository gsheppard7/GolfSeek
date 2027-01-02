"""Handler contracts on a test-only synthetic mapped hole."""

import json

from golfseek import hole_planner, shot_api
from golfseek.candidate_evaluation import VERSION
from tests.test_candidate_evaluation import model


def test_strategy_and_prior(monkeypatch):
    strategy = model()
    rt = strategy.runtime
    monkeypatch.setattr(shot_api, "_player", lambda *_: strategy.player)
    monkeypatch.setattr(
        shot_api, "_targets", lambda *_: [dict(easting=350, northing=400)]
    )
    body = dict(hole=1, count=8, seed=19, easting=200, northing=400)
    prior = shot_api.prior_strategy_response(rt, body)
    result = shot_api.strategy_response(rt, body)
    assert "caddie" not in prior["recommendation"]
    assert prior["recommendation"].keys() <= result["recommendation"].keys()
    card = result["recommendation"]["caddie"]
    assert card["version"] == VERSION and card["draws"] == 8
    assert card["position_model"] == "position_value"
    assert result == shot_api.strategy_response(rt, body)
    nullable = dict(body, preference=None)
    assert result["preference"] == "balanced"
    assert result["recommendation"]["expected_cost"] == card["costs"]["balanced"]
    assert shot_api.strategy_response(rt, nullable) == result
    assert nullable["preference"] is None
    json.dumps(result, allow_nan=False)


def test_plan_shares_briefing_card(monkeypatch):
    strategy = model()
    rt = strategy.runtime
    monkeypatch.setattr(hole_planner, "_player", lambda *_: strategy.player)
    monkeypatch.setattr(hole_planner, "_pin_xy", lambda *_: strategy.pin)
    monkeypatch.setattr(hole_planner, "_par_map", lambda *_: {1: 3})
    monkeypatch.setattr(hole_planner, "load_saved_strategies", lambda *_: {"holes": {}})
    monkeypatch.setattr(hole_planner, "plan_target_zones", lambda *a, **kw: kw["cards"])
    spec = {"shot_clubs": ["iron8"], "aim_mode": "pin"}
    result = hole_planner.plan_hole(rt, dict(hole=1, count=4, plan_a=spec, plan_b=spec))
    card = result["plans"][0]["caddie"]
    assert card["draws"] == 32 and card["club_id"] == "iron8"
    assert card == result["recommended"]["caddie"] == result["target_zones"]["plan_a"]
    json.dumps(result, allow_nan=False)


def test_zone_reach_uses_same_draws():
    from golfseek.optimal_zones import _attach_card

    strategy = model()
    strategy.cache["sample"] = [dict(rest_x=x, rest_z=5) for x in (1, 8, 12)]
    zone = dict(
        polygons=[
            dict(
                outer=[dict(x=x, z=z) for x, z in [(0, 0), (10, 0), (10, 10), (0, 10)]],
                holes=[],
            )
        ]
    )
    card = dict(input_id="sample", draws=4)
    _attach_card(zone, strategy, card)
    assert zone["finish_probability"] == 0.5
    assert zone["caddie"] == card


def test_round_projection_rechecks_pin_and_player(monkeypatch):
    strategy = model()
    rt = strategy.runtime
    monkeypatch.setattr(hole_planner, "_player", lambda *_: strategy.player)
    monkeypatch.setattr(
        hole_planner, "_pin_xy", lambda rt, h: strategy.pin if h == 1 else None
    )
    monkeypatch.setattr(hole_planner, "_par_map", lambda *_: {1: 3})
    monkeypatch.setattr(hole_planner, "load_saved_strategies", lambda *_: {"holes": {}})

    def projection():
        result = hole_planner.round_projection(rt, dict(count=4))
        json.dumps(result, allow_nan=False)
        return result["holes"][0]["caddie"]["input_id"]

    original = projection()
    assert projection() == original
    strategy.pin = (352, 400)
    moved = projection()
    assert original != moved
    strategy.player["clubs"][0]["spin_rpm"] += 100
    assert moved != projection()
