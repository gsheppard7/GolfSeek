"""Tests for golfer profiles, saved hole strategies, unified hole planner, and club browser."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from golfseek.play_server import make_handler
from golfseek.profiles import delete_profile, list_profiles, load_profile, sanitize_profile_id, save_profile
from golfseek.saved_strategies import delete_hole_strategy, load_saved_strategies, save_hole_strategy


def _seed_players(tmp_path: Path) -> None:
    players = tmp_path / "players"
    players.mkdir(parents=True, exist_ok=True)
    default = {
        "id": "default",
        "name": "Default golfer",
        "handicap": 10,
        "handedness": "right",
        "verified": False,
        "miss": {"lateral_bias_yd": 0.0, "distance_bias_yd": 0.0, "execution_rate": 0.7},
        "clubs": [
            {
                "id": "driver",
                "name": "Driver",
                "typical_carry_yd": 280.0,
                "typical_total_yd": 296.0,
                "max_carry_yd": 300.0,
                "max_total_yd": 317.0,
                "carry_std_yd": 12.0,
                "lateral_std_yd": 16.0,
                "launch_angle_deg": 12,
                "spin_rpm": 2600,
                "mishit_probability": 0.08,
            },
            {
                "id": "iron7",
                "name": "7-iron",
                "typical_carry_yd": 175.0,
                "typical_total_yd": 183.0,
                "max_carry_yd": 180.0,
                "max_total_yd": 189.0,
                "carry_std_yd": 6.0,
                "lateral_std_yd": 8.0,
                "launch_angle_deg": 19,
                "spin_rpm": 6400,
                "mishit_probability": 0.06,
            },
            {
                "id": "putter",
                "name": "Putter",
                "typical_carry_yd": None,
                "typical_total_yd": None,
                "max_carry_yd": None,
                "max_total_yd": None,
                "flight": "not_modeled",
            },
        ],
    }
    (players / "default.json").write_text(json.dumps(default, indent=2), encoding="utf-8")


def test_profile_crud_and_scaling(tmp_path: Path):
    _seed_players(tmp_path)
    created = save_profile(
        tmp_path,
        {
            "name": "Weekend Mid HCP",
            "copy_from": "default",
            "scale_driver_carry_yd": 224,
            "skill_level": "high",
            "apply_skill_preset": True,
            "handicap": 18,
            "handedness": "left",
        },
    )
    assert created["id"] == "weekend-mid-hcp"
    assert created["handedness"] == "left"
    assert created["verified"] is False
    driver = next(c for c in created["clubs"] if c["id"] == "driver")
    iron7 = next(c for c in created["clubs"] if c["id"] == "iron7")
    assert driver["typical_carry_yd"] == pytest.approx(224.0, abs=0.2)
    assert iron7["typical_carry_yd"] == pytest.approx(140.0, abs=0.2)
    assert created["miss"]["execution_rate"] == pytest.approx(0.55)

    listing = list_profiles(tmp_path)
    assert [p["id"] for p in listing["profiles"]] == ["default", "weekend-mid-hcp"]

    loaded = load_profile(tmp_path, "weekend-mid-hcp")
    assert loaded["name"] == "Weekend Mid HCP"

    with pytest.raises(ValueError):
        delete_profile(tmp_path, "default")

    delete_profile(tmp_path, "weekend-mid-hcp")
    assert [p["id"] for p in list_profiles(tmp_path)["profiles"]] == ["default"]


def test_sanitize_profile_id_blocks_traversal():
    assert sanitize_profile_id("My Golfer! 2") == "my-golfer-2"
    with pytest.raises(ValueError):
        sanitize_profile_id("!!!")


def test_saved_strategies_roundtrip(tmp_path: Path):
    empty = load_saved_strategies(tmp_path, "sand-ridge", "default")
    assert empty["saved_count"] == 0

    after_save = save_hole_strategy(
        tmp_path,
        "sand-ridge",
        {
            "player_id": "default",
            "hole": 10,
            "par": 4,
            "label": "Plan A: Driver",
            "source": "plan_a",
            "shot_clubs": ["driver"],
            "aim_mode": "fairway",
            "best_score": 3,
            "p25_score": 4,
            "expected_strokes": 4.25,
            "p75_score": 5,
            "worst_score": 6,
            "ideal_score": 3,
            "trial_count": 24,
        },
    )
    assert after_save["saved_count"] == 1
    assert after_save["holes"]["10"]["expected_strokes"] == pytest.approx(4.25)
    assert after_save["saved_best_sum"] == pytest.approx(3.0)
    assert after_save["saved_p25_sum"] == pytest.approx(4.0)
    assert after_save["saved_expected_sum"] == pytest.approx(4.25)
    assert after_save["saved_p75_sum"] == pytest.approx(5.0)
    assert after_save["saved_worst_sum"] == pytest.approx(6.0)
    assert after_save["saved_over_par"] == pytest.approx(0.25)

    after_del = delete_hole_strategy(tmp_path, "sand-ridge", 10, "default")
    assert after_del["saved_count"] == 0


def test_profiles_and_saved_strategies_http(tmp_path: Path):
    from http.server import ThreadingHTTPServer
    from types import SimpleNamespace

    _seed_players(tmp_path)

    class _Grid:
        width = 4
        height = 3
        spacing_x = 1.0

    runtime = SimpleNamespace(root=tmp_path, course_id="demo", grid=_Grid())
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(runtime))  # type: ignore[arg-type]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]

    def req(path: str, method: str = "GET", payload: dict | None = None):
        data = json.dumps(payload).encode() if payload is not None else None
        r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method)
        if data is not None:
            r.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(r, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode())

    try:
        status, listed = req("/api/profiles")
        assert status == 200
        assert listed["profiles"][0]["id"] == "default"

        status, created = req("/api/profiles", "POST", {"name": "Scratch Test", "scale_driver_carry_yd": 300})
        assert status == 200
        assert created["id"] == "scratch-test"

        status, saved = req(
            "/api/saved-strategies",
            "POST",
            {"player_id": "scratch-test", "hole": 1, "par": 4, "shot_clubs": ["driver"], "expected_strokes": 3.8},
        )
        assert status == 200
        assert saved["saved_count"] == 1

        status, cleared = req("/api/saved-strategies/1?player_id=scratch-test", "DELETE")
        assert status == 200
        assert cleared["saved_count"] == 0

        status, after_del = req("/api/profiles/scratch-test", "DELETE")
        assert status == 200
        assert after_del["deleted"] == "scratch-test"
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def test_sand_ridge_hole_planner_and_browser_integration():
    root = Path(__file__).resolve().parents[1]
    if not (root / "data" / "processed" / "sand-ridge" / "manifest.json").is_file():
        pytest.skip("Sand Ridge processed package not available.")
    from golfseek.hole_planner import plan_hole, round_projection
    from golfseek.play_server import CourseRuntime
    from golfseek.shot_browser import browse_clubs

    rt = CourseRuntime(root, "sand-ridge")
    res = plan_hole(
        rt,
        {
            "hole": 10,
            "count": 8,
            "seed": 7,
            "plan_a": {"shot_clubs": ["driver"]},
            "plan_b": {"shot_clubs": ["iron5"]},
        },
    )
    assert len(res["plans"]) == 2
    assert res["recommended"]["key"] in ("plan_a", "plan_b")
    for p in res["plans"]:
        stats = p["stats"]
        assert "best" in stats
        assert "p25" in stats
        assert "p75" in stats
        assert "worst" in stats
        if stats["best"] is not None and stats["worst"] is not None:
            assert stats["best"] <= stats["p25"] <= stats["p75"] <= stats["worst"]
            if res["par"] is not None:
                assert stats["worst"] <= res["par"] + 2
    assert res["target_zones"]["zones"]

    tee = rt.tee_points()[10]
    br = browse_clubs(rt, {"hole": 10, "easting": tee["easting"], "northing": tee["northing"]})
    assert len(br["clubs"]) >= 5
    assert br["optimal"]["optimal"] is True

    rp = round_projection(rt, {"wind_speed_m_s": 0, "wind_from_deg": 0})
    assert rp["summary"]["mapped_holes"] == 18
    assert rp["summary"]["optimal_round_total"] is not None
    assert rp["summary"]["best_round_total"] <= rp["summary"]["p25_round_total"]
    assert rp["summary"]["p25_round_total"] <= rp["summary"]["p75_round_total"] <= rp["summary"]["worst_round_total"]


def test_optimal_zones_sand_ridge():
    root = Path(__file__).resolve().parents[1]
    if not (root / "data" / "processed" / "sand-ridge" / "manifest.json").is_file():
        pytest.skip("Sand Ridge processed package not available.")
    from golfseek.optimal_zones import all_holes_optimal_summary, optimal_hole_zones, optimal_shot_zone, plan_target_zones
    from golfseek.play_server import CourseRuntime

    rt = CourseRuntime(root, "sand-ridge")
    summary = all_holes_optimal_summary(rt, "default")
    assert summary["best_possible_total"] is not None
    assert summary["total_par"] == 72

    # Hole 1: driver vs 3-wood produce distinct shaded landing areas and aiming points!
    pz = plan_target_zones(rt, 1, club_a="driver", club_b="wood3")
    plan_zones = [z for z in pz["zones"] if z["kind"] == "club_plan"]
    assert len(plan_zones) == 2
    assert plan_zones[0]["aim_point_xz"] != plan_zones[1]["aim_point_xz"]
    assert plan_zones[0]["target_surface"] == "green"
    assert plan_zones[1]["target_surface"] == "fairway"

    # Hole 1 is a drivable par 4 for the 280–300 yd default golfer.
    h1 = summary["holes"]["1"]
    kinds1 = {z["kind"] for z in h1["zones"]}
    assert "tee" in kinds1
    assert "approach" in kinds1
    assert "go_for_it" in kinds1
    assert h1["drivable"] is True
    assert h1["optimal_score"] == 2

    # Par 5 hole 3 has BOTH optimal go-for-it AND optimal 10-yd fairway layup.
    h3 = summary["holes"]["3"]
    kinds3 = {z["kind"] for z in h3["zones"]}
    assert "tee" in kinds3
    assert "layup" in kinds3
    assert "go_for_it" in kinds3
    assert "approach" in kinds3

    # Par 3 hole 4 has 10–15 ft approach pin zone.
    h4 = optimal_hole_zones(rt, 4, player_id="default")
    assert any(z["kind"] == "approach" and z["radius_ft"] == [10.0, 15.0] for z in h4["zones"])

    # Single-shot zone from tee on hole 10.
    tee10 = rt.tee_points()[10]
    from golfseek.shot_api import _pin_xy

    pin10 = _pin_xy(rt, 10)
    assert pin10 is not None
    sz = optimal_shot_zone(rt, 10, (tee10["easting"], tee10["northing"]), pin10, target_is_pin=True)
    assert len(sz["zones"]) >= 1

