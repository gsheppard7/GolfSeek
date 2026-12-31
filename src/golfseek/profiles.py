"""Local golfer profile storage (yards/tendencies per saved player).

Profiles live in ``players/<id>.json`` using the same schema as
``players/default.json`` so every simulator endpoint can accept ``player_id``
without duplicating club physics.
"""

from __future__ import annotations

import copy
import json
import math
import re
from pathlib import Path
from typing import Any

from golfseek.config import find_root

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")

DEFAULT_MISS: dict[str, float] = {
    "lateral_bias_yd": 0.0,
    "distance_bias_yd": 0.0,
    "execution_rate": 0.7,
}

SKILL_PRESETS: dict[str, dict[str, Any]] = {
    "scratch": {
        "label": "Scratch / Low",
        "execution_rate": 0.85,
        "spread_scale": 0.75,
        "mishit_scale": 0.5,
    },
    "mid": {
        "label": "Mid-handicap",
        "execution_rate": 0.7,
        "spread_scale": 1.0,
        "mishit_scale": 1.0,
    },
    "high": {
        "label": "High-handicap",
        "execution_rate": 0.55,
        "spread_scale": 1.35,
        "mishit_scale": 1.6,
    },
}


def sanitize_profile_id(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9_-]+", "-", raw.strip().lower()).strip("-_")
    slug = slug[:64]
    if not slug or not _ID_RE.match(slug):
        raise ValueError("Profile ID must use letters, numbers, hyphens, or underscores.")
    return slug


def _players_dir(root: Path | None = None) -> Path:
    return (root or find_root()) / "players"


def _profile_path(root: Path, player_id: str) -> Path:
    safe_id = sanitize_profile_id(player_id)
    path = _players_dir(root) / f"{safe_id}.json"
    if path.resolve().parent != _players_dir(root).resolve():
        raise ValueError("Invalid profile path.")
    return path


