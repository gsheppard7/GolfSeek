"""Phone-first On-Course Caddie advisor.

Turns a minimal input (hole + where you are: tee, map point, or yardage/lie)
into a single clear club call, plain-English reasoning, aim line, hazards to
avoid, best-case outcome, Plan B fallback, and next-shot preview — backed
directly by ``browse_clubs()`` and the course terrain grid.
"""

from __future__ import annotations

import math
from typing import Any

from shapely.geometry import Point

from golfseek.ballistics import YARD_M
from golfseek.features_holes import numbered_fairway_union
from golfseek.sample import sample_height
from golfseek.shot_api import _course_crs, _local, _pin_xy, _player
from golfseek.shot_browser import browse_clubs, simulate_optimal_ball
from golfseek.shot_log import get_shot_log


def _resolve_distance_point(
    runtime: Any,
    hole: int,
    distance_yd: float,
    lie: str,
) -> tuple[float, float, str]:
    """Place a golfer at ``distance_yd`` from the hole's pin along the corridor.

    For fairway lies we intersect the constant-distance ring with the hole's
    numbered fairway polygon. If that fails (or for rough/bunker) we fall back
    to the tee→pin bearing and snap onto valid terrain.
    """
    pin = _pin_xy(runtime, hole)
    if not pin:
        raise ValueError(f"Hole {hole} has no mapped pin. Tap the map to place your ball.")
    target_m = max(5.0, min(650.0, float(distance_yd))) * YARD_M
    tees = runtime.tee_points()
    tee = tees.get(hole)
    if tee:
        vx = float(tee["easting"]) - pin[0]
        vy = float(tee["northing"]) - pin[1]
        norm = math.hypot(vx, vy)
        dir_x, dir_y = (vx / norm, vy / norm) if norm > 1.0 else (0.0, 1.0)
    else:
        dir_x, dir_y = (0.0, 1.0)

    ring = Point(pin[0], pin[1]).buffer(target_m, quad_segs=48).boundary
    fairway = numbered_fairway_union(
        runtime.features,
        hole,
        horizontal_crs=_course_crs(runtime),
        geometry_crs="EPSG:4326",
    )

    candidate: tuple[float, float] | None = None
    note = "Estimated from distance to pin along the hole line."

    if fairway is not None and not fairway.is_empty:
        inter = fairway.intersection(ring)
        if not inter.is_empty:
            rep = inter.representative_point()
            # Prefer a point close to the fairway center along the distance ring.
            if inter.geom_type == "MultiLineString":
                longest = max(inter.geoms, key=lambda g: g.length)
                mid = longest.interpolate(0.5, normalized=True)
                pt = (float(mid.x), float(mid.y))
            elif inter.geom_type == "LineString":
                mid = inter.interpolate(0.5, normalized=True)
                pt = (float(mid.x), float(mid.y))
            else:
                pt = (float(rep.x), float(rep.y))

            if lie == "fairway":
                candidate = pt
                note = f"Placed in Hole {hole} fairway at {round(distance_yd)} yd from the pin."
            else:
                # Step slightly laterally off the fairway edge for rough/bunker estimates.
                rx, ry = -dir_y, dir_x
                offset_m = 10.0 if lie in {"rough", "deep_rough"} else 7.0
                for sign in (1.0, -1.0):
                    test = (pt[0] + sign * rx * offset_m, pt[1] + sign * ry * offset_m)
                    if sample_height(runtime.elevation, runtime.valid, runtime.grid, *test) is not None:
                        candidate = test
                        note = f"Estimated {lie.replace('_', ' ')} spot ~{round(distance_yd)} yd from Hole {hole} pin."
                        break
                if candidate is None:
                    candidate = pt
                    note = f"Estimated spot ~{round(distance_yd)} yd from Hole {hole} pin."

    if candidate is None:
        base = (pin[0] + dir_x * target_m, pin[1] + dir_y * target_m)
        if sample_height(runtime.elevation, runtime.valid, runtime.grid, *base) is not None:
            candidate = base
        else:
            # Scan lightly around the tee-pin angle to stay on valid terrain.
            for deg in (10, -10, 20, -20, 35, -35):
                rad = math.radians(deg)
                cx = dir_x * math.cos(rad) - dir_y * math.sin(rad)
                cy = dir_x * math.sin(rad) + dir_y * math.cos(rad)
                test = (pin[0] + cx * target_m, pin[1] + cy * target_m)
                if sample_height(runtime.elevation, runtime.valid, runtime.grid, *test) is not None:
                    candidate = test
                    break
        if candidate is None:
            raise ValueError("Could not find mapped terrain at that yardage. Tap the map instead.")

    return candidate[0], candidate[1], note


