"""Heuristic shot choice. The score is an estimate, not strokes gained.

Shot cost = 1 + expected penalty strokes + expected strokes remaining.
"""

from __future__ import annotations

import math
from typing import Any, Callable

from golfseek.ballistics import YARD_M

FORMULA = (
    "Shot cost = 1 + expected penalty strokes + expected strokes remaining. "
    "Green is best, then a closer fairway, then rough. Water adds a penalty. "
    "Strokes remaining is a distance-and-lie heuristic, not a strokes-gained model."
)
PENALTY_SURFACES = frozenset({"water", "wetland", "wetlands"})


def penalty_weight(preference: str) -> float:
    return {"conservative": 1.8, "balanced": 1.0, "aggressive": 0.65}.get(preference, 1.0)


def strokes_remaining(surface: str, distance_remaining_m: float) -> float:
    """Green, then fairway. Rough costs about 150 m of fairway progress. Water is handled as a penalty."""
    distance = max(0.0, float(distance_remaining_m))
    if surface == "green":
        return 1.2 + min(distance, 25.0) / 40.0
    if surface in PENALTY_SURFACES:
        return 3.4
    progress = distance / 150.0
    if surface in {"fairway", "tee"}:
        return 1.7 + progress
    if surface == "bunker":
        return 2.9 + progress
    if surface == "deep_rough":
        return 3.05 + progress
    if surface == "rough":
        return 2.7 + progress
    if surface == "unknown":
        return 2.2 + progress
    return 2.2 + progress


def outcome_cost(surface: str, distance_remaining_m: float, *, preference: str) -> float:
    penalty = 1.0 if surface in PENALTY_SURFACES else 0.0
    return 1.0 + penalty_weight(preference) * penalty + strokes_remaining(surface, distance_remaining_m)


def summarize_samples(samples: list[dict[str, Any]], preference: str) -> dict[str, Any]:
    if not samples:
        return {"expected_cost": None, "count": 0}
    costs = [outcome_cost(str(sample["surface"]), float(sample["distance_remaining_m"]), preference=preference) for sample in samples]
    count = len(samples)

    def rate(names: set[str]) -> float:
        return sum(1 for sample in samples if sample["surface"] in names) / count

    return {
        "expected_cost": sum(costs) / count,
        "count": count,
        "penalty_rate": rate(set(PENALTY_SURFACES)),
        "fairway_rate": rate({"fairway", "tee"}),
        "rough_rate": rate({"rough", "deep_rough"}),
        "bunker_rate": rate({"bunker"}),
        "green_rate": rate({"green"}),
        "water_rate": rate(set(PENALTY_SURFACES)),
    }


def club_can_reach(club: dict[str, Any], target_m: float) -> bool:
    if club.get("flight") == "not_modeled":
        return False
    max_total = club.get("max_total_yd")
    if max_total is None:
        return False
    return float(max_total) * YARD_M + 12.0 >= target_m


def _aim_deg(start_e: float, start_n: float, target_e: float, target_n: float) -> float:
    return math.degrees(math.atan2(-(target_n - start_n), target_e - start_e))


def build_candidates(
    player: dict[str, Any],
    *,
    start_easting: float,
    start_northing: float,
    aim_azimuth_deg: float,
    targets: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Keep clubs that can reach a target. Targets are caller-supplied playable points."""
    clubs = [club for club in player.get("clubs") or [] if club.get("flight") != "not_modeled"]
    candidates: list[dict[str, Any]] = []
    for target in targets:
        distance = math.hypot(float(target["easting"]) - start_easting, float(target["northing"]) - start_northing)
        aim = _aim_deg(start_easting, start_northing, float(target["easting"]), float(target["northing"]))
        reachable = [club for club in clubs if club_can_reach(club, distance)]
        ranked = sorted(
            reachable,
            key=lambda club: abs(float(club.get("typical_carry_yd") or 0) * YARD_M - distance),
        )
        for club in ranked[:2]:
            candidates.append(
                {
                    "club_id": club["id"],
                    "club_name": club["name"],
                    "aim_azimuth_deg": aim,
                    "target_easting": float(target["easting"]),
                    "target_northing": float(target["northing"]),
                    "target_label": target.get("label") or "target",
                    "target_distance_m": distance,
                    "reachable": True,
                }
            )
    # A couple of aim offsets with the club whose typical carry is closest to the current aim distance.
    if clubs and targets:
        base_distance = min(item["target_distance_m"] for item in candidates) if candidates else 150.0
        closest = min(clubs, key=lambda club: abs(float(club.get("typical_carry_yd") or 0) * YARD_M - base_distance))
        if club_can_reach(closest, base_distance):
            for offset in (-6.0, 6.0):
                candidates.append(
                    {
                        "club_id": closest["id"],
                        "club_name": closest["name"],
                        "aim_azimuth_deg": aim_azimuth_deg + offset,
                        "target_easting": None,
                        "target_northing": None,
                        "target_label": f"aim {offset:+.0f}°",
                        "target_distance_m": base_distance,
                        "reachable": True,
                    }
                )
    # Drop duplicates.
    seen: set[tuple[Any, float, str]] = set()
    unique = []
    for candidate in candidates:
        key = (candidate["club_id"], round(float(candidate["aim_azimuth_deg"]), 2), candidate["target_label"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(candidate)
    return unique[:8]


SampleFn = Callable[[dict[str, Any]], list[dict[str, Any]]]


def recommend(
    candidates: list[dict[str, Any]],
    sample_fn: SampleFn,
    *,
    preference: str = "balanced",
) -> dict[str, Any]:
    scored = []
    for candidate in candidates:
        if candidate.get("reachable") is False:
            continue
        samples = sample_fn(candidate)
        stats = summarize_samples(samples, preference)
        if stats["expected_cost"] is None:
            continue
        scored.append({**candidate, **stats})
    scored.sort(key=lambda row: float(row["expected_cost"]))
    best = scored[0] if scored else None
    return {
        "formula": FORMULA,
        "preference": preference,
        "verified": False,
        "assumptions": True,
        "recommendation": best,
        "alternatives": scored[1:4],
        "candidates_scored": len(scored),
    }
