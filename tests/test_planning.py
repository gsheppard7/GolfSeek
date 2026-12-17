"""Test-only landing distributions and paired trial summaries."""

import json
import math
from pathlib import Path

import pytest
from shapely import Point, Polygon

from golfseek.areas import search_areas
from golfseek.benchmark import summary
from golfseek.features_holes import _geometry_in_crs
from golfseek.localize import condition_cloud
from golfseek.pins import pins_document, save_pin, reset_pin
from golfseek.planner import compare, paired_gain, summarize
from golfseek.play_server import CourseRuntime
from golfseek.shot_api import confirm_response, validate_carry, strategy_response
from tests.test_localize import _test_runtime


def test_benchmark_summary():
    assert summary([8, 3, 1]) == {"cold_s": 8, "warm_s": [3, 1], "median_warm_s": 2}


@pytest.mark.parametrize("value", [-1, float("inf"), float("nan"), "foo", True])
def test_reject_carry(value):
    with pytest.raises(ValueError):
        validate_carry({"carry_min_yd": value})
    with pytest.raises(ValueError):
        validate_carry({"carry_min_yd": 110, "carry_max_yd": 80})


def test_find_pick(tmp_path):
    rt = _test_runtime()
    rt.root, rt.course_id = tmp_path, "demo"
    launch = dict(easting=201, northing=300, seed=4, observed_start="left")
    with pytest.raises(ValueError):
        confirm_response(rt, {})
    with pytest.raises(ValueError):
        confirm_response(rt, dict(easting=-1, northing=1))
    assert not (tmp_path / "data/local/finds.json").exists()
    confirm_response(rt, dict(easting=403, northing=315, seed=4, request=launch))
    row = json.loads((tmp_path / "data/local/finds.json").read_text())[0]
    assert row["easting"] == 403 and row["request"] == launch
    assert row["course_id"] == "demo" and row["surface"] == "fairway"


def test_nested_regions_and_lateral_split():
    # Two westbound groups across the atan2 branch cut, including ties.
    rows = [
        dict(rest_x=100 - i**2 / 20, rest_z=z + i % 3, surface="rough")
        for z in (50, 110)
        for i in range(20)
    ]
    areas = search_areas(rows, 300, 80, 180)
    assert [a["share"] for a in areas] == [0.5, 0.5]
    for a in areas:
        outlines = []
        for b in a["bands"]:
            poly = Polygon([(p["x"], p["z"]) for p in b["points"]])
            outlines.append(poly)
            assert (
                sum(poly.covers(Point(r["rest_x"], r["rest_z"])) for r in rows)
                == b["inside"]
            )
            assert b["coverage"] == b["inside"] / a["count"] >= b["target"]
        assert outlines[1].buffer(0.005).covers(outlines[0])
    translated = search_areas(
        [{**r, "rest_x": r["rest_x"] + 700, "rest_z": r["rest_z"] - 25} for r in rows],
        1000,
        55,
        180,
    )
    for original, shifted in zip(areas, translated, strict=True):
        assert shifted["center"]["x"] == pytest.approx(original["center"]["x"] + 700)
        assert shifted["center"]["z"] == pytest.approx(original["center"]["z"] - 25)
        assert [b["inside"] for b in original["bands"]] == [
            b["inside"] for b in shifted["bands"]
        ]
    assert search_areas([], 0, 0, 0) == []
    tied = search_areas([rows[0]] * 5, 0, 0, 0)[0]
    assert tied["sparse"] and tied["bands"][0]["coverage"] == 1


def test_weighted_counts_and_west():
    rows = [
        dict(
            rest_x=10,
            rest_z=z,
            landing_x=15,
            landing_z=z,
            surface="rough",
            landing_surface="rough",
            carry_m=85,
            total_m=90,
        )
        for z in (49, 51)
    ]
    cloud = dict(
        rows=rows,
        launch_x_m=100,
        launch_z_m=50,
        seed=7,
        elapsed_s=0,
        trajectory_count_requested=3,
        trajectory_count_completed=2,
        dt_s=0.01,
        note="test",
    )
    r = condition_cloud(cloud, {}, 180)
    assert r["completed_draws"] == r["trajectory_count_completed"] == 2
    assert r["resampled_count"] == 80 and r["areas"][0]["count"] == 80
    assert all(p["x"] < 11 for b in r["regions"]["rest"] for p in b["points"])
    assert r == condition_cloud(cloud, {}, 180)


def test_pairs():
    trials = [dict(score=s, penalties=i, shots=[]) for i, s in enumerate([4, 6, None])]
    stats = summarize(trials, 4)
    assert stats["mean"] == 5 and stats["p90"] == 6 and stats["unfinished"] == 1
    assert stats["penalty_holes"] == 2
    result = paired_gain(trials, [dict(score=s) for s in [5, 6, 9]])
    assert result["pairs"] == 2 and result["gained"] == 0.5


def test_multipart_projection():
    from shapely.geometry import MultiPolygon, box, mapping

    geom = MultiPolygon(
        [
            box(-81.21, 41.52, -81.20, 41.53).difference(
                box(-81.208, 41.522, -81.206, 41.525)
            ),
            box(-81.19, 41.52, -81.18, 41.53),
        ]
    )
    projected = _geometry_in_crs(mapping(geom), "EPSG:4326", "EPSG:26917")
    assert len(projected.geoms[0].interiors) == 1
    restored = _geometry_in_crs(mapping(projected), "EPSG:26917", "EPSG:4326")
    assert restored.bounds == pytest.approx(geom.bounds)
    assert restored.hausdorff_distance(geom) < 1e-8