def _aim_text(offset_deg: float, carry_m: float | None, target_label: str) -> str:
    if abs(offset_deg) < 1.5 or carry_m is None or carry_m < 10.0:
        return f"Aim straight at {target_label}"
    side = "right" if offset_deg > 0 else "left"
    yd = round(abs(math.tan(math.radians(offset_deg)) * carry_m) / YARD_M)
    if yd <= 2:
        return f"Aim slightly {side} of {target_label}"
    return f"Aim {yd} yd {side} of {target_label}"


def _pct(val: float | None) -> str:
    return "—" if val is None else f"{round(val * 100)}%"


def _closest_club_for_yd(player: dict[str, Any], yards: float) -> str | None:
    clubs = [
        c for c in (player.get("clubs") or []) if c.get("flight") != "not_modeled" and c.get("typical_carry_yd")
    ]
    if not clubs:
        return None
    best = min(clubs, key=lambda c: abs(float(c["typical_carry_yd"]) - yards))
    return str(best.get("name") or best.get("id"))


def advise_shot(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    hole = int(body.get("hole") or 1)
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")

    location_mode = str(body.get("location_mode") or "tee").strip().lower()
    lie_override = str(body.get("lie") or "").strip().lower()
    location_note: str | None = None

    if location_mode == "tee":
        tee = runtime.tee_points().get(hole)
        if not tee:
            raise ValueError(f"Hole {hole} has no mapped tee. Pick your spot on the map or enter yardage.")
        easting, northing = float(tee["easting"]), float(tee["northing"])
        lie_to_send = "tee"
        location_note = f"Hole {hole} tee."
    elif location_mode == "distance":
        raw_dist = body.get("distance_yd")
        if raw_dist is None or raw_dist == "":
            raise ValueError("Enter your distance to the pin in yards.")
        dist_yd = float(raw_dist)
        if not math.isfinite(dist_yd) or not 5.0 <= dist_yd <= 650.0:
            raise ValueError("Distance must be between 5 and 650 yards.")
        chosen_lie = lie_override if lie_override in {"fairway", "rough", "deep_rough", "bunker"} else "fairway"
        easting, northing, location_note = _resolve_distance_point(runtime, hole, dist_yd, chosen_lie)
        lie_to_send = chosen_lie
    elif location_mode == "map":
        easting = float(body["easting"])
        northing = float(body["northing"])
        lie_to_send = lie_override if lie_override in {"tee", "fairway", "rough", "deep_rough", "bunker"} else ""
    else:
        raise ValueError("location_mode must be tee, distance, or map.")

    browse_body: dict[str, Any] = {
        "hole": hole,
        "player_id": body.get("player_id") or "default",
        "easting": easting,
        "northing": northing,
        "aim_mode": "fairway",
        "preference": body.get("preference") or "balanced",
        "wind_speed_m_s": body.get("wind_speed_m_s") or 0.0,
        "wind_from_deg": body.get("wind_from_deg") or 0.0,
        "green_stimp_ft": body.get("green_stimp_ft") or 10.0,
    }
    if lie_to_send:
        browse_body["lie_override"] = lie_to_send
    if body.get("club_ranges"):
        browse_body["club_ranges"] = body["club_ranges"]
    if body.get("miss"):
        browse_body["miss"] = body["miss"]

    br = browse_clubs(runtime, browse_body)
    optimal = br["optimal"]
    clubs = br["clubs"]
    player = _player(runtime, browse_body)

    dist_yd = round(float(br["distance_m"]) / YARD_M)
    elev_m = float(br.get("elevation_change_m") or 0.0)
    elev_yd = round(elev_m / YARD_M)
    elev_note = (
        f"+{elev_yd} yd uphill"
        if elev_yd >= 2
        else f"{elev_yd} yd downhill"
        if elev_yd <= -2
        else "level"
    )
    carry_yd = round(float(optimal["median_carry_m"]) / YARD_M) if optimal.get("median_carry_m") else None
    total_yd = round(float(optimal["median_total_m"]) / YARD_M) if optimal.get("median_total_m") else None
    rem_yd = round(float(optimal["median_remaining_m"]) / YARD_M) if optimal.get("median_remaining_m") else None

    from_tee = br["lie"] == "tee"
    target_label = "the landing area" if (from_tee and dist_yd > 235) else "the pin"
    aim_text = _aim_text(float(optimal.get("offset_deg") or 0.0), optimal.get("median_carry_m"), target_label)

    # Build crisp "Why" bullets grounded in real simulation outputs.
    why_parts: list[str] = []
    est = optimal.get("expected_strokes")
    if est is not None:
        why_parts.append(f"Lowest modeled score ({est:.2f} strokes left)")
    green_r = optimal.get("green_rate")
    fairway_r = optimal.get("fairway_rate")
    water_r = optimal.get("water_rate") or 0.0
    bunker_r = optimal.get("bunker_rate") or 0.0
    if green_r is not None and green_r >= 0.25:
        why_parts.append(f"{round(green_r * 100)}% green hit rate")
    elif fairway_r is not None and from_tee:
        why_parts.append(f"{round(fairway_r * 100)}% fairway")
    if len(clubs) > 1 and clubs[1].get("physics_scored") and est is not None and clubs[1].get("expected_strokes") is not None:
        gain = float(clubs[1]["expected_strokes"]) - float(est)
        if gain >= 0.04:
            why_parts.append(f"saves {gain:.2f} vs {clubs[1]['club_name']}")
    if water_r <= 0.01 and any((c.get("water_rate") or 0.0) >= 0.1 for c in clubs[:4]):
        why_parts.append("keeps water out of play")
    if elev_note != "level":
        why_parts.append(elev_note)

    # Build "What to avoid" strictly from actual dispersion surface probabilities.
    avoid_parts: list[str] = []
    if water_r >= 0.05:
        avoid_parts.append(f"Water in play ({round(water_r * 100)}%)")
    if bunker_r >= 0.10:
        avoid_parts.append(f"Bunker risk ({round(bunker_r * 100)}%)")
    rough_r = optimal.get("rough_rate") or 0.0
    if rough_r >= 0.35 and (green_r or 0.0) < 0.45:
        avoid_parts.append(f"Rough miss ({round(rough_r * 100)}%)")
    # Also warn if the *next* closest aggressive club has water risk!
    for alt in clubs[1:4]:
        if (alt.get("water_rate") or 0.0) >= 0.15 and water_r < 0.05:
            avoid_parts.append(f"Aggressive {alt['club_name']} brings water ({_pct(alt.get('water_rate'))})")
            break
    if not avoid_parts:
        avoid_parts.append("Big hazards look clear on this line")

    # Best case realistic outcome
    if green_r is not None and green_r >= 0.15:
        best_case = (
            f"Clean strike lands on the green (est. {rem_yd if rem_yd is not None else 'short'} yd remaining to pin) for a birdie look."
            if (rem_yd is not None and rem_yd > 12)
            else "Clean strike holds the green inside realistic birdie range."
        )
    elif rem_yd is not None and rem_yd > 20:
        next_club = _closest_club_for_yd(player, rem_yd)
        best_case = (
            f"Finds the fairway at ~{total_yd or carry_yd} yd, leaving ~{rem_yd} yd ({next_club})."
            if next_club
            else f"Finds the fairway at ~{total_yd or carry_yd} yd, leaving ~{rem_yd} yd in."
        )
    else:
        best_case = f"Advances cleanly to ~{total_yd or carry_yd} yd total."

    # Plan B (runner-up club, preferring a different club with physics scoring)
    plan_b = None
    for alt in clubs[1:]:
        if alt.get("club_id") == optimal.get("club_id"):
            continue
        if not alt.get("physics_scored"):
            continue
        alt_carry = round(float(alt["median_carry_m"]) / YARD_M) if alt.get("median_carry_m") else None
        alt_total = round(float(alt["median_total_m"]) / YARD_M) if alt.get("median_total_m") else None
        alt_rem = round(float(alt["median_remaining_m"]) / YARD_M) if alt.get("median_remaining_m") else None
        alt_aim = _aim_text(float(alt.get("offset_deg") or 0.0), alt.get("median_carry_m"), target_label)
        alt_est = alt.get("expected_strokes")
        alt_green = alt.get("green_rate")
        alt_fairway = alt.get("fairway_rate")
        alt_water = alt.get("water_rate") or 0.0
        alt_bunker = alt.get("bunker_rate") or 0.0
        alt_rough = alt.get("rough_rate") or 0.0

        alt_why: list[str] = []
        if alt_est is not None:
            alt_why.append(f"Runner-up score ({alt_est:.2f} strokes left)")
        if alt_est is not None and est is not None:
            diff = float(alt_est) - float(est)
            if diff >= 0.01:
                alt_why.append(f"+{diff:.2f} vs {optimal['club_name']}")
        if alt_green is not None and alt_green >= 0.25:
            alt_why.append(f"{round(alt_green * 100)}% green hit rate")
        elif alt_fairway is not None and from_tee:
            alt_why.append(f"{round(alt_fairway * 100)}% fairway")
        if elev_note != "level":
            alt_why.append(elev_note)

        alt_avoid: list[str] = []
        if alt_water >= 0.05:
            alt_avoid.append(f"Water in play ({round(alt_water * 100)}%)")
        if alt_bunker >= 0.10:
            alt_avoid.append(f"Bunker risk ({round(alt_bunker * 100)}%)")
        if alt_rough >= 0.35 and (alt_green or 0.0) < 0.45:
            alt_avoid.append(f"Rough miss ({round(alt_rough * 100)}%)")
        if not alt_avoid:
            alt_avoid.append("Big hazards look clear on this line")

        if alt_green is not None and alt_green >= 0.15:
            alt_best_case = (
                f"Clean strike lands on the green (est. {alt_rem if alt_rem is not None else 'short'} yd remaining to pin) for a birdie look."
                if (alt_rem is not None and alt_rem > 12)
                else "Clean strike holds the green inside realistic birdie range."
            )
        elif alt_rem is not None and alt_rem > 20:
            alt_next_club = _closest_club_for_yd(player, alt_rem)
            alt_best_case = (
                f"Finds the fairway at ~{alt_total or alt_carry} yd, leaving ~{alt_rem} yd ({alt_next_club})."
                if alt_next_club
                else f"Finds the fairway at ~{alt_total or alt_carry} yd, leaving ~{alt_rem} yd in."
            )
        else:
            alt_best_case = f"Advances cleanly to ~{alt_total or alt_carry} yd total."

        alt_next_preview = None
        if alt_rem is not None and alt_rem >= 25:
            nxt_c = _closest_club_for_yd(player, alt_rem)
            if nxt_c:
                alt_next_preview = f"Leaves ~{alt_rem} yd → {nxt_c} into the green"

        # Generate a deterministic, zero-noise optimal ball replay for Plan B too!
        alt_ideal_shot = (
            simulate_optimal_ball(
                runtime,
                alt["request"],
                player=player,
                pin=(br["target"]["easting"], br["target"]["northing"]),
            )
            if alt.get("request")
            else None
        )

        plan_b = {
            "club_id": alt["club_id"],
            "club_name": alt["club_name"],
            "is_partial": alt["is_partial"],
            "carry_target_yd": alt["carry_target_yd"],
            "carry_yd": alt_carry,
            "expected_strokes": alt["expected_strokes"],
            "green_rate": alt["green_rate"],
            "fairway_rate": alt["fairway_rate"],
            "bunker_rate": alt["bunker_rate"],
            "water_rate": alt["water_rate"],
            "aim_text": alt_aim,
            "aim_point": alt["aim_point"],
            "median_target": alt["median_target"],
            "why": alt_why,
            "avoid": alt_avoid,
            "best_case": alt_best_case,
            "next_shot_preview": alt_next_preview,
            "ideal_shot": alt_ideal_shot,
            "summary": (
                f"{alt['club_name']}"
                + (f" ({alt_carry} yd)" if alt_carry else "")
                + (f" · {alt['expected_strokes']:.2f} est" if alt.get("expected_strokes") is not None else "")
                + (f" · Water {_pct(alt.get('water_rate'))}" if (alt.get("water_rate") or 0) >= 0.05 else "")
            ),
        }
        break

    # Next-shot preview for multi-shot holes
    next_shot_preview = None
    if rem_yd is not None and rem_yd >= 25:
        nxt_club = _closest_club_for_yd(player, rem_yd)
        if nxt_club:
            next_shot_preview = f"Leaves ~{rem_yd} yd → {nxt_club} into the green"

    headline_swing = (
        f"{optimal['club_name']} ({round(optimal['carry_target_yd'])} yd)"
        if optimal.get("is_partial") and optimal.get("carry_target_yd")
        else f"{optimal['club_name']}"
        + (f" · {carry_yd} yd" if carry_yd else "")
    )

    log_info = get_shot_log(runtime.root, runtime.course_id, player["id"], limit=10)

    return {
        "course_id": runtime.course_id,
        "player_id": player["id"],
        "player_name": player.get("name") or player["id"],
        "hole": hole,
        "location_mode": location_mode,
        "location_note": location_note or br.get("lie_note"),
        "start": br["start"],
        "target": br["target"],
        "distance_yd": dist_yd,
        "elevation_change_yd": elev_yd,
        "elevation_note": elev_note,
        "lie": br["lie"],
        "wind": br["wind"],
        "headline": headline_swing,
        "aim_text": aim_text,
        "why": why_parts,
        "avoid": avoid_parts,
        "best_case": best_case,
        "next_shot_preview": next_shot_preview,
        "optimal": optimal,
        "plan_b": plan_b,
        "optimal_zones": br.get("optimal_zones"),
        "logged_shots_count": log_info["count"],
        "calibration_ready": bool(log_info["calibration"]["has_suggestions"]),
        "assumptions": True,
        "verified": False,
    }
