"""Local on-course shot logging and explicit profile calibration.

Real shots recorded by a golfer during play are appended as JSONL under
``data/logs/on_course_shots/<course_id>/<player_id>.jsonl``. Statistics and
calibration suggestions are computed strictly from logged shots and are only
written into ``players/<id>.json`` when the golfer explicitly applies them.
"""

from __future__ import annotations

import copy
import json
import math
import time
from pathlib import Path
from typing import Any

import numpy as np

from golfseek.ballistics import YARD_M
from golfseek.profiles import load_profile, sanitize_profile_id, save_profile

VALID_LIES = {"tee", "fairway", "rough", "deep_rough", "bunker", "green", "water", "wetland", "wetlands", "unknown"}
CLEAN_SWING_MIN_YD = 20.0
MIN_CLUB_SHOTS_FOR_CALIBRATION = 3
MIN_TOTAL_SHOTS_FOR_BIAS = 5


def _log_path(root: Path, course_id: str, player_id: str) -> Path:
    safe_course = sanitize_profile_id(course_id)
    safe_player = sanitize_profile_id(player_id)
    directory = root / "data" / "logs" / "on_course_shots" / safe_course
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{safe_player}.jsonl"
    if path.resolve().parent != directory.resolve():
        raise ValueError("Invalid shot log path.")
    return path


def _read_entries(root: Path, course_id: str, player_id: str) -> list[dict[str, Any]]:
    path = _log_path(root, course_id, player_id)
    if not path.is_file():
        return []
    entries: list[dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        raw = raw.strip()
        if not raw:
            continue
        try:
            item = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict):
            entries.append(item)
    return entries


def _write_entries(root: Path, course_id: str, player_id: str, entries: list[dict[str, Any]]) -> None:
    path = _log_path(root, course_id, player_id)
    if not entries:
        if path.is_file():
            path.unlink()
        return
    content = "\n".join(json.dumps(item, separators=(",", ":")) for item in entries) + "\n"
    path.write_text(content, encoding="utf-8")


def _signed_lateral_yd(
    start: tuple[float, float],
    target: tuple[float, float],
    end: tuple[float, float],
) -> float | None:
    dx = target[0] - start[0]
    dy = target[1] - start[1]
    length = math.hypot(dx, dy)
    if length < 1.0:
        return None
    # Right-hand unit normal to (dx, dy) in easting/northing coordinates.
    right_x = dy / length
    right_y = -dx / length
    rel_x = end[0] - start[0]
    rel_y = end[1] - start[1]
    return round((rel_x * right_x + rel_y * right_y) / YARD_M, 1)


def _opt_float(value: Any) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    num = float(value)
    return num if math.isfinite(num) else None


def append_shot_log(root: Path, course_id: str, body: dict[str, Any]) -> dict[str, Any]:
    player_id = sanitize_profile_id(str(body.get("player_id") or "default"))
    hole = int(body.get("hole") or 1)
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")
    club_id = str(body.get("club_id") or "").strip()
    if not club_id:
        raise ValueError("club_id is required to log a shot.")
    club_name = str(body.get("club_name") or club_id).strip()
    start_lie = str(body.get("start_lie") or "fairway").strip().lower()
    end_lie = str(body.get("end_lie") or "unknown").strip().lower()
    if start_lie not in VALID_LIES:
        start_lie = "unknown"
    if end_lie not in VALID_LIES:
        end_lie = "unknown"

    se = _opt_float(body.get("start_easting"))
    sn = _opt_float(body.get("start_northing"))
    ee = _opt_float(body.get("end_easting"))
    en = _opt_float(body.get("end_northing"))
    te = _opt_float(body.get("target_easting"))
    tn = _opt_float(body.get("target_northing"))

    computed_dist_yd: float | None = None
    if se is not None and sn is not None and ee is not None and en is not None:
        computed_dist_yd = round(math.dist((se, sn), (ee, en)) / YARD_M, 1)

    entered_dist_yd = _opt_float(body.get("distance_yd"))
    distance_yd = computed_dist_yd if computed_dist_yd is not None else entered_dist_yd
    if distance_yd is not None and not 0.0 <= distance_yd <= 500.0:
        raise ValueError("distance_yd must be between 0 and 500.")

    lateral_miss_yd = _opt_float(body.get("lateral_miss_yd"))
    if lateral_miss_yd is None and se is not None and sn is not None and ee is not None and en is not None and te is not None and tn is not None:
        lateral_miss_yd = _signed_lateral_yd((se, sn), (te, tn), (ee, en))

    entry: dict[str, Any] = {
        "ts": round(time.time(), 3),
        "course_id": course_id,
        "player_id": player_id,
        "hole": hole,
        "shot_number": int(body.get("shot_number") or 1),
        "club_id": club_id,
        "club_name": club_name,
        "planned_club_id": str(body.get("planned_club_id") or club_id).strip(),
        "followed_caddie": bool(body.get("followed_caddie", True)),
        "start_lie": start_lie,
        "end_lie": end_lie,
        "start_easting": se,
        "start_northing": sn,
        "end_easting": ee,
        "end_northing": en,
        "target_easting": te,
        "target_northing": tn,
        "distance_yd": distance_yd,
        "lateral_miss_yd": lateral_miss_yd,
        "expected_strokes": _opt_float(body.get("expected_strokes")),
        "mishit": bool(body.get("mishit", False)),
        "is_partial": bool(body.get("is_partial", False)),
        "note": str(body.get("note") or "")[:240],
        "source": "on_course_user_log",
    }
    path = _log_path(root, course_id, player_id)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, separators=(",", ":")) + "\n")

    profile = load_profile(root, player_id)
    entries = _read_entries(root, course_id, player_id)
    return {
        "logged": entry,
        "count": len(entries),
        "calibration": compute_calibration(entries, profile),
    }


