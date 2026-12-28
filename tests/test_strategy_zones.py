"""Test-only synthetic flat holes, plus optional local package timing."""

import json
import math
from collections import Counter
from pathlib import Path
from time import perf_counter

import pytest
from shapely import Point, box, union_all
from shapely.geometry import shape

from golfseek.hole_strategy import HoleStrategy
from golfseek.play_server import CourseRuntime
from golfseek.player import load_player
from golfseek.strategy_zones import AVOID_PER_KIND, course_zones, generate_zones
from golfseek.surface_lookup import SurfacePolygonLookup
from tests.test_localize import _test_runtime

CALM = {"wind_speed_m_s": 0, "wind_from_deg": 0}
START = (100, 400)
ROOT = Path(__file__).resolve().parents[1]


def synthetic(monkeypatch, par, water):
    rt = _test_runtime()
    rt.features = {"features": []}
    rt.course_id = "test"
    x = {3: 240, 4: 490, 5: 660}[par]
    green = box(x - 10, 390, x + 10, 410)
    rt.greens = {1: green}
    rt.lookup = SurfacePolygonLookup(
        [water, green, box(80, 360, x + 45, 440)], ["water", "green", "fairway"]
    )
    monkeypatch.setattr(
        "golfseek.strategy_zones.scorecard_document",
        lambda rt: {"holes": [{"hole": 1, "par": par}]},
    )
    return HoleStrategy(rt, load_player(), 1, (x, 400), CALM, {})


def check(result, water):
    json.dumps(result, allow_nan=False)
    for stage in result["stages"]:
        assert stage["best"] or stage["avoid"] or stage["reason"]
        for z in stage["best"] + stage["avoid"]:
            poly = shape(z["polygon"])
            assert (
                poly.is_valid
                and poly.geom_type == "Polygon"
                and poly.contains(Point(z["point_m"]))
            )
            assert 0 < z["finish_probability"] <= 1
            assert z["confidence"] == "uncertain"
            if z["kind"] == "best":
                assert poly.intersection(water).area == 0
                assert poly.bounds[1] >= 360 and poly.bounds[3] <= 440
                assert all(
                    poly.intersection(shape(a["polygon"])).area == 0
                    for a in stage["avoid"]
                )


def test_par3_misses_and_resolution(monkeypatch):
    lake = box(207, 410, 275, 440)
    model = synthetic(monkeypatch, 3, lake)
    result = generate_zones(model, START, driver_totals_yd=())
    check(result, lake)
    tee, green = result["stages"]
    assert tee["stage"] == "par3_tee"
    assert {z["side"] for z in green["avoid"]} == {"left", "right", "long", "short"}
    assert green["avoid"][0]["side"] == "left"
    assert green["avoid"][0]["kind"] == "water"
    model.runtime.render_resolution = 123
    assert result == generate_zones(model, START, driver_totals_yd=())
    fine = generate_zones(model, START, driver_totals_yd=(), step_m=3)
    assert (
        math.dist(tee["best"][0]["point_m"], fine["stages"][0]["best"][0]["point_m"])
        <= 10
    )


def test_profiles(monkeypatch):
    lake = box(350, 355, 362, 445)
    model = synthetic(monkeypatch, 4, lake)
    result = generate_zones(model, START)
    check(result, lake)
    own, short, medium, long, approach, _green = result["stages"]
    assert [s["profile"] for s in (own, short, medium, long)] == [
        "own",
        "250 yd",
        "275 yd",
        "300 yd",
    ]
    assert short["best"][0]["point_m"][0] < 350 and 362 < long["best"][0]["point_m"][0]
    assert short["best"][0]["distance_from_start_m"] < 250
    assert approach["best"] and approach["start_m"] == own["best"][0]["point_m"]
    assert any(a["kind"] == "water" for a in medium["avoid"])


def test_water_on_both_sides(monkeypatch):
    lakes = union_all([box(320, 411, 400, 440), box(320, 360, 400, 389)])
    model = synthetic(monkeypatch, 4, lakes)
    result = generate_zones(model, START, driver_totals_yd=())
    check(result, lakes)
    avoid = result["stages"][0]["avoid"]
    water = [z["point_m"][1] for z in avoid if z["kind"] == "water"]
    assert min(water) < 400 < max(water)
    assert max(Counter(z["kind"] for z in avoid).values()) <= AVOID_PER_KIND


def test_par5_and_terrain(monkeypatch):
    lake = box(300, 394, 390, 406)
    model = synthetic(monkeypatch, 5, lake)
    result = generate_zones(model, START, driver_totals_yd=())
    check(result, lake)
    tee, second, approach, _green = result["stages"]
    assert second["stage"] == "second_or_layup" and second["best"]
    assert approach["start_m"] == second["best"][0]["point_m"]
    assert len(tee["best"]) >= 2
    model.runtime.elevation[:] = math.nan
    assert not generate_zones(model, START, driver_totals_yd=())["stages"][0]["best"]
    model.runtime.elevation[:] = 80
    model.runtime.valid[:] = False
    assert all(
        s.get("reason")
        for s in generate_zones(model, START, driver_totals_yd=())["stages"]
    )


@pytest.mark.skipif(
    not (ROOT / "data/processed/sand-ridge/manifest.json").exists(),
    reason="Sand Ridge package absent",
)
def test_sand_ridge(record_property):
    rt = CourseRuntime(ROOT, "sand-ridge")
    tees = rt.tee_points()
    for hole in range(1, 19):
        before = perf_counter()
        tee = tees.get(hole)
        start = (tee["easting"], tee["northing"]) if tee else None
        result = course_zones(rt, load_player(), hole, start=start)
        record_property(f"hole_{hole}_seconds", perf_counter() - before)
        assert result.get("reason") or (
            result["stages"]
            and all(s["best"] or s["avoid"] or s["reason"] for s in result["stages"])
        )


def test_unmapped_and_missing_tee(monkeypatch):
    model = synthetic(monkeypatch, 3, box(0, 0, 1, 1))
    rt = model.runtime
    rt.tee_points = dict
    assert course_zones(rt, model.player, 1)["reason"] == "Missing mapped tee"
    rt.lookup = SurfacePolygonLookup([model.green], ["green"])
    result = course_zones(
        rt, model.player, 1, start=START, pin=model.pin, driver_totals_yd=()
    )
    tee = result["stages"][0]
    assert tee["best"] and all(
        model.green.covers(shape(z["polygon"])) for z in tee["best"]
    )
    assert any(
        z["kind"] == "unmapped"
        and z["confidence"] == "uncertain"
        and z["expected_strokes"] is None
        for z in tee["avoid"]
    )


def test_zero_spread_roll_and_missing_driver(monkeypatch):
    model = synthetic(monkeypatch, 4, box(0, 0, 1, 1))
    club = next(c for c in model.clubs if c["id"] == "iron8")
    club.update(
        typical_carry_yd=150,
        typical_total_yd=160,
        carry_std_yd=0,
        lateral_std_yd=0,
        mishit_probability=0,
    )
    model.clubs = [club]
    tee, profile, *_ = generate_zones(model, START, driver_totals_yd=(250,))["stages"]
    assert profile["reason"] == "Missing driver total"
    assert tee["best"]
    for zone in tee["best"] + tee["avoid"]:
        assert zone["distance_from_start_m"] == pytest.approx(
            160 * 0.9144, abs=6 / math.sqrt(2)
        )
        assert zone["finish_probability"] == 1
