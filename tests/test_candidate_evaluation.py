"""Test-only synthetic flat terrain and controlled shot outcomes."""

import json

import numpy as np
import pytest
from shapely import box

from golfseek.candidate_evaluation import VERSION, disturbances, evaluate, risk_cost
from golfseek.hole_strategy import HoleStrategy, Line
from golfseek.player import load_player
from golfseek.shot_api import _sample_cloud
from golfseek.surface_lookup import SurfacePolygonLookup
from tests.test_localize import _test_runtime


def model():
    rt = _test_runtime()
    rt.course_id, rt.features, rt.config = "test", {"features": []}, {}
    rt.greens = {1: box(330, 380, 365, 420)}
    rt.lookup = SurfacePolygonLookup(
        [rt.greens[1], box(0, 0, 1000, 800)], ["green", "fairway"]
    )
    rt.resolve = lambda x, z: rt.lookup.surface_class_at(
        rt.grid.origin_center_x + x, rt.grid.origin_center_y - z
    )
    rt.tee_points = lambda: {1: dict(easting=200, northing=400)}
    player = load_player()
    player["clubs"] = [c for c in player["clubs"] if c["id"] in ("iron8", "lob_wedge")]
    return HoleStrategy(
        rt, player, 1, (350, 400), dict(wind_speed_m_s=0, wind_from_deg=0), {}
    )


def request(**changes):
    return dict(
        dict(
            easting=200,
            northing=400,
            seed=41,
            count=16,
            club_id="iron8",
            aim_azimuth_deg=0,
            profile_spread=True,
            candidate_model=VERSION,
        ),
        **changes,
    )


def test_fixed_streams_correlation_and_risk():
    u, along, side, gust = disturbances(73, 30000, 0.65)
    assert np.corrcoef(along, side)[0, 1] == pytest.approx(0.65, abs=0.02)
    assert (u < 0.1).mean() == pytest.approx(0.1, abs=0.01)
    assert gust.std() == pytest.approx(0.12, abs=0.005)
    assert risk_cost(4, 0.4, "conservative") > risk_cost(4.1, 0, "conservative")
    assert risk_cost(4, 0.4, "aggressive") < risk_cost(4.1, 0, "aggressive")
    with pytest.raises(ValueError):
        disturbances(73, 5, 1.1)


def test_flat_screen_against_detailed_and_wind():
    strategy = model()
    club = next(c for c in strategy.clubs if c["id"] == "iron8")
    club.update(carry_std_yd=0, lateral_std_yd=0, mishit_probability=0)
    line = Line(club, None, 0, 0)
    east, north = strategy.project(np.array([[200, 400]]), [line], ["fairway"], 32)

    def draws(**changes):
        return _sample_cloud(
            strategy.runtime, request(**changes), scoring=True, player=strategy.player
        )[0]["rows"]

    calm = draws()
    assert len(calm) == 16 and np.ptp([r["carry_m"] for r in calm]) == 0
    error = abs(east.mean() - 200 - calm[0]["total_m"])
    print("Flat 8-iron screen absolute rest error (m)", error)
    assert error < 12 and np.allclose(north, 400)
    n, e, s, w = (draws(wind_speed_m_s=4, wind_from_deg=b) for b in (0, 90, 180, 270))
    assert e[0]["carry_m"] < calm[0]["carry_m"] < w[0]["carry_m"]
    assert n[0]["lateral_m"] > 0
    assert n[0]["lateral_m"] == pytest.approx(-s[0]["lateral_m"], abs=0.05)
    assert all(r["mishit"] for r in draws(club_ranges={"mishit_probability": 1}))
    wide = draws(club_ranges={"lateral_std_yd": 14, "carry_std_yd": 12})
    assert np.std([r["lateral_m"] for r in wide]) > 5
    strategy.runtime.valid[:] = False
    assert not draws()


def test_common_draws_reordering_cache_and_unfinished():
    strategy = model()
    lines = [Line(c, None, 0, 0) for c in strategy.clubs]
    args = np.tile([200, 400], (2, 1))
    costs = strategy.screen(args, lines, ["fairway"] * 2, 32)
    assert np.allclose(
        costs, strategy.screen(args, lines[::-1], ["fairway"] * 2, 32)[::-1]
    )
    x, z = strategy.runtime.grid.local_xz(350, 400)
    calls = []

    def sampler(*args, **kwargs):
        calls.append(True)
        return (
            dict(
                rows=[
                    dict(rest_x=x, rest_z=z, surface=s)
                    for s in ("green", "water", "unknown")
                ]
            ),
        )

    req = request(count=4)
    result = evaluate(strategy, req, sampler)
    assert evaluate(strategy, req, sampler) == result and len(calls) == 1
    card = result["caddie"]
    assert card["probabilities"]["penalty"] == 0.5
    assert card["probabilities"]["unfinished"] == 0.25
    assert card["expected_strokes"] >= (4 + 2 + 8) / 3
    json.dumps(card, allow_nan=False)
    for change in (
        dict(count=5),
        dict(seed=8),
        dict(wind_speed_m_s=1),
        dict(easting=210),
    ):
        assert (
            evaluate(strategy, req | change, sampler)["caddie"]["input_id"]
            != card["input_id"]
        )
    for obj, key, value in [
        (strategy, "pin", (352, 400)),
        (strategy, "tee", "back"),
        (strategy.runtime, "data_revision", 2),
    ]:
        setattr(obj, key, value)
        evaluate(strategy, req, sampler)
    strategy.player["clubs"][0]["carry_std_yd"] += 1
    evaluate(strategy, req, sampler)
    assert len(calls) == 9
    with pytest.raises(ValueError):
        evaluate(strategy, request(count=65), sampler)


