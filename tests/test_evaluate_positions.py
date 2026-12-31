"""Test-only synthetic paired outcomes and positions."""

from types import SimpleNamespace

import pytest
from shapely import box

from golfseek import evaluate_positions as ev
from golfseek.hole_strategy import PLAN_SEED
from golfseek.player import load_player


def test_complete_pairs_only():
    def pair(a, b):
        return {
            mode: dict(score=value, penalties=1, seconds=2)
            for mode, value in zip(ev.MODES, (a, b))
        }

    result = ev.summary([pair(4, 3), pair(3, 6), pair(None, 8), pair(5, None)])
    assert result["complete_pairs"] == 2
    assert result["position_minus_preview"] == 1
    assert result["paired_se"] == 2
    assert result["preview"] == dict(
        mean_strokes=4, unfinished=1, penalties=4, seconds_per_hole=2
    )
    assert ev.summary([pair(None, None)])["position_minus_preview"] is None
    assert ev.summary([pair(3, 5)])["paired_se"] is None


def test_ranks():
    rows = [
        dict(
            off=x,
            canopy_025=x + 0.25,
            played=y,
            unfinished=0,
            surface="rough",
            distance_band_m="<50",
        )
        for x, y in [(2, 4), (2, 4), (5, 1)]
    ]
    r = ev.calibration(rows)["groups"]
    assert r["rough"]["off"]["spearman"] == pytest.approx(-1)
    assert r["<50"]["canopy_025"]["bias"] == 0.25


def test_pairing(monkeypatch):
    rt = SimpleNamespace(tee_points=lambda: {1: {}}, greens={1: box(0, 0, 10, 10)})
    player = load_player()
    monkeypatch.setattr(
        ev,
        "_setup",
        lambda *a: (
            player,
            (5, 5),
            (100, 100),
            4,
            dict(wind_speed_m_s=0, wind_from_deg=0),
        ),
    )
    calls = []

    def fake(model, start, seed):
        calls.append(
            (
                model.position_model,
                start,
                seed,
                model.player["clubs"][0]["typical_total_yd"],
            )
        )
        return dict(
            score=4 + int(model.position_model == "position_value"),
            penalties=0,
            shots=[],
        )

    monkeypatch.setattr(ev, "play", fake)
    report = ev.evaluate(rt, 1000000, 2, 1)
    assert len(calls) == 16
    used = set()
    for a, b in zip(calls[::2], calls[1::2]):
        assert a[1:] == b[1:]
        assert (a[0], b[0]) == ev.MODES
        block = set(range(a[2], a[2] + 8))
        assert not block.intersection(used | {PLAN_SEED, 271828})
        used.update(block)
    assert calls[-1][-1] == pytest.approx(300)
    assert report["profiles"]["own"]["worse_holes"] == [1]
    for seed in (271828, PLAN_SEED):
        with pytest.raises(ValueError):
            ev.seeds(seed, 1)


@pytest.mark.parametrize("samples", [0, -1])
def test_samples_must_be_positive(samples):
    with pytest.raises(ValueError, match="samples must be positive"):
        ev.evaluate(None, 1000000, 2, samples)


def test_missing(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(ev, "find_root", lambda: tmp_path)
    monkeypatch.setattr("sys.argv", ["evaluate_positions"])
    with pytest.raises(SystemExit):
        ev.main()
    assert "manifest.json" in capsys.readouterr().err


def test_paired_estimate_exclusions():
    assert ev.paired_estimate([None, -1, 1]) == dict(complete=2, excluded=1, mean=0, se=1)
    assert ev.paired_estimate([None])["mean"] is None
    assert ev.paired_estimate([0])["se"] is None
