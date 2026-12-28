"""Heuristic shot choice. The score is an estimate, not strokes gained.

Shot cost = 1 + expected penalty strokes + expected strokes remaining.
"""

from __future__ import annotations

import math
from typing import Any, Callable

from golfseek.ballistics import YARD_M

FORMULA = (
    "Shot cost = 1 + expected penalty strokes + expected strokes remaining. "
    "Green is best, then a closer fairway, then rough. Water and unmapped rests add one penalty stroke. "
    "Strokes remaining is a distance-and-lie heuristic, not a strokes-gained model."
)
WATER_SURFACES = frozenset({"water", "wetland", "wetlands"})
PENALTY_SURFACES = WATER_SURFACES | {"unknown"}
WEDGE_IDS = frozenset({"pitching_wedge", "gap_wedge", "sand_wedge", "lob_wedge"})
PARTIAL_MIN_YD = 5.0


def lob_for_distance(clubs: list[dict[str, Any]], distance_yd: float) -> dict[str, Any] | None:
    """The 58° is the only club at or under its full-swing carry."""
    lob = next((club for club in clubs if club.get("id") == "lob_wedge"), None)
    if lob is None or lob.get("max_carry_yd") is None:
        return None
    if float(distance_yd) <= float(lob["max_carry_yd"]) + 0.25:
        return lob
    return None
# A full swing is not offered when the target sits this far inside its typical carry.
FULL_INSIDE_YD = 30.0


def assumed_putts(distance_remaining_yd: float) -> int:
    """One putt inside 6 yards, otherwise two. An assumption, not a green read."""
    return 1 if float(distance_remaining_yd) <= 6.0 else 2


def sample_putts(
    distance_remaining_yd: float,
    rng: Any,
    *,
    execution_rate: float = 0.7,
) -> int:
    """Seeded distance-based putt outcome (1, 2, or 3 putts).

    Includes realistic 3-putt risk on longer lag putts, scaled gently by the
    golfer's execution rate. Not a green read or tour strokes-gained model.
    """
    dist = max(0.0, float(distance_remaining_yd))
    rate = min(1.0, max(0.0, float(execution_rate)))
    # Higher execution rate lowers 3-putt risk and raises make rate.
    err_scale = max(0.45, min(1.75, 1.0 + (0.7 - rate) * 2.5))
    make_scale = max(0.65, min(1.3, 1.0 + (rate - 0.7) * 0.9))

    if dist <= 2.0:        # ≤ 6 ft
        p1, p3 = 0.75 * make_scale, 0.0
    elif dist <= 6.0:      # 6–18 ft
        p1, p3 = 0.30 * make_scale, 0.02 * err_scale
    elif dist <= 12.0:     # 18–36 ft
        p1, p3 = 0.08 * make_scale, 0.08 * err_scale
    elif dist <= 20.0:     # 36–60 ft
        p1, p3 = 0.03 * make_scale, 0.18 * err_scale
    else:                  # > 60 ft
        p1, p3 = 0.01 * make_scale, 0.32 * err_scale

    p1 = min(0.95, max(0.0, p1))
    p3 = min(0.55, max(0.0, p3))
    if p1 + p3 > 0.98:
        p3 = max(0.0, 0.98 - p1)
    u = rng.random()
    if u < p1:
        return 1
    if u < p1 + p3:
        return 3
    return 2


def choose_rest(
    rests: list[dict[str, Any]],
    *,
    execution_rate: float,
    rng: Any,
    highlight_index: int = 0,
) -> dict[str, Any]:
    """Play the highlighted rest at the execution rate. Otherwise draw one rest from the cloud."""
    if not rests:
        raise ValueError("choose_rest needs at least one rest")
    highlight_index = min(max(int(highlight_index), 0), len(rests) - 1)
    rate = min(1.0, max(0.0, float(execution_rate)))
    if rng.random() < rate:
        return rests[highlight_index]
    return rests[rng.randrange(len(rests))]


def penalty_weight(preference: str) -> float:
    return {"conservative": 1.8, "balanced": 1.0, "aggressive": 0.65}.get(preference, 1.0)


def strokes_remaining(surface: str, distance_remaining_m: float) -> float:
    """Green, then fairway. Rough costs about 150 m of fairway progress. Water is handled as a penalty."""
    distance = max(0.0, float(distance_remaining_m))
    if surface == "green":
        return 1.2 + min(distance, 25.0) / 40.0
    if surface in WATER_SURFACES:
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
        return 2.7 + progress
    return 2.2 + progress


