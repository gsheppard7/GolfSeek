"""Test-only analytic planes and compound green."""

import pytest
import numpy as np
from golfseek.green_analysis import Green
from golfseek.putting import green_request, resistance, simulate
from tests.test_green_analysis import terrain

BODY = dict(
    hole=1, ball=dict(easting=105, northing=188), cup=dict(easting=112, northing=188)
)


def read(rt, **changes):
    result = green_request(rt, {**BODY, **changes})
    assert result["supported"], result
    assert result["replay"]["outcome"] == "holed"
    assert result["replay"]["trajectory"][-1][:2] == list(result["cup_m"])
    assert len(result["sensitivity"]) == 6
    return result


def test_pace():
    flat = read(terrain())
    assert flat["aim_offset_m"] == pytest.approx(0)
    assert flat["flat_roll_m"] == pytest.approx(7 + 0.45**2 / (2 * resistance(10)))
    assert resistance(10) == pytest.approx(1.83**2 / 6.096)
    assert (
        read(terrain(-0.02))["speed_m_s"]
        < flat["speed_m_s"]
        < read(terrain(0.02))["speed_m_s"]
    )
    assert read(terrain(), stimp_ft=12)["speed_m_s"] < flat["speed_m_s"]


def test_mirror_compound():
    a, b = [read(terrain(0, g)) for g in (0.02, -0.02)]
    assert a["aim_offset_m"] > 0
    assert a["aim_offset_m"] == pytest.approx(-b["aim_offset_m"])
    assert a["break_direction"] == "left"
    rt = terrain()
    z, x = np.indices(rt.elevation.shape)
    rt.elevation += 0.004 * (z - 12) * (x - 8)
    replay = read(rt)["replay"]
    slopes = np.diff([p[1] for p in replay["trajectory"][:-1]])
    assert slopes.min() < 0 < slopes.max()


def test_capture_speed_and_convergence():
    g = Green(terrain(), 1)
    for speed, outcome in ((1, "holed"), (2, "stopped")):
        r = simulate(g, (5, 12), (5.1, 12), 0, speed, 0.5, dt=0.25)
        assert r["outcome"] == outcome
    for dt in (0.05, 0.01):
        r = simulate(g, (5, 12), (5, 18), 0, 2, 0.5, dt)
        assert r["trajectory"][-1][0] == pytest.approx(9, abs=0.001)
    assert simulate(g, (21, 12), (21, 18), 0, 4, 0.5)["outcome"] == "unsafe_gap_or_edge"
    assert simulate(g, (22, 12), (21, 18), 0, 4, 0.5, dt=0.6)["outcome"] == "off_green"


def test_unsupported():
    rt = terrain()
    assert green_request(rt, dict(BODY, cup=BODY["ball"]))["reason"] == "already_at_cup"
    assert (
        green_request(rt, dict(BODY, cup=dict(easting=99, northing=188)))["reason"]
        == "off_green"
    )
    rt.valid[:, 9] = False
    assert green_request(rt, BODY)["reason"] == "unsafe_gap_or_edge"
    assert green_request(terrain(-0.1), BODY)["reason"] == "no_solution"


def test_long_uphill_side_slope():
    read(terrain(0.03, 0.03), stimp_ft=13, cup=dict(easting=119, northing=188))


def test_practice_replay_and_single_count(monkeypatch):
    from golfseek import planner

    rt = terrain()
    landing = dict(easting=105, northing=188, surface_class="green")
    monkeypatch.setattr(
        planner,
        "_sample_cloud",
        lambda *a, **k: ({"highlight_raw": True}, {"name": "Test"}, None),
    )
    monkeypatch.setattr(planner, "_public_shot", lambda *a, **k: dict(rest=landing))
    plan = dict(club_id="test", offset=0, ranges={}, practice_putts=True)

    def trial():
        return planner.play_trial(rt, {}, 1, (106, 188), (102, 188), plan, {}, 1)

    result = trial()
    assert result == trial()
    assert result["score"] == len(result["shots"]) == 1 + result["putts"]
    for prev, current in zip(result["shots"], result["shots"][1:]):
        assert current["phase"] == "Putt"
        for axis in ("easting", "northing"):
            assert current["shot"]["start"][axis] == prev["shot"]["rest"][axis]
    rt.valid[:] = False
    assert trial()["score"] is None


def test_inverse_sweep():
    solved = 0
    for gx in (-0.03, 0, 0.03):
        for gz in (-0.03, 0, 0.03):
            rt = terrain(gx, gz)
            for distance in (0.1, 1, 3, 7, 14):
                for stimp in (7, 10, 13):
                    cup = dict(easting=105 + distance, northing=188)
                    response = green_request(rt, dict(BODY, cup=cup, stimp_ft=stimp))
                    if response["supported"]:
                        assert response["replay"]["outcome"] == "holed"
                        solved += 1
                    else:
                        assert response["reason"] == "no_solution"
                        assert "replay" not in response
    print(f"Test-only plane reads solved {solved}/135")
    assert solved >= 133
