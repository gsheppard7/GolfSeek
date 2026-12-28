"""Per-course, per-golfer saved best hole strategies (local JSON)."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from golfseek.profiles import sanitize_profile_id


def _strategies_path(root: Path, course_id: str, player_id: str = "default") -> Path:
    safe_course = sanitize_profile_id(course_id)
    safe_player = sanitize_profile_id(player_id)
    directory = root / "data" / "local" / "saved-strategies"
    directory.mkdir(parents=True, exist_ok=True)
    return directory / f"{safe_course}__{safe_player}.json"


def _read_raw(path: Path, course_id: str, player_id: str) -> dict[str, Any]:
    if not path.is_file():
        return {
            "course_id": course_id,
            "player_id": player_id,
            "holes": {},
            "verified": False,
        }
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data.get("holes"), dict):
            data["holes"] = {}
        return data
    except (OSError, json.JSONDecodeError):
        return {
            "course_id": course_id,
            "player_id": player_id,
            "holes": {},
            "verified": False,
        }


def _opt_num(value: Any, lo: float = 1.0, hi: float = 20.0) -> float | None:
    if value is None:
        return None
    val = float(value)
    if not math.isfinite(val) or not lo <= val <= hi:
        return None
    return round(val, 3)


def _opt_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        iv = int(value)
    except (TypeError, ValueError):
        return None
    return iv if iv >= 0 else None


def load_saved_strategies(root: Path, course_id: str, player_id: str = "default") -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    path = _strategies_path(root, course_id, safe_player)
    data = _read_raw(path, course_id, safe_player)
    holes_map = data.get("holes") or {}
    saved_list = sorted(
        (v for v in holes_map.values() if isinstance(v, dict) and v.get("hole")),
        key=lambda item: int(item["hole"]),
    )

    def _sum_field(key: str) -> float | None:
        vals = [
            float(item[key])
            for item in saved_list
            if isinstance(item.get(key), (int, float)) and math.isfinite(float(item[key]))
        ]
        return round(sum(vals), 2) if vals else None

    total_expected = _sum_field("expected_strokes")
    total_par = sum(int(item["par"]) for item in saved_list if isinstance(item.get("par"), int))
    return {
        "course_id": course_id,
        "player_id": safe_player,
        "holes": {str(item["hole"]): item for item in saved_list},
        "saved_count": len(saved_list),
        "saved_best_sum": _sum_field("best_score"),
        "saved_p25_sum": _sum_field("p25_score"),
        "saved_expected_sum": total_expected,
        "saved_p75_sum": _sum_field("p75_score"),
        "saved_worst_sum": _sum_field("worst_score"),
        "saved_par_sum": total_par if saved_list else None,
        "saved_over_par": round(total_expected - total_par, 2) if (total_expected is not None and total_par) else None,
        "verified": False,
    }


def save_hole_strategy(root: Path, course_id: str, body: dict[str, Any]) -> dict[str, Any]:
    player_id = sanitize_profile_id(str(body.get("player_id") or "default"))
    hole = int(body["hole"])
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")
    shot_clubs_raw = body.get("shot_clubs") or []
    if not isinstance(shot_clubs_raw, list):
        raise ValueError("shot_clubs must be a list of club IDs.")
    shot_clubs = [str(c).strip() if c else "" for c in shot_clubs_raw[:6]]
    expected = body.get("expected_strokes")
    if expected is not None:
        expected = float(expected)
        if not math.isfinite(expected) or not 1.0 <= expected <= 15.0:
            raise ValueError("expected_strokes must be between 1 and 15.")
        expected = round(expected, 3)
    ideal = _opt_num(body.get("ideal_score"), 1.0, 15.0)
    best_score = _opt_num(body.get("best_score"), 1.0, 15.0)
    p25_score = _opt_num(body.get("p25_score"), 1.0, 15.0)
    p75_score = _opt_num(body.get("p75_score"), 1.0, 20.0)
    worst_score = _opt_num(body.get("worst_score"), 1.0, 20.0)
    entry: dict[str, Any] = {
        "hole": hole,
        "par": int(body["par"]) if body.get("par") is not None else None,
        "label": str(body.get("label") or f"Hole {hole} plan").strip()[:80],
        "source": str(body.get("source") or "custom").strip()[:24],
        "shot_clubs": shot_clubs,
        "aim_mode": "pin" if body.get("aim_mode") == "pin" else "fairway",
        "best_score": best_score if best_score is not None else ideal,
        "p25_score": p25_score,
        "expected_strokes": expected,
        "p75_score": p75_score,
        "worst_score": worst_score,
        "ideal_score": ideal,
        "trial_count": _opt_int(body.get("trial_count")),
        "fairway_rate": _opt_rate(body.get("fairway_rate")),
        "water_rate": _opt_rate(body.get("water_rate")),
        "penalty_rate": _opt_rate(body.get("penalty_rate")),
        "wind_speed_m_s": float(body.get("wind_speed_m_s") or 0.0),
        "wind_from_deg": float(body.get("wind_from_deg") or 0.0),
        "note": str(body.get("note") or "").strip()[:240],
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    path = _strategies_path(root, course_id, player_id)
    data = _read_raw(path, course_id, player_id)
    data.setdefault("holes", {})[str(hole)] = entry
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return load_saved_strategies(root, course_id, player_id)


def delete_hole_strategy(root: Path, course_id: str, hole: int, player_id: str = "default") -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")
    path = _strategies_path(root, course_id, safe_player)
    data = _read_raw(path, course_id, safe_player)
    data.setdefault("holes", {}).pop(str(hole), None)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return load_saved_strategies(root, course_id, safe_player)


def _opt_rate(value: Any) -> float | None:
    if value is None:
        return None
    val = float(value)
    if not math.isfinite(val):
        return None
    return round(min(1.0, max(0.0, val)), 4)