def get_shot_log(root: Path, course_id: str, player_id: str = "default", *, limit: int = 30) -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    entries = _read_entries(root, course_id, safe_player)
    profile = load_profile(root, safe_player)
    recent = entries[-max(1, min(limit, 200)) :][::-1]
    return {
        "course_id": course_id,
        "player_id": safe_player,
        "count": len(entries),
        "recent": recent,
        "calibration": compute_calibration(entries, profile),
    }


def undo_last_shot(root: Path, course_id: str, player_id: str = "default") -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    entries = _read_entries(root, course_id, safe_player)
    removed = entries.pop() if entries else None
    _write_entries(root, course_id, safe_player, entries)
    profile = load_profile(root, safe_player)
    return {
        "removed": removed,
        "count": len(entries),
        "recent": entries[-30:][::-1],
        "calibration": compute_calibration(entries, profile),
    }


def clear_shot_log(root: Path, course_id: str, player_id: str = "default") -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    _write_entries(root, course_id, safe_player, [])
    profile = load_profile(root, safe_player)
    return {
        "count": 0,
        "recent": [],
        "calibration": compute_calibration([], profile),
    }


def compute_calibration(entries: list[dict[str, Any]], profile: dict[str, Any]) -> dict[str, Any]:
    """Compare real logged shots against the golfer's current profile.

    Uses conservative damped blending (``alpha = min(0.5, n / (n + 6))``) so a
    handful of shots gently nudges estimates instead of whipsawing yardages.
    """
    club_map = {str(c.get("id")): c for c in (profile.get("clubs") or []) if c.get("id")}
    by_club: dict[str, list[dict[str, Any]]] = {}
    lateral_samples: list[float] = []
    followed_count = 0
    penalty_count = 0

    for entry in entries:
        if entry.get("followed_caddie"):
            followed_count += 1
        if entry.get("end_lie") in {"water", "wetland", "wetlands"}:
            penalty_count += 1
        lat = entry.get("lateral_miss_yd")
        if isinstance(lat, (int, float)) and math.isfinite(lat) and abs(lat) <= 100.0 and not entry.get("mishit"):
            lateral_samples.append(float(lat))
        cid = str(entry.get("club_id") or "")
        if cid not in club_map:
            continue
        by_club.setdefault(cid, []).append(entry)

    club_suggestions: list[dict[str, Any]] = []
    for cid, rows in sorted(by_club.items()):
        club = club_map[cid]
        if club.get("flight") == "not_modeled":
            continue
        clean_dists = [
            float(r["distance_yd"])
            for r in rows
            if isinstance(r.get("distance_yd"), (int, float))
            and math.isfinite(r["distance_yd"])
            and float(r["distance_yd"]) >= CLEAN_SWING_MIN_YD
            and not r.get("mishit")
            and not r.get("is_partial")
            and r.get("end_lie") not in {"water", "wetland", "wetlands"}
        ]
        if not clean_dists:
            continue
        n = len(clean_dists)
        observed_total = float(np.median(clean_dists))
        current_total = club.get("typical_total_yd")
        current_carry = club.get("typical_carry_yd")
        if current_carry is None:
            continue
        current_total_f = float(current_total) if current_total is not None else float(current_carry) * 1.04
        ratio = float(current_carry) / max(current_total_f, 1.0)
        # Convert observed total distance into implied carry using the club's current carry/total ratio.
        implied_carry = observed_total * ratio
        alpha = min(0.5, n / (n + 6.0))
        suggested_carry = round(float(current_carry) + alpha * (implied_carry - float(current_carry)), 1)
        suggested_total = round(float(current_total_f) + alpha * (observed_total - float(current_total_f)), 1)
        suggested_std = None
        if n >= 4:
            emp_std = float(np.std(clean_dists, ddof=1))
            cur_std = float(club.get("carry_std_yd") or 10.0)
            suggested_std = round(max(2.0, min(40.0, cur_std + alpha * (emp_std - cur_std))), 1)
        ready = n >= MIN_CLUB_SHOTS_FOR_CALIBRATION
        club_suggestions.append(
            {
                "club_id": cid,
                "club_name": club.get("name") or cid,
                "shots_logged": len(rows),
                "clean_shots": n,
                "observed_median_total_yd": round(observed_total, 1),
                "current_carry_yd": round(float(current_carry), 1),
                "current_total_yd": round(float(current_total_f), 1),
                "suggested_carry_yd": suggested_carry if ready else round(float(current_carry), 1),
                "suggested_total_yd": suggested_total if ready else round(float(current_total_f), 1),
                "delta_carry_yd": round((suggested_carry - float(current_carry)) if ready else 0.0, 1),
                "suggested_carry_std_yd": suggested_std if ready else None,
                "ready": ready,
            }
        )

    miss = profile.get("miss") if isinstance(profile.get("miss"), dict) else {}
    cur_lat = float(miss.get("lateral_bias_yd") or 0.0)
    bias_ready = len(lateral_samples) >= MIN_TOTAL_SHOTS_FOR_BIAS
    suggested_lat = cur_lat
    if bias_ready:
        emp_lat = float(np.median(lateral_samples))
        alpha_lat = min(0.5, len(lateral_samples) / (len(lateral_samples) + 8.0))
        suggested_lat = round(max(-40.0, min(40.0, cur_lat + alpha_lat * (emp_lat - cur_lat))), 1)

    has_changes = bias_ready and abs(suggested_lat - cur_lat) >= 0.5
    if any(s["ready"] and abs(s["delta_carry_yd"]) >= 0.5 for s in club_suggestions):
        has_changes = True

    return {
        "total_shots": len(entries),
        "followed_caddie_count": followed_count,
        "penalty_count": penalty_count,
        "lateral_samples": len(lateral_samples),
        "current_lateral_bias_yd": round(cur_lat, 1),
        "suggested_lateral_bias_yd": suggested_lat,
        "bias_ready": bias_ready,
        "clubs": club_suggestions,
        "has_suggestions": has_changes,
        "min_club_shots": MIN_CLUB_SHOTS_FOR_CALIBRATION,
        "min_bias_shots": MIN_TOTAL_SHOTS_FOR_BIAS,
        "note": (
            "Ready to apply conservative adjustments to your golfer profile."
            if has_changes
            else f"Log {MIN_CLUB_SHOTS_FOR_CALIBRATION}+ clean full shots per club to calibrate distances."
        ),
    }