def outcome_cost(surface: str, distance_remaining_m: float, *, preference: str) -> float:
    penalty = 1.0 if surface in PENALTY_SURFACES else 0.0
    return 1.0 + penalty_weight(preference) * penalty + strokes_remaining(surface, distance_remaining_m)


def summarize_samples(samples: list[dict[str, Any]], preference: str) -> dict[str, Any]:
    if not samples:
        return {"expected_cost": None, "count": 0}
    costs = []
    for sample in samples:
        surface = sample["surface"]
        lie = sample.get("drop_surface", surface)
        penalty = penalty_weight(preference) if surface in PENALTY_SURFACES else 0.0
        costs.append(1.0 + penalty + strokes_remaining(lie, sample["distance_remaining_m"]))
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
        "water_rate": rate(set(WATER_SURFACES)),
        "unknown_rate": rate({"unknown"}),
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


def _is_partial(club: dict[str, Any], carry_target_yd: float | None) -> bool:
    if carry_target_yd is None:
        return False
    typical = float(club.get("typical_carry_yd") or 0.0)
    return float(carry_target_yd) < typical - 15.0


def _clubs_for_distance(clubs: list[dict[str, Any]], distance_m: float) -> list[tuple[dict[str, Any], float | None]]:
    """Wedges can fly from 5 yards to their max. A full swing is skipped when the target is well inside it."""
    distance_yd = distance_m / YARD_M
    if distance_yd <= 0:
        return []
    lob = lob_for_distance(clubs, distance_yd)
    if lob is not None:
        carry_target = min(float(lob["max_carry_yd"]), max(PARTIAL_MIN_YD, distance_yd))
        return [(lob, carry_target)]
    chosen: list[tuple[dict[str, Any], float | None]] = []
    for club in clubs:
        typical = float(club.get("typical_carry_yd") or 0.0)
        max_carry = float(club.get("max_carry_yd") or 0.0)
        if club.get("id") in WEDGE_IDS:
            extra = 0.0 if club.get("id") == "lob_wedge" else 12.0
            if distance_yd > max_carry + extra:
                continue
            carry_target = min(max_carry, max(PARTIAL_MIN_YD, distance_yd))
            chosen.append((club, carry_target))
            continue
        if distance_yd < typical - FULL_INSIDE_YD:
            continue
        if not club_can_reach(club, distance_m):
            continue
        chosen.append((club, None))
    chosen.sort(key=lambda item: abs(float(item[0].get("typical_carry_yd") or 0.0) * YARD_M - distance_m))
    return chosen[:2]


def build_candidates(
    player: dict[str, Any],
    *,
    start_easting: float,
    start_northing: float,
    aim_azimuth_deg: float,
    targets: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Keep clubs that can reach a target. Targets are caller-supplied playable points."""
    del aim_azimuth_deg  # Full-swing offsets use each target's own aim.
    clubs = [club for club in player.get("clubs") or [] if club.get("flight") != "not_modeled"]
    by_id = {club["id"]: club for club in clubs}
    candidates: list[dict[str, Any]] = []
    for target in targets:
        distance = math.hypot(float(target["easting"]) - start_easting, float(target["northing"]) - start_northing)
        aim = _aim_deg(start_easting, start_northing, float(target["easting"]), float(target["northing"]))
        for club, carry_target in _clubs_for_distance(clubs, distance):
            row: dict[str, Any] = {
                "club_id": club["id"],
                "club_name": club["name"],
                "aim_azimuth_deg": aim,
                "target_easting": float(target["easting"]),
                "target_northing": float(target["northing"]),
                "target_label": target.get("label") or "target",
                "target_distance_m": distance,
                "reachable": True,
            }
            if carry_target is not None:
                row["carry_target_yd"] = round(float(carry_target), 1)
                row["partial_swing"] = _is_partial(club, carry_target)
            candidates.append(row)
    # Aim offsets stay on full swings. A partial wedge aims at the pin.
    full = [item for item in candidates if not item.get("partial_swing")]
    if full:
        base = min(full, key=lambda item: float(item["target_distance_m"]))
        club = by_id.get(base["club_id"])
        if club is not None and not _is_partial(club, base.get("carry_target_yd")):
            for offset in (-6.0, 6.0):
                candidates.append(
                    {
                        "club_id": club["id"],
                        "club_name": club["name"],
                        "aim_azimuth_deg": float(base["aim_azimuth_deg"]) + offset,
                        "target_easting": None,
                        "target_northing": None,
                        "target_label": f"aim {offset:+.0f}°",
                        "target_distance_m": base["target_distance_m"],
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
