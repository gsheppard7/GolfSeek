"""Synthetic drop geometry is test-only. Integration checks read the configured hand map."""

from pathlib import Path
import math

import numpy as np
import pytest
from shapely import Point, box

from golfseek.planner import compare, play_trial
from golfseek.play_server import CourseRuntime
from golfseek.shot_api import ballistic_cloud
from golfseek.strategy import summarize_samples
from golfseek.surface_lookup import SurfacePolygonLookup
from tests.test_localize import _test_runtime


def test_nearest_point_is_on_playable_polygon_including_bunker():
    lookup = SurfacePolygonLookup(
        [box(0, 0, 10, 10), box(8, 0, 12, 10), box(14, 0, 20, 10), box(21, 0, 22, 10)],
        ["rough", "water", "bunker", "unknown"],
    )
    assert lookup.nearest_playable(12.5, 3) == (14.0, 3.0, "bunker")
    assert lookup.nearest_playable(-1, 4) == (0.0, 4.0, "rough")
    assert lookup.nearest_playable(24, 2) == (20.0, 2.0, "bunker")
    assert (
        SurfacePolygonLookup([box(0, 0, 1, 1)], ["water"]).nearest_playable(2, 2)
        is None
    )
    east = np.array([0.0, 9.0, 12.0, 14.0, 25.0])
    north = np.full_like(east, 3.0)
    assert list(lookup.classify_many(east, north)) == [
        lookup.surface_class_at(e, n) for e, n in zip(east, north)
    ]


def test_unknown_rest_adds_one_stroke_and_plays_from_drop(monkeypatch):
    import golfseek.planner as planner

    rt = _test_runtime()
    rt.greens = {1: box(250, 300, 265, 320)}
    rt.lookup = SurfacePolygonLookup(
        [box(200, 300, 210, 320), rt.greens[1]], ["rough", "green"]
    )
    rt.resolve = lambda x, z: rt.lookup.surface_class_at(
        rt.grid.origin_center_x + x, rt.grid.origin_center_y - z
    )
    monkeypatch.setattr(
        planner, "approach", lambda clubs, remaining, lie: ("iron7", None)
    )
    monkeypatch.setattr(planner, "_public_shot", lambda rt, raw, *args, **kwargs: raw)

    def fake(rt, request, **kwargs):
        first = request["seed"] == 1
        if not first:
            assert request["easting"] == 210 and request["northing"] == 315
        rest = dict(
            easting=215 if first else 260,
            northing=315,
            surface_class="unknown" if first else "green",
        )
        return dict(highlight_raw=dict(rest=rest)), dict(name="Test"), []

    monkeypatch.setattr(planner, "_sample_cloud", fake)

    def simulate():
        return play_trial(
            rt,
            dict(clubs=[]),
            1,
            (260, 315),
            (202, 315),
            dict(club_id="wood3", offset=0, ranges={}),
            {},
            1,
        )

    trial = simulate()
    miss = trial["shots"][0]["shot"]
    assert miss["rest"]["easting"] == 215
    assert miss["drop"]["distance_m"] == 5 and trial["shots"][1]["lie"] == "rough"
    assert trial["penalties"] == 1 and trial["score"] == 4
    rt.lookup = SurfacePolygonLookup([], [])
    no_drop = simulate()
    assert (
        no_drop["score"] is None
        and no_drop["penalties"] == 1
        and len(no_drop["shots"]) == 1
    )


def test_strategy_counts_unknown_separately_from_water():
    stats = summarize_samples(
        [dict(surface="unknown", drop_surface="rough", distance_remaining_m=45)],
        "balanced",
    )
    assert (
        stats["water_rate"] == 0 and stats["unknown_rate"] == stats["penalty_rate"] == 1
    )
    assert stats["expected_cost"] == pytest.approx(1 + 1 + 2.7 + 45 / 150)


@pytest.fixture(scope="module")
def course(shot_root):
    rt = CourseRuntime(Path(__file__).resolve().parents[1], "sand-ridge")
    rt.root = shot_root
    return rt


@pytest.mark.parametrize(
    "hole,club",
    [
        (1, "wood3"),
        (1, "iron2"),
        (1, "driver"),
        (10, "driver"),
        (10, "iron2"),
        (10, "wood3"),
    ],
)
def test_selected_tee_aim_matches_replay_cloud(course, hole, club):
    result = compare(
        course,
        dict(
            hole=hole,
            count=2,
            plans=[dict(club_id=club), dict(club_id=club, aim_mode="pin")],
        ),
    )
    plan, direct = result["plans"]
    line = plan["tee_aim"]
    assert direct["tee_aim"]["offset_deg"] == 0
    assert line["target"]["surface"] == "fairway"
    assert not math.isclose(line["offset_deg"], 0)
    step = plan["trials"][0]["shots"][0]
    assert step["request"]["aim_azimuth_deg"] == pytest.approx(line["aim_azimuth_deg"])
    cloud = ballistic_cloud(
        course, dict(step["request"], seed=line["seed"], count=line["count"])
    )
    for axis in ("x", "z"):
        assert np.median(cloud[f"resting_local_{axis}_m"]) == pytest.approx(
            line["target"][axis], abs=0.002
        )
    for i, surface in enumerate(cloud["resting_surface"]):
        assert (i in cloud["drops"]) == (surface == "unknown")
        if i in cloud["drops"]:
            drop = cloud["drops"][i]
            assert (
                course.resolve(drop["local_x_m"], drop["local_z_m"])
                == drop["surface_class"]
                != "unknown"
            )
    if club == "wood3" and hole == 1:
        pin_request = direct["trials"][0]["shots"][0]["request"]
        pin_cloud = ballistic_cloud(
            course, dict(pin_request, seed=line["seed"], count=line["count"])
        )
        rates = cloud["surface_mix"]["counts"]
        original = pin_cloud["surface_mix"]["counts"]
        assert rates["fairway"] > original["fairway"]
        assert rates.get("bunker", 0) < original["bunker"]
