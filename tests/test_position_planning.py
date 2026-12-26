"""Test-only synthetic holes, flat terrain and controlled landing clouds."""

from statistics import median
from time import perf_counter

import pytest
from shapely import box

from golfseek import hole_strategy as hs
from golfseek import planner, position_value
from golfseek.player import load_player
from golfseek.surface_lookup import SurfacePolygonLookup
from tests.test_localize import _test_runtime
from tests.test_position_value import hole


@pytest.mark.parametrize(
    "endpoint", [planner.simulate_hole, planner.simulate_shot, planner.compare]
)
@pytest.mark.parametrize("mode", [True, None, [], "zones"])
def test_invalid_mode(endpoint, mode):
    with pytest.raises(ValueError, match="position_model"):
        endpoint(None, {"position_model": mode})


def test_shorter_line_leaves_better_angle(monkeypatch):
    strategy = hole((box(-60, -9, -9, 9), "water"))
    strategy.position_model = "position_value"
    strategy.runtime.grid = _test_runtime().grid
    strategy.runtime.resolve = lambda x, z: "fairway"
    start = (-300, -130)
    short = dict(strategy.clubs[0], id="iron5", name="Short", typical_carry_yd=194)
    long = dict(short, id="driver", name="Long", typical_carry_yd=218)
    preview = strategy.lines
    monkeypatch.setattr(
        strategy,
        "lines",
        lambda point, lie, **kw: (
            preview(point, lie, **kw)
            if kw
            else [hs.Line(long, None, -17, -41), hs.Line(short, None, 5, -19)]
        ),
    )

    def cloud(runtime, request, **kw):
        assert request["seed"] == hs.PLAN_SEED
        point = (-149, 0) if request["club_id"] == "driver" else (-132, -72)
        x, z = runtime.grid.local_xz(*point)
        return (
            {"rows": [{"rest_x": x, "rest_z": z, "surface": "fairway"}] * hs.DRAWS},
        )

    monkeypatch.setattr(hs, "_sample_cloud", cloud)
    decision = strategy.choose(start, "tee")
    assert decision["club"] == "Short"
    other = next(a for a in decision["alternatives"] if a["club"] == "Long")
    assert decision["length_m"] < other["length_m"]
    assert decision["expected_strokes"] < other["expected_strokes"]
    assert "projected next shots" in decision["position_explanation"]

    # Both models normally share the same screen. Reverse the test-only
    # values to verify that the scorer actually drives ranking.
    original = position_value.score_positions

    def reversed_values(strategy, points):
        rows = original(strategy, points)
        for row in rows:
            row["expected_strokes"] = 6 - row["expected_strokes"]
        return rows

    monkeypatch.setattr(position_value, "score_positions", reversed_values)
    assert strategy.choose(start, "tee")["club"] == "Long"
    strategy.position_model = "preview"
    assert strategy.choose(start, "tee")["club"] == "Short"


def test_penalties_and_preview_fallback(monkeypatch):
    strategy = hole()
    strategy.position_model = "position_value"
    strategy.runtime.grid = _test_runtime().grid
    monkeypatch.setattr(
        hs,
        "playable_drop",
        lambda *args: {"easting": -149, "northing": 0, "surface_class": "fairway"},
    )
    x, z = strategy.runtime.grid.local_xz(-250, 0)
    rows = [
        {"surface": s, "rest_x": x, "rest_z": z}
        for s in ("water", "unknown", "fairway")
    ]
    result = strategy.score_finishes(rows, 4)
    drop, fallback = strategy.continuation(
        [((-149, 0), "fairway"), ((-250, 0), "fairway")]
    )
    # Four swings, one replay penalty, one drop penalty, one failed integration.
    assert result["expected_strokes"] == pytest.approx(
        (4 + 1 + 1 + 8 + drop + fallback) / 3
    )
    assert "preview for 1" in result["position_explanation"]


def test_seeded_synthetic_hole(monkeypatch):
    rt = _test_runtime()
    rt.course_id, rt.features = "test", {"features": []}
    rt.tee_points = lambda: {1: {"easting": 200, "northing": 400}}
    rt.greens = {1: box(320, 385, 355, 415)}
    rt.lookup = SurfacePolygonLookup(
        [rt.greens[1], box(0, 0, 900, 700)], ["green", "fairway"]
    )
    rt.resolve = lambda x, z: rt.lookup.surface_class_at(*hs._ground(rt, x, z))
    player = load_player()
    player["clubs"] = [c for c in player["clubs"] if c["id"] in ("iron8", "lob_wedge")]
    monkeypatch.setattr(
        planner,
        "_conditions",
        lambda *args: (
            player,
            (337, 400),
            3,
            {"wind_speed_m_s": 0, "wind_from_deg": 0},
        ),
    )
    body = {"hole": 1, "seed": 27}
    baseline = planner.simulate_hole(rt, body)
    times = {"preview": [], "position_value": []}
    for _ in range(3):
        for mode, durations in times.items():
            t = perf_counter()
            result = planner.simulate_hole(rt, dict(body, position_model=mode))
            durations.append(perf_counter() - t)
            if mode == "preview":
                assert result == baseline
    print("median seconds per synthetic hole", {k: median(v) for k, v in times.items()})
    params = dict(body, position_model="position_value")
    shot = planner.simulate_shot(rt, dict(params, shot_number=1, **rt.tee_points()[1]))
    step = shot["trial"]["shots"][0]
    assert step["decision"] == result["trial"]["shots"][0]["decision"]
    assert step["request"]["seed"] == 27
    assert step["decision"]["seed"] == hs.PLAN_SEED
    comparison = planner.compare(
        rt, dict(params, count=2, plans=[{"club_id": "iron8"}] * 2)
    )
    assert comparison["plans"][0]["tee_aim"]["position_model"] == "position_value"