def apply_calibration(root: Path, course_id: str, player_id: str = "default") -> dict[str, Any]:
    safe_player = sanitize_profile_id(player_id)
    entries = _read_entries(root, course_id, safe_player)
    profile = load_profile(root, safe_player)
    cal = compute_calibration(entries, profile)
    if not cal["has_suggestions"]:
        return {"applied": False, "calibration": cal, "profile": profile}

    updated_clubs = copy.deepcopy(profile.get("clubs") or [])
    by_id = {s["club_id"]: s for s in cal["clubs"] if s["ready"]}
    for club in updated_clubs:
        sug = by_id.get(club.get("id"))
        if not sug:
            continue
        club["typical_carry_yd"] = sug["suggested_carry_yd"]
        club["typical_total_yd"] = max(sug["suggested_total_yd"], sug["suggested_carry_yd"])
        if club.get("max_carry_yd") is not None:
            club["max_carry_yd"] = max(float(club["max_carry_yd"]), float(club["typical_carry_yd"]))
        if club.get("max_total_yd") is not None:
            club["max_total_yd"] = max(float(club["max_total_yd"]), float(club["typical_total_yd"]))
        if sug.get("suggested_carry_std_yd") is not None:
            club["carry_std_yd"] = sug["suggested_carry_std_yd"]

    miss = dict(profile.get("miss") or {})
    if cal["bias_ready"]:
        miss["lateral_bias_yd"] = cal["suggested_lateral_bias_yd"]

    saved = save_profile(
        root,
        {
            "id": safe_player,
            "name": profile.get("name"),
            "handicap": profile.get("handicap"),
            "handedness": profile.get("handedness"),
            "skill_level": profile.get("skill_level"),
            "miss": miss,
            "clubs": updated_clubs,
        },
    )
    refreshed = compute_calibration(entries, saved)
    return {"applied": True, "calibration": refreshed, "profile": saved}
