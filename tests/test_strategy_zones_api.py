"""Exercise the POST handler on test-only flat terrain without opening sockets."""

import json
from io import BytesIO
from unittest.mock import Mock

import pytest
from shapely import box

from golfseek import planner, strategy_zones
from golfseek.play_server import make_handler
from tests.test_strategy_zones import synthetic


def endpoint(monkeypatch, par=3):
    model = synthetic(monkeypatch, par, box(350, 355, 362, 445))
    rt = model.runtime
    rt.tee_points = lambda: {1: {"easting": 100, "northing": 400}}
    monkeypatch.setattr(planner, "_pin_xy", lambda rt, hole: model.pin)
    monkeypatch.setattr(planner, "_player", lambda rt, body: model.player)
    monkeypatch.setattr(
        planner, "scorecard_document", strategy_zones.scorecard_document
    )
    handler = make_handler(rt)

    def post(**kwargs):
        request = handler.__new__(handler)
        request.path = "/api/strategy-zones"
        raw = json.dumps({"hole": 1, **kwargs}).encode()
        request.headers = {"Content-Length": len(raw)}
        request.rfile = BytesIO(raw)
        request._send = Mock()
        request.do_POST()
        status, payload = request._send.call_args.args
        json.dumps(payload, allow_nan=False)
        return status, payload

    return model, post


@pytest.mark.parametrize("par", [3, 4])
def test_zones(monkeypatch, par):
    model, post = endpoint(monkeypatch, par)
    options = (
        {} if par == 3 else {"easting": 110, "northing": 402, "driver_totals_m": [230]}
    )
    status, data = post(**options)
    assert status == 200 and data["verified"] is False
    assert data["par"] == par and data["step_m"] == 6
    assert any("No tree areas are mapped" in line for line in data["assumptions"])
    assert data["confidence"] == "uncertain"
    first = data["stages"][0]
    assert first["stage"] == ("par3_tee" if par == 3 else "tee")
    if par == 4:
        assert first["start_m"] == [110, 402]
        assert data["stages"][1]["driver_total_m"] == 230
    else:
        assert data["driver_totals_m"] == pytest.approx([228.6, 251.46, 274.32])
    zone = first["best"][0]
    assert zone["factors"] and zone["confidence"]
    local = model.runtime.grid.local_xz
    assert zone["point_xz"] == list(local(*zone["point_m"]))
    assert zone["polygon_xz"][0][0] == list(
        local(*zone["polygon"]["coordinates"][0][0])
    )


def test_invalid(monkeypatch):
    model, post = endpoint(monkeypatch)
    for options in [
        {"hole": 19},
        {"hole": 1.5},
        {"wind_speed_m_s": 41},
        {"wind_from_deg": float("nan")},
        {"driver_totals_m": [-1]},
        {"driver_totals_m": "250"},
        {"step_m": 0},
        {"northing": 400},
        {"easting": -900, "northing": 400},
    ]:
        status, data = post(**options)
        assert status == 400 and data["code"] == "invalid_input"
        assert data["message"] == data["error"]
    model.runtime.tee_points = dict
    assert post()[0] == 400
    model.runtime.greens.clear()
    assert post(easting=100, northing=400)[0] == 400


@pytest.mark.parametrize(
    "options",
    [
        {"club_ranges": {"driver": {"typical_carry_m": True}}},
        {"club_ranges": {"driver": {"typical_carry_yd": True}}},
        {"club_ranges": {"driver": {"typical_carry_m": float("nan")}}},
        {"club_ranges": {"driver": {"typical_carry_m": "220"}}},
        {"club_ranges": {"driver": {"typical_carry_m": 220, "typical_carry_yd": 240}}},
        {"miss": {"lateral_bias_m": False}},
        {"miss": {"lateral_bias_yd": False}},
        {"miss": {"lateral_bias_m": float("nan")}},
        {"miss": {"lateral_bias_yd": 2, "lateral_bias_m": 2}},
    ],
)
def test_invalid_golfer_edits(monkeypatch, options):
    _, post = endpoint(monkeypatch)
    generate = Mock(return_value={"stages": []})
    monkeypatch.setattr(strategy_zones, "generate_zones", generate)
    status, data = post(**options)
    assert status == 400 and data["code"] == "invalid_input"
    generate.assert_not_called()


def test_cache(monkeypatch):
    model, post = endpoint(monkeypatch)
    generate = Mock(return_value={"stages": []})
    monkeypatch.setattr(strategy_zones, "generate_zones", generate)
    for i, edits in enumerate(
        [
            {},
            {"club_ranges": {"driver": {"typical_carry_yd": 190}}},
            {"miss": {"lateral_bias_yd": 3}},
            {"wind_speed_m_s": 5},
            {"wind_from_deg": 90},
            {"driver_totals_m": []},
            {"step_m": 4},
            {"easting": 105, "northing": 400},
        ],
        1,
    ):
        assert post(**edits)[0] == post(**edits)[0] == 200
        assert generate.call_count == i
    model.pin = (241, 400)
    assert post()[1]["pin_m"] == [241, 400]
    model.player["clubs"][0]["typical_carry_yd"] = 195
    assert post()[0] == 200
    assert generate.call_count == i + 2


def test_metric_edits_and_hole_isolation(monkeypatch):
    model, post = endpoint(monkeypatch)
    model.runtime.greens[2] = model.green
    generate = Mock(return_value={"stages": []})
    monkeypatch.setattr(strategy_zones, "generate_zones", generate)
    for hole in (1, 2):
        status, _ = post(
            hole=hole,
            easting=100,
            northing=400,
            club_ranges={"driver": {"typical_carry_m": 182.88}},
            miss={"distance_bias_m": 0.9144},
        )
        assert status == 200
        strategy = generate.call_args.args[0]
        assert strategy.hole == hole
        driver = next(c for c in strategy.clubs if c["id"] == "driver")
        assert driver["typical_carry_yd"] == pytest.approx(200)
        assert strategy.miss["distance_bias_yd"] == pytest.approx(1)
