"""On-course caddie advisor & shot-logging calibration tests."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from golfseek.ballistics import YARD_M
from golfseek.shot_log import (
    append_shot_log,
    apply_calibration,
    clear_shot_log,
    get_shot_log,
    undo_last_shot,
)


def _seed_profile(tmp_root: Path, player_id: str = "tester") -> Path:
    players = tmp_root / "players"
    players.mkdir(parents=True, exist_ok=True)
    profile = {
        "id": player_id,
        "name": "Test Golfer",
        "handicap": 12.0,
        "handedness": "right",
        "skill_level": "mid",
        "miss": {"lateral_bias_yd": 0.0, "distance_bias_yd": 0.0, "execution_rate": 0.7},
        "clubs": [
            {
                "id": "driver",
                "name": "Driver",
                "typical_carry_yd": 250.0,
                "typical_total_yd": 270.0,
                "max_carry_yd": 275.0,
                "max_total_yd": 295.0,
                "carry_std_yd": 12.0,
                "lateral_std_yd": 18.0,
                "mishit_probability": 0.12,
                "flight": "full",
            },
            {
                "id": "iron7",
                "name": "7-iron",
                "typical_carry_yd": 155.0,
                "typical_total_yd": 162.0,
                "max_carry_yd": 168.0,
                "max_total_yd": 175.0,
                "carry_std_yd": 8.0,
                "lateral_std_yd": 10.0,
                "mishit_probability": 0.08,
                "flight": "full",
            },
        ],
    }
    path = players / f"{player_id}.json"
    path.write_text(json.dumps(profile, indent=2), encoding="utf-8")
    return path


def test_shot_log_requires_threshold_and_applies_damped_calibration(tmp_path: Path):
    profile_path = _seed_profile(tmp_path)
    # 2 clean shots should not yet trigger calibration
    for dist in (176.0, 178.0):
        res = append_shot_log(
            tmp_path,
            "test-course",
            {
                "player_id": "tester",
                "hole": 10,
                "club_id": "iron7",
                "club_name": "7-iron",
                "start_lie": "fairway",
                "end_lie": "green",
                "distance_yd": dist,
            },
        )
    assert res["count"] == 2
    assert res["calibration"]["has_suggestions"] is False
    # 1 mishit should be ignored for typical carry calibration
    append_shot_log(
        tmp_path,
        "test-course",
        {
            "player_id": "tester",
            "hole": 11,
            "club_id": "iron7",
            "club_name": "7-iron",
            "start_lie": "rough",
            "end_lie": "rough",
            "distance_yd": 80.0,
            "mishit": True,
        },
    )
    # 3rd clean shot unlocks suggestion
    res3 = append_shot_log(
        tmp_path,
        "test-course",
        {
            "player_id": "tester",
            "hole": 12,
            "club_id": "iron7",
            "club_name": "7-iron",
            "start_lie": "fairway",
            "end_lie": "green",
            "distance_yd": 180.0,
        },
    )
    assert res3["calibration"]["has_suggestions"] is True
    i7 = next(c for c in res3["calibration"]["clubs"] if c["club_id"] == "iron7")
    assert i7["clean_shots"] == 3
    assert i7["observed_median_total_yd"] == 178.0
    # Damped blend: moves up from 162 toward 178, without jumping all the way
    assert 162.0 < i7["suggested_total_yd"] < 178.0
    assert i7["suggested_carry_yd"] > 155.0

    # Profile file is untouched until explicit apply
    before = json.loads(profile_path.read_text(encoding="utf-8"))
    assert before["clubs"][1]["typical_carry_yd"] == 155.0

    applied = apply_calibration(tmp_path, "test-course", "tester")
    assert applied["applied"] is True
    after = json.loads(profile_path.read_text(encoding="utf-8"))
    assert after["clubs"][1]["typical_carry_yd"] == i7["suggested_carry_yd"]

    # Undo and clear work cleanly
    undone = undo_last_shot(tmp_path, "test-course", "tester")
    assert undone["count"] == 3
    cleared = clear_shot_log(tmp_path, "test-course", "tester")
    assert cleared["count"] == 0


def test_shot_log_computes_distance_and_signed_lateral_miss(tmp_path: Path):
    _seed_profile(tmp_path)
    # Shooting due east 150 yd, ending 10 yd right (south) of the target line
    res = append_shot_log(
        tmp_path,
        "test-course",
        {
            "player_id": "tester",
            "hole": 1,
            "club_id": "iron7",
            "club_name": "7-iron",
            "start_easting": 100.0,
            "start_northing": 200.0,
            "target_easting": 100.0 + 150.0 * YARD_M,
            "target_northing": 200.0,
            "end_easting": 100.0 + 150.0 * YARD_M,
            "end_northing": 200.0 - 10.0 * YARD_M,
            "start_lie": "fairway",
            "end_lie": "rough",
        },
    )
    logged = res["logged"]
    assert logged["distance_yd"] == pytest.approx(150.3, abs=0.2)
    assert logged["lateral_miss_yd"] == pytest.approx(10.0, abs=0.2)
    assert get_shot_log(tmp_path, "test-course", "tester")["count"] == 1


def test_sand_ridge_caddie_live_tee_and_distance_modes():
    root = Path(__file__).resolve().parents[1]
    if not (root / "data" / "processed" / "sand-ridge" / "manifest.json").is_file():
        pytest.skip("Sand Ridge processed package not available.")
    from golfseek.caddie_live import advise_shot
    from golfseek.play_server import CourseRuntime

    rt = CourseRuntime(root, "sand-ridge")
    tee_advice = advise_shot(rt, {"hole": 10, "location_mode": "tee"})
    assert tee_advice["lie"] == "tee"
    assert tee_advice["headline"]
    assert tee_advice["aim_text"]
    assert tee_advice["why"]
    assert tee_advice["avoid"]
    assert tee_advice["best_case"]
    assert tee_advice["optimal"]["ideal_shot"] is not None

    approach = advise_shot(rt, {"hole": 10, "location_mode": "distance", "lie": "fairway", "distance_yd": 155})
    assert approach["lie"] == "fairway"
    assert 140 <= approach["distance_yd"] <= 170
    assert approach["headline"]
    assert approach["best_case"]
    assert approach["plan_b"] is not None
    assert approach["plan_b"]["ideal_shot"] is not None
    assert approach["plan_b"]["ideal_shot"]["trajectory"]
    assert approach["plan_b"]["why"]
    assert approach["plan_b"]["avoid"]
    assert approach["plan_b"]["best_case"]


def test_picked_lie_reaches_the_full_simulation(monkeypatch):
    root = Path(__file__).resolve().parents[1]
    if not (root / "data" / "processed" / "sand-ridge" / "manifest.json").is_file():
        pytest.skip("Sand Ridge processed package not available.")
    from golfseek import shot_browser
    from golfseek.caddie_live import advise_shot
    from golfseek.play_server import CourseRuntime

    rt = CourseRuntime(root, "sand-ridge")
    lies = []
    sample = shot_browser._sample_cloud

    def spy(runtime, body, **kw):
        lies.append(body.get("lie_override"))
        return sample(runtime, body, **kw)

    monkeypatch.setattr(shot_browser, "_sample_cloud", spy)
    spot = {"hole": 10, "location_mode": "distance", "distance_yd": 150}
    fairway = advise_shot(rt, {**spot, "lie": "fairway"})
    here = {"hole": 10, "location_mode": "map", "easting": fairway["start"]["easting"], "northing": fairway["start"]["northing"]}
    lies.clear()
    bunker = advise_shot(rt, {**here, "lie": "bunker"})
    assert bunker["lie"] == "bunker"
    assert set(lies) == {"bunker"}
    # Sand costs ball speed, so the same spot takes more club.
    assert bunker["optimal"]["typical_carry_yd"] > fairway["optimal"]["typical_carry_yd"]