def test_measured_summary_and_manual_precedence():
    strategy = model()
    club = strategy.clubs[0]
    club["skill_history"] = dict(
        source="measured",
        count=20,
        lateral_std_m=6,
        carry_lateral_correlation=-0.4,
        mishit_probability=0.05,
    )
    updated = HoleStrategy(
        strategy.runtime,
        strategy.player,
        1,
        strategy.pin,
        strategy.env,
        {"club_ranges": {club["id"]: {"mishit_probability": 0}}},
    )
    assert updated.clubs[0]["lateral_std_yd"] * 0.9144 == pytest.approx(6)
    assert updated.clubs[0]["carry_lateral_correlation"] == -0.4
    assert updated.clubs[0]["mishit_probability"] == 0
    assert club["lateral_std_yd"] != updated.clubs[0]["lateral_std_yd"]


def test_boundary_all_missing_and_water():
    strategy = model()
    for i, rows in enumerate(([], [dict(surface="water")] * 16)):
        assert evaluate(strategy, request(seed=i + 1), None, sampled=rows) is None
    edge = _sample_cloud(
        strategy.runtime, request(easting=1099), scoring=True, player=strategy.player
    )[0]["rows"]
    assert not edge or all(r["surface"] == "unknown" for r in edge)


def test_seeded_vector_batch():
    strategy = model()
    lines = [
        Line(c, None, angle, angle) for c in strategy.clubs for angle in range(-20, 21)
    ]
    origins = np.tile([200, 400], (len(lines), 1))
    east, north = strategy.project(origins, lines, ["fairway"] * len(lines), 512)
    assert east.size >= 40000
    assert np.isfinite(east).all() and np.isfinite(north).all()
    print("Test-only fast rest draws", east.size, "median east (m)", np.median(east))


def test_prepared_strategy_when_available():
    from pathlib import Path
    from golfseek.play_server import CourseRuntime
    from golfseek.shot_api import strategy_response

    root = Path(__file__).resolve().parents[1]
    if not (root / "data/processed/sand-ridge/manifest.json").is_file():
        pytest.skip("No prepared Sand Ridge terrain")
    rt = CourseRuntime(root, "sand-ridge")
    result = strategy_response(
        rt, dict(hole=10, count=8, seed=41, **rt.tee_points()[10])
    )
    json.dumps(result, allow_nan=False)
    card = result["recommendation"]["caddie"]
    print("Sand Ridge estimate", card["club_id"], card["draws"], card["counts"])
    assert card["hole"] == 10 and card["draws"] == 8


def test_null_wind_inherits_environment_and_cache_identity():
    strategy = model()
    strategy.env.update(wind_speed_m_s=4.5, wind_from_deg=90)
    normal = evaluate(strategy, request(), _sample_cloud)["caddie"]
    nullable = evaluate(
        strategy, request(wind_speed_m_s=None, wind_from_deg=None), _sample_cloud
    )["caddie"]
    assert nullable == normal
    assert nullable["assumptions"]["wind_speed_m_s"] == 4.5
    assert nullable["assumptions"]["wind_from_deg"] == 90


def test_browser_ranks_by_preference_and_counts_unfinished(monkeypatch):
    from golfseek import shot_browser as browser

    strategy = model()
    rt = strategy.runtime
    rt.manifest = {}
    monkeypatch.setattr(browser, "_player", lambda *_: strategy.player)
    monkeypatch.setattr(browser, "optimal_shot_zone", lambda *a, **kw: None)
    n = browser.BROWSER_DRAWS

    def sample(runtime, req, *, player, scoring=False):
        assert req["candidate_model"] == VERSION
        if not scoring:
            return {}, None, None
        assert req["count"] == n
        # One failed iron draw versus a wedge with half its finishes two putts away.
        distances = [0] * (n - 1) if req["club_id"] == "iron8" else [0, 10] * (n // 2)
        rows = []
        for distance in distances:
            x, z = runtime.grid.local_xz(350 - distance, 400)
            rows.append(dict(rest_x=x, rest_z=z, surface="green"))
        return (dict(rows=rows),)

    monkeypatch.setattr(browser, "_sample_cloud", sample)
    body = dict(easting=200, northing=400, target_easting=350, target_northing=400)
    for preference, winner in (("conservative", "lob_wedge"), ("aggressive", "iron8")):
        result = browser.browse_clubs(rt, dict(body, preference=preference))
        assert result["optimal"]["club_id"] == winner
        iron = next(c for c in result["clubs"] if c["club_id"] == "iron8")
        card = iron["caddie"]
        assert card["version"] == VERSION
        assert iron["decision_cost"] == card["costs"][preference]
        assert card["counts"]["unfinished"] == 1
        assert iron["green_rate"] == card["probabilities"]["green"] == (n - 1) / n


def test_strategy_preference_default_and_overrides(monkeypatch):
    from golfseek import hole_strategy, shot_api

    fixture = model()
    monkeypatch.setattr(shot_api, "_player", lambda *args: fixture.player)
    monkeypatch.setattr(shot_api, "_pin_xy", lambda *args: fixture.pin)
    effective = []

    class RecordingStrategy(HoleStrategy):
        def __init__(self, *args):
            super().__init__(*args)
            effective.append(self.preference)

    monkeypatch.setattr(hole_strategy, "HoleStrategy", RecordingStrategy)

    def run(expected, **changes):
        result = shot_api.strategy_response(fixture.runtime, request(hole=1, **changes))
        assert effective.pop() == result["preference"] == expected
        winner = result["recommendation"]
        assert winner["expected_cost"] == winner["caddie"]["costs"][expected]
        return winner

    assert run("balanced") == run("balanced", preference=None)
    for preference in ("balanced", "conservative", "aggressive"):
        run(preference, preference=preference)
