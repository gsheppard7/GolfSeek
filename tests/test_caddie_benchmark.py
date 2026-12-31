"""Synthetic flat ground is confined to tests."""

import json
import os

import numpy as np

from golfseek import shot_api
from golfseek.benchmark import compare_choices
from golfseek.candidate_evaluation import disturbances
from golfseek.evaluate_positions import paired_estimate
from tests.test_candidate_evaluation import model


def test_prefix():
    for a, b in zip(disturbances(41, 8, 0.2), disturbances(41, 64, 0.2)):
        np.testing.assert_array_equal(a, b[:8])


def test_paired_batch(monkeypatch):
    m = model()
    monkeypatch.setattr(shot_api, "_player", lambda *_: m.player)
    monkeypatch.setattr(shot_api, "_pin_xy", lambda *_: m.pin)
    monkeypatch.setattr(
        shot_api, "_targets", lambda *_: [dict(easting=350, northing=400)]
    )
    for seed, x, wind in [(1100000, 200, 0), (5100000, 225, 4)]:
        rows = [
            compare_choices(
                m.runtime,
                dict(
                    hole=1,
                    easting=x,
                    northing=400,
                    wind_speed_m_s=wind,
                    wind_from_deg=90,
                ),
                seed=seed + i,
                budget=16,
                fast_draws=int(os.getenv("GOLFSEEK_FAST", "512")),
            )
            for i in range(2)
        ]
        estimate = paired_estimate([r["paired_delta"] for r in rows])
        print(json.dumps(dict(test_only=rows, estimate=estimate), allow_nan=False))
        assert estimate["complete"] == 2
        for row in rows:
            for key in ("prior", "new"):
                assert row[key]["unfinished"] == 0
                assert row[key]["mae_m"] < 25


def test_screen_default_matches_detailed_correlation():
    from golfseek.hole_strategy import Line

    m = model()
    club = dict(m.clubs[0], mishit_probability=0)
    club.pop("carry_lateral_correlation", None)
    origin = np.array([[200, 400]])

    def project(c):
        return m.project(origin, [Line(c, None, 0, 0)], ["fairway"], 64, seed=41)

    np.testing.assert_array_equal(
        project(club), project(dict(club, carry_lateral_correlation=0.2))
    )
