"""Single-shot requests on the hand map and test-only forced penalty outcomes."""

from pathlib import Path

import pytest

from golfseek import planner
from golfseek.features_holes import numbered_fairway_union
from golfseek.play_server import CourseRuntime
from golfseek.shot_api import _pin_xy
from golfseek.hole_strategy import HoleStrategy
from tests.test_candidate_evaluation import model
from tests.test_putting_api import post


@pytest.fixture(scope="module")
def course(shot_root):
    rt = CourseRuntime(Path(__file__).resolve().parents[1], "sand-ridge")
    rt.root = shot_root
    return rt


def test_shot_number_changes_score_only_from_picked_fairway(course, monkeypatch):
    fairway = numbered_fairway_union(course.features, 1, horizontal_crs=course.grid.crs)
    point = fairway.representative_point()
    assert course.lookup.surface_class_at(point.x, point.y) == "fairway"
    monkeypatch.setattr(course, "tee_points", lambda: pytest.fail("No tee needed"))
    params = dict(
        hole=1,
        easting=point.x,
        northing=point.y,
        seed=7,
        wind_speed_m_s=1,
        wind_from_deg=30,
        miss=dict(lateral_bias_yd=3),
        club_ranges=dict(iron7=dict(carry_std_yd=4)),
    )
    second, fourth = [
        planner.simulate_shot(course, dict(**params, shot_number=n)) for n in (2, 4)
    ]
    assert fourth["projected_score"] == pytest.approx(second["projected_score"] + 2)
    assert second["trial"]["shots"] == fourth["trial"]["shots"]
    (step,) = second["trial"]["shots"]
    assert step["lie"] == "fairway" and step["phase"] != "Tee"
    assert step["decision"]["request"]["miss"]["lateral_bias_yd"] == 3
    assert step["decision"]["request"]["wind_from_deg"] == 30
    assert step["decision"]["request"]["club_id"] != "driver"
    assert second["projected_score"] == 1 + step["decision"]["expected_strokes"]
    assert step["shot"]["trajectory"]
    for key in ("easting", "northing"):
        assert (
            step["shot"]["start"][key]
            == step["decision"]["request"][key]
            == params[key]
        )


@pytest.mark.parametrize("number", [None, 0, -1, 2.5, True])
def test_invalid_number(number):
    with pytest.raises(ValueError, match="shot number"):
        planner.simulate_shot(None, dict(shot_number=number))


def test_reject_invalid_start_and_use_assumed_putts_on_target_green(
    course, monkeypatch
):
    east, north = _pin_xy(course, 1)
    params = dict(hole=1, shot_number=4, easting=east + 0.25, northing=north)
    result = planner.simulate_shot(course, params)
    assert result["lie"] == "green" and result["projected_score"] == 4
    assert result["trial"] == dict(shots=[], putts=1, penalties=0, score=4)
    with pytest.raises(ValueError, match="another hole"):
        planner.simulate_shot(course, dict(params, hole=2))
    for x in (float("nan"), course.grid.left - 10):
        with pytest.raises(ValueError, match="valid terrain"):
            planner.simulate_shot(course, dict(params, easting=x))
    for surface, match in [("water", "water"), ("unknown", "Unmapped")]:
        monkeypatch.setattr(course, "resolve", lambda x, z: surface)
        with pytest.raises(ValueError, match=match):
            planner.simulate_shot(course, params)