def _validate_number(value: Any, label: str, lo: float, hi: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{label} must be a number.")
    num = float(value)
    if not math.isfinite(num) or not lo <= num <= hi:
        raise ValueError(f"{label} must be between {lo} and {hi}.")
    return num


def _normalize_miss(raw: dict[str, Any] | None, fallback: dict[str, float] | None = None) -> dict[str, float]:
    base = dict(DEFAULT_MISS)
    if fallback:
        base.update({k: float(v) for k, v in fallback.items() if k in DEFAULT_MISS and v is not None})
    if not raw:
        return base
    if "lateral_bias_yd" in raw and raw["lateral_bias_yd"] is not None:
        base["lateral_bias_yd"] = _validate_number(raw["lateral_bias_yd"], "lateral_bias_yd", -60, 60)
    if "distance_bias_yd" in raw and raw["distance_bias_yd"] is not None:
        base["distance_bias_yd"] = _validate_number(raw["distance_bias_yd"], "distance_bias_yd", -60, 60)
    if "execution_rate" in raw and raw["execution_rate"] is not None:
        base["execution_rate"] = _validate_number(raw["execution_rate"], "execution_rate", 0.0, 1.0)
    return base


def _scale_clubs(
    clubs: list[dict[str, Any]],
    *,
    distance_scale: float = 1.0,
    spread_scale: float = 1.0,
    mishit_scale: float = 1.0,
) -> list[dict[str, Any]]:
    scaled: list[dict[str, Any]] = []
    for club in clubs:
        item = copy.deepcopy(club)
        if item.get("flight") == "not_modeled":
            scaled.append(item)
            continue
        for key in ("typical_carry_yd", "typical_total_yd", "max_carry_yd", "max_total_yd"):
            if item.get(key) is not None:
                item[key] = round(max(5.0, float(item[key]) * distance_scale), 1)
        # Keep typical <= max so ball speed solver stays valid.
        if item.get("typical_carry_yd") is not None and item.get("max_carry_yd") is not None:
            item["max_carry_yd"] = max(float(item["max_carry_yd"]), float(item["typical_carry_yd"]))
        if item.get("typical_total_yd") is not None and item.get("max_total_yd") is not None:
            item["max_total_yd"] = max(float(item["max_total_yd"]), float(item["typical_total_yd"]))
        for key in ("carry_std_yd", "lateral_std_yd"):
            if item.get(key) is not None:
                item[key] = round(max(1.0, float(item[key]) * spread_scale), 1)
        if item.get("mishit_probability") is not None:
            item["mishit_probability"] = round(min(0.8, max(0.0, float(item["mishit_probability"]) * mishit_scale)), 3)
        scaled.append(item)
    return scaled


def _driver_carry(profile: dict[str, Any]) -> float | None:
    for club in profile.get("clubs") or []:
        if club.get("id") == "driver" and club.get("typical_carry_yd") is not None:
            return float(club["typical_carry_yd"])
    return None


def summarize_profile(profile: dict[str, Any]) -> dict[str, Any]:
    clubs = profile.get("clubs") or []
    flight_count = sum(1 for c in clubs if c.get("flight") != "not_modeled" and c.get("typical_carry_yd"))
    return {
        "id": profile["id"],
        "name": profile.get("name") or profile["id"],
        "handicap": profile.get("handicap"),
        "handedness": profile.get("handedness") or "right",
        "skill_level": profile.get("skill_level") or "custom",
        "miss": _normalize_miss(profile.get("miss")),
        "driver_carry_yd": _driver_carry(profile),
        "club_count": flight_count,
        "verified": False,
    }


def load_profile(root: Path, player_id: str = "default") -> dict[str, Any]:
    path = _profile_path(root, player_id)
    if not path.is_file():
        raise ValueError(f"Profile '{player_id}' was not found.")
    data = json.loads(path.read_text(encoding="utf-8"))
    data["id"] = data.get("id") or sanitize_profile_id(player_id)
    data["miss"] = _normalize_miss(data.get("miss"))
    data["verified"] = False
    return data


def list_profiles(root: Path, *, include_clubs: bool = False) -> dict[str, Any]:
    directory = _players_dir(root)
    directory.mkdir(parents=True, exist_ok=True)
    profiles: list[dict[str, Any]] = []
    for path in sorted(directory.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        pid = data.get("id") or path.stem
        if not _ID_RE.match(str(pid)):
            continue
        data["id"] = pid
        summary = summarize_profile(data)
        if include_clubs:
            summary["clubs"] = data.get("clubs") or []
        profiles.append(summary)
    profiles.sort(key=lambda item: (item["id"] != "default", item["name"].lower()))
    return {
        "profiles": profiles,
        "skill_presets": SKILL_PRESETS,
        "verified": False,
    }


def save_profile(root: Path, body: dict[str, Any]) -> dict[str, Any]:
    raw_name = str(body.get("name") or "").strip()
    raw_id = str(body.get("id") or "").strip()
    if not raw_id:
        if not raw_name:
            raise ValueError("Provide a profile name.")
        player_id = sanitize_profile_id(raw_name)
    else:
        player_id = sanitize_profile_id(raw_id)

    target = _profile_path(root, player_id)
    copy_from = str(body.get("copy_from") or "").strip()
    if target.is_file() and not copy_from:
        base = load_profile(root, player_id)
    elif copy_from:
        base = load_profile(root, copy_from)
    else:
        base = load_profile(root, "default")

    name = raw_name or (base.get("name") if target.is_file() else player_id.replace("-", " ").title())
    handedness = str(body.get("handedness") or base.get("handedness") or "right")
    if handedness not in ("right", "left"):
        raise ValueError("handedness must be right or left.")
    handicap_raw = body.get("handicap", base.get("handicap"))
    handicap = None if handicap_raw in (None, "") else _validate_number(handicap_raw, "handicap", -10.0, 54.0)
    skill_level = str(body.get("skill_level") or base.get("skill_level") or "custom")
    if skill_level not in (*SKILL_PRESETS.keys(), "custom"):
        skill_level = "custom"

    # Build clubs from payload or copy/scale from base.
    clubs = body.get("clubs")
    if clubs is None:
        base_clubs = copy.deepcopy(base.get("clubs") or [])
        base_driver = _driver_carry(base) or 280.0
        target_driver = body.get("scale_driver_carry_yd")
        distance_scale = 1.0
        if target_driver is not None:
            td = _validate_number(target_driver, "scale_driver_carry_yd", 100.0, 380.0)
            distance_scale = td / base_driver
        preset = SKILL_PRESETS.get(skill_level) if body.get("apply_skill_preset") else None
        spread_scale = float(body.get("spread_scale") or (preset["spread_scale"] if preset else 1.0))
        mishit_scale = float(body.get("mishit_scale") or (preset["mishit_scale"] if preset else 1.0))
        clubs = _scale_clubs(
            base_clubs,
            distance_scale=distance_scale,
            spread_scale=spread_scale,
            mishit_scale=mishit_scale,
        )
    else:
        if not isinstance(clubs, list) or not clubs:
            raise ValueError("clubs must be a non-empty list.")
        normalized_clubs: list[dict[str, Any]] = []
        for entry in clubs:
            if not isinstance(entry, dict) or not entry.get("id"):
                raise ValueError("Each club must be an object with an id.")
            club = copy.deepcopy(entry)
            if club.get("flight") != "not_modeled":
                for key in ("typical_carry_yd", "typical_total_yd", "max_carry_yd", "max_total_yd"):
                    if club.get(key) is not None:
                        club[key] = _validate_number(club[key], f"{club['id']}.{key}", 5.0, 450.0)
                if club.get("typical_carry_yd") is not None and club.get("max_carry_yd") is not None:
                    if float(club["max_carry_yd"]) < float(club["typical_carry_yd"]):
                        club["max_carry_yd"] = club["typical_carry_yd"]
                if club.get("typical_total_yd") is not None and club.get("max_total_yd") is not None:
                    if float(club["max_total_yd"]) < float(club["typical_total_yd"]):
                        club["max_total_yd"] = club["typical_total_yd"]
                for key in ("carry_std_yd", "lateral_std_yd"):
                    if club.get(key) is not None:
                        club[key] = _validate_number(club[key], f"{club['id']}.{key}", 0.5, 100.0)
                if club.get("carry_lateral_correlation") is not None:
                    club["carry_lateral_correlation"] = _validate_number(
                        club["carry_lateral_correlation"], "carry_lateral_correlation", -1, 1
                    )
                if club.get("mishit_probability") is not None:
                    club["mishit_probability"] = _validate_number(
                        club["mishit_probability"], f"{club['id']}.mishit_probability", 0.0, 1.0
                    )
                club["source"] = club.get("source") or "entered_in_viewer"
            normalized_clubs.append(club)
        clubs = normalized_clubs

    miss_fallback = dict(base.get("miss") or DEFAULT_MISS)
    if body.get("apply_skill_preset") and skill_level in SKILL_PRESETS:
        miss_fallback["execution_rate"] = SKILL_PRESETS[skill_level]["execution_rate"]
    miss = _normalize_miss(body.get("miss"), fallback=miss_fallback)

    payload: dict[str, Any] = {
        "id": player_id,
        "name": name,
        "handicap": handicap,
        "handedness": handedness,
        "skill_level": skill_level,
        "verified": False,
        "note": str(
            body.get("note")
            or base.get("note")
            or "Entered golfer distances and miss tendencies. Not a launch-monitor fitting."
        ),
        "miss": miss,
        "clubs": clubs,
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


def delete_profile(root: Path, player_id: str) -> dict[str, Any]:
    safe_id = sanitize_profile_id(player_id)
    if safe_id == "default":
        raise ValueError("The default golfer profile cannot be deleted.")
    path = _profile_path(root, safe_id)
    if not path.is_file():
        raise ValueError(f"Profile '{safe_id}' was not found.")
    path.unlink()
    return {"deleted": safe_id, **list_profiles(root)}