def test_sand_ridge_pins_and_plans(shot_root, monkeypatch):
    root = Path(__file__).resolve().parents[1]
    rt = CourseRuntime(root, "sand-ridge")
    rt.root = shot_root
    params = dict(root=rt.root, horizontal_crs=rt.grid.crs)
    assert pins_document(rt.features, **params) == pins_document(
        rt.features, **params, greens=rt.greens
    )
    params["greens"] = rt.greens
    from golfseek import shot_api

    calls = []
    original = shot_api.pin_position

    def traced(*args, **kw):
        pin = original(*args, **kw)
        calls.append(pin)
        return pin

    monkeypatch.setattr(shot_api, "pin_position", traced)
    tee = rt.tee_points()[10]
    strategy_response(rt, dict(**tee, hole=10, count=8))
    pin = calls[0]
    moved = next(
        p
        for p in ((pin[0] + d, pin[1]) for d in (1, -1, 0.1))
        if rt.greens[10].covers(Point(p))
    )
    save_pin(rt.features, hole=10, easting=moved[0], northing=moved[1], **params)
    strategy_response(rt, dict(**tee, hole=10, count=8))
    assert calls == [pin, moved]
    reset_pin(rt.features, hole=10, **params)
    result = compare(rt, dict(hole=10, count=3, plans=[dict(club_id="driver")] * 2))
    assert result["gained"] == 0 and result["plans"][0] == result["plans"][1]
    for trial in result["plans"][0]["trials"]:
        origin = tee
        for step in trial["shots"]:
            shot = step["shot"]
            assert math.isclose(origin["easting"], shot["start"]["easting"])
            assert math.isclose(origin["northing"], shot["start"]["northing"])
            assert shot["trajectory"]
            if not shot["water"]:
                origin = shot.get("drop") or shot["rest"]
        if trial["score"] is not None:
            assert (
                trial["score"]
                == len(trial["shots"]) + trial["putts"] + trial["penalties"]
            )


def test_planner_replays_penalty_and_excludes_unfinished(monkeypatch):
    from types import SimpleNamespace
    from shapely import box
    import golfseek.planner as planner

    rt = SimpleNamespace(greens={1: box(8, -1, 11, 1)}, resolve=lambda x, z: "tee")
    monkeypatch.setattr(planner, "_local", lambda rt, x, y: (x, y))
    monkeypatch.setattr(planner, "approach", lambda *a: ("iron7", None))
    monkeypatch.setattr(planner, "_public_shot", lambda rt, raw, *a, **kw: raw)

    def fake(rt, request, **kw):
        assert request["easting"] == request["northing"] == 0
        surface = "green" if request["seed"] == 2 else "water"
        return (
            dict(
                highlight_raw=dict(
                    rest=dict(surface_class=surface, easting=10, northing=0)
                )
            ),
            {"name": "test"},
            [],
        )

    monkeypatch.setattr(planner, "_sample_cloud", fake)

    def play(seed):
        return planner.play_trial(
            rt,
            dict(clubs=[]),
            1,
            (10, 0),
            (0, 0),
            dict(club_id="driver", offset=0, ranges={}),
            {},
            seed,
        )

    trial = play(1)
    assert trial["score"] == 4 and trial["penalties"] == 1 and trial["putts"] == 1
    assert play(3)["score"] is None


def test_practice_putt_uses_terrain_and_tracks_holed_shares(monkeypatch):
    from golfseek import putting

    rt = _test_runtime()
    rt.resolve = lambda x, z: "green"
    start, pin = (201, 315), (202, 315)
    monkeypatch.setattr(putting, "_pin_xy", lambda rt, hole: pin)
    first = putting.roll(rt, start, pin, 1, 1)
    assert first == putting.roll(rt, start, pin, 1, 1)
    assert first["rest"]["surface_class"] == "holed"
    assert first["distance_remaining_m"] == 0 and first["total_m"] == pytest.approx(1)
    assert first["trajectory"][-1]["x"] == first["rest"]["local_x_m"]
    request = dict(
        hole=1, easting=201, northing=315, seed=1, count=16, aim_azimuth_deg=0
    )
    cloud = putting.putt_cloud(rt, request)
    assert sum(cloud["surface_mix"]["counts"].values()) == 16
    assert cloud["surface_mix"]["counts"]["holed"] > 0
    rt.valid[:] = False
    assert putting.roll(rt, start, pin, 1, 1) is None
    with pytest.raises(ValueError):
        putting.putt_cloud(rt, request)


def test_practice_scoring_and_replay(shot_root):
    rt = CourseRuntime(Path(__file__).resolve().parents[1], "sand-ridge")
    rt.root = shot_root
    result = compare(
        rt,
        dict(
            hole=10,
            count=3,
            practice_putts=True,
            plans=[dict(club_id="driver"), dict(club_id="iron2", offset=3)],
        ),
    )
    for plan in result["plans"]:
        assert plan["stats"]["finished"] > 0
        for trial in plan["trials"]:
            if trial["score"] is None:
                continue
            assert trial["score"] == len(trial["shots"]) + trial["penalties"]
            assert trial["putts"] == sum(s["phase"] == "Putt" for s in trial["shots"])
            assert trial["shots"][-1]["shot"]["rest"]["surface_class"] == "holed"
            for previous, current in zip(trial["shots"], trial["shots"][1:]):
                p = previous["shot"]
                origin = p["start"] if p["water"] else p.get("drop") or p["rest"]
                for axis in ("easting", "northing"):
                    assert origin[axis] == pytest.approx(
                        current["request"][axis], abs=0.001
                    )


def test_upper_bound_or_strike_alone_can_downweight_a_draw():
    from golfseek.localize import sample_weight

    row = dict(carry_m=200, mishit=False)
    assert sample_weight(row, {"carry_max_yd": 120}) == pytest.approx(0.15)
    assert sample_weight(row, {"strike": "mishit"}) == pytest.approx(0.45)