@pytest.mark.parametrize("surface", ["water", "unknown", "green"])
def test_single_execution_even_on_penalty(course, surface, monkeypatch):
    start = course.tee_points()[10]
    pin = _pin_xy(course, 10)
    calls = []

    def choose(self, origin, lie):
        calls.append(origin)
        return dict(request=dict(club_id="driver", **start), expected_strokes=4.25)

    monkeypatch.setattr(HoleStrategy, "choose", choose)
    monkeypatch.setattr(
        planner,
        "_sample_cloud",
        lambda *a, **kw: (
            dict(
                highlight_raw=dict(
                    rest=dict(easting=pin[0], northing=pin[1], surface_class=surface)
                )
            ),
            dict(name="Driver"),
            [],
        ),
    )
    monkeypatch.setattr(planner, "_public_shot", lambda rt, raw, *a, **kw: raw)
    monkeypatch.setattr(
        planner,
        "playable_drop",
        lambda rt, x, y: dict(easting=pin[0], northing=pin[1], surface_class="green"),
    )
    trial = planner.simulate_shot(course, dict(hole=10, shot_number=3, **start))[
        "trial"
    ]
    assert len(calls) == len(trial["shots"]) == 1
    assert trial["penalties"] == int(surface != "green")
    assert trial["score"] == {"water": None, "unknown": 5, "green": 4}[surface]


@pytest.fixture
def flat_course(monkeypatch):
    """Test-only flat terrain, two clubs and a mapped test green."""
    strategy = model()
    rt = strategy.runtime
    monkeypatch.setattr(planner, "_player", lambda runtime, body: strategy.player)
    monkeypatch.setattr(planner, "_pin_xy", lambda runtime, hole: strategy.pin)
    monkeypatch.setattr(planner, "scorecard_document", lambda runtime: {"holes": []})
    return rt


def test_numbered_shot_matches_auto_plan_with_edited_bag_and_wind(flat_course):
    rt = flat_course
    body = dict(
        hole=1,
        seed=7,
        preference="conservative",
        club_ranges={"iron8": {"lateral_std_yd": 5}},
        miss={"lateral_bias_yd": -2, "execution_rate": 0.6},
        wind_speed_m_s=3,
        wind_from_deg=65,
    )
    status, plan = post(rt, "simulate-hole", body)
    assert status == 200
    opening = plan["trial"]["shots"][0]
    picked = dict(body, **rt.tee_points()[1], shot_number=4)
    status, result = post(rt, "simulate-shot", picked)
    assert status == 200
    (step,) = result["trial"]["shots"]
    assert step["decision"] == opening["decision"]
    assert step["shot"] == opening["shot"]
    assert result["shot_number"] == 4
    assert result["projected_score"] == 3 + opening["decision"]["expected_strokes"]


def test_numbered_green_and_invalid_picks(flat_course):
    rt = flat_course
    picked = dict(hole=1, shot_number=4, **rt.tee_points()[1])
    east, north = planner._pin_xy(rt, 1)
    green = dict(picked, easting=east, northing=north + 1)
    finish = planner.simulate_shot(rt, green)
    assert finish["trial"] == dict(shots=[], penalties=0, putts=1, score=4)
    assert finish["projected_score"] == 4
    for surface in ("wetlands", "unknown"):
        rt.resolve = lambda x, z: surface
        assert post(rt, "simulate-shot", picked)[0] == 400
    rt.valid[:] = False
    status, error = post(rt, "simulate-shot", picked)
    assert status == 400 and "valid terrain" in error["message"]


def test_numbered_miss_without_playable_drop(flat_course, monkeypatch):
    public_shot = planner._public_shot

    def unmapped(*args, **kwargs):
        shot = public_shot(*args, **kwargs)
        shot["rest"]["surface_class"] = "unknown"
        return shot

    monkeypatch.setattr(planner, "_public_shot", unmapped)
    monkeypatch.setattr(planner, "playable_drop", lambda *args: None)
    body = dict(hole=1, shot_number=3, **flat_course.tee_points()[1])
    status, result = post(flat_course, "simulate-shot", body)
    assert status == 200
    trial = result["trial"]
    (step,) = trial["shots"]
    assert step["shot"]["drop"] is None
    assert trial["penalties"] == 1
    assert trial["score"] is None and trial["putts"] is None
    assert result["projected_score"] == 2 + step["decision"]["expected_strokes"]
