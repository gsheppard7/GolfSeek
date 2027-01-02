"""Single-shot club browser & side-by-side comparison from anywhere on the course.

Screens every flight club in the active golfer's bag from the chosen location,
lie, slope, wind, and target (pin or custom aim point), scores finalists with
real terrain physics, and identifies the realistic optimal shot as the goal.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from golfseek.ballistics import YARD_M, simulate_ballistic_shot
from golfseek.candidate_evaluation import VERSION, evaluate
from golfseek.hole_strategy import HoleStrategy, Line
from golfseek.optimal_zones import optimal_shot_zone
from golfseek.lie import apply_lie, lie_at, lie_spec
from golfseek.player import club_by_id
from golfseek.sample import sample_height
from golfseek.shot_api import (
    _environment,
    _local,
    _pin_xy,
    _player,
    _public_shot,
    _sample_cloud,
    _swing_speeds,
    apply_club_ranges,
    flight_club,
)
from golfseek.strategy import WATER_SURFACES, WEDGE_IDS, lob_for_distance

BROWSER_SEED = 42_000_007
BROWSER_DRAWS = 20


def simulate_optimal_ball(
    runtime: Any,
    req: dict[str, Any],
    *,
    player: dict[str, Any],
    pin: tuple[float, float] | None = None,
) -> dict[str, Any] | None:
    """Deterministic, zero-noise optimal ball along the planned aim line.

    Uses the club's clean typical swing speed (accounting for partial wedge
    target, lie, slope, wind, and green Stimp) with zero random aim, strike,
    or spin-axis error.
    """
    club = flight_club(player, req.get("club_id")) or club_by_id(player, "driver")
    if club is None or club.get("flight") == "not_modeled":
        return None
    club = apply_club_ranges(club, req)
    clean_player = {**player, "miss": {"lateral_bias_yd": 0.0, "distance_bias_yd": 0.0, "execution_rate": 1.0}}
    speeds = _swing_speeds(clean_player, club, req)
    if speeds is None:
        return None
    easting = float(req["easting"])
    northing = float(req["northing"])
    x_m, z_m = _local(runtime, easting, northing)
    resolved_lie = runtime.resolve(x_m, z_m)
    lie_override = str(req.get("lie_override") or "").strip().lower()
    if lie_override in {"tee", "fairway", "rough", "deep_rough", "bunker"}:
        resolved_lie = lie_override
    club, speeds, _ = apply_lie(club, speeds, resolved_lie)
    env = _environment(req)
    raw = simulate_ballistic_shot(
        ball_speed_m_s=float(speeds["typical_ball_speed_m_s"]),
        launch_angle_deg=float(club["launch_angle_deg"]),
        aim_azimuth_deg=float(req["aim_azimuth_deg"]),
        spin_rpm=float(club["spin_rpm"]),
        spin_axis_tilt_deg=0.0,
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
        base_elevation_m=runtime.base,
        launch_x_m=x_m,
        launch_z_m=z_m,
        surface_class_resolver=runtime.resolve,
        dt_s=0.004,
        **env,
    )
    return _public_shot(runtime, raw, req, club=club, pin=pin)


def browse_clubs(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    hole = int(body.get("hole") or 1)
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")

    start = (float(body["easting"]), float(body["northing"]))
    if not all(map(math.isfinite, start)):
        raise ValueError("Pick a valid ball position.")
    start_elev = sample_height(runtime.elevation, runtime.valid, runtime.grid, *start)
    if start_elev is None:
        raise ValueError("Pick a ball position on valid terrain.")

    # Target defaults to the selected hole's pin, or a user-picked target coordinate.
    if body.get("target_easting") is not None and body.get("target_northing") is not None:
        target = (float(body["target_easting"]), float(body["target_northing"]))
        target_source = "custom"
    else:
        pin = _pin_xy(runtime, hole)
        if not pin:
            raise ValueError("Select a custom target or choose a hole with a mapped pin.")
        target = (float(pin[0]), float(pin[1]))
        target_source = "pin"

    if not all(map(math.isfinite, target)):
        raise ValueError("Target coordinates must be finite numbers.")
    target_elev = sample_height(runtime.elevation, runtime.valid, runtime.grid, *target)
    distance_m = math.dist(start, target)
    if distance_m < 1.0:
        raise ValueError("Pick a target at least 1 meter away from the ball.")

    wind_speed = float(body.get("wind_speed_m_s") or 0.0)
    wind_from = float(body.get("wind_from_deg") or 0.0)
    stimp_raw = body.get("green_stimp_ft")
    green_stimp_ft = 10.0 if stimp_raw is None else min(15.0, max(5.0, float(stimp_raw)))
    if not math.isfinite(wind_speed) or not math.isfinite(wind_from) or not 0.0 <= wind_speed <= 40.0:
        raise ValueError("Wind speed must be 0–40 m/s with a finite direction.")
    env = {"wind_speed_m_s": wind_speed, "wind_from_deg": wind_from, "green_stimp_ft": green_stimp_ft}

    detected_lie = runtime.resolve(*_local(runtime, *start))
    lie_override = str(body.get("lie_override") or "").strip().lower()
    allowed_lies = {"tee", "fairway", "rough", "deep_rough", "bunker", "green"}
    lie = lie_override if lie_override in allowed_lies else detected_lie
    if lie in WATER_SURFACES:
        raise ValueError("Ball is in water. Pick a drop/replay location or override the lie.")
    if lie == "unknown":
        lie = "rough"
        lie_note = "Unmapped ground treated as rough for preview."
    else:
        lie_note = None

    player = _player(runtime, body)
    strategy = HoleStrategy(runtime, player, hole, target, env, body)
    lie_info = lie_at(
        runtime.elevation,
        runtime.valid,
        runtime.grid,
        start[0],
        start[1],
        vertical_datum=str(runtime.manifest.get("vertical_datum") or "unspecified"),
        surface_class=lie,
    )

    dx, dz = target[0] - start[0], start[1] - target[1]
    base_az = math.degrees(math.atan2(dz, dx))
    scale = lie_spec(lie)["speed_scale"] ** 2
    target_yd = distance_m / (scale * YARD_M) - strategy.miss["distance_bias_yd"]
    aim_mode = "pin" if body.get("aim_mode") == "pin" else "fairway"

    # Build one best candidate line for EVERY eligible flight club in the bag.
    club_lines: list[tuple[dict[str, Any], Line]] = []
    # Same rule as HoleStrategy.lines: the 58 is the only club at or under its full carry.
    covered = lob_for_distance(strategy.clubs, target_yd) is not None
    for club in strategy.clubs:
        if covered and club["id"] != "lob_wedge":
            continue
        if club["id"] == "driver" and lie != "tee":
            continue
        typical_yd = float(club["typical_carry_yd"])
        max_yd = float(club.get("max_carry_yd") or typical_yd)
        carry_target: float | None = None
        if club["id"] in WEDGE_IDS and target_yd <= max_yd + 8.0 and target_yd >= 5.0:
            carry_target = min(max_yd, max(5.0, round(target_yd)))
        # Keep the list focused on realistic options within reasonable range.
        if carry_target is None and typical_yd > max(target_yd + 80.0, 120.0) and target_yd < 100.0:
            continue

        correction = math.degrees(
            math.atan2(strategy.miss["lateral_bias_yd"], carry_target or typical_yd)
        )
        if aim_mode == "fairway":
            raw_offsets = [0.0, *(round(v - correction, 1) for v in (-18, -12, -8, -4, 0, 4, 8, 12, 18))]
            offsets = list(dict.fromkeys(raw_offsets))
        else:
            offsets = [round(-correction, 1), 0.0]

        lines = [Line(club, carry_target, off, base_az + off) for off in offsets]
        costs = strategy.screen(np.tile(start, (len(lines), 1)), lines, [lie] * len(lines), 32)
        best_idx = min(range(len(lines)), key=lambda i: (float(costs[i]), abs(lines[i].offset)))
        club_lines.append((club, lines[best_idx]))

    if not club_lines:
        raise ValueError("No eligible flight clubs in this profile for the current lie.")

    # Full-physics evaluate the top 6 screened clubs (and include any requested clubs).
    requested_ids = {str(x) for x in (body.get("include_clubs") or []) if x}
    screen_rank = []
    for club, line in club_lines:
        cost = float(strategy.screen(np.array([start]), [line], [lie], 32)[0])
        screen_rank.append((cost, club, line))
    screen_rank.sort(key=lambda item: item[0])

    sx, sz = _local(runtime, *start)
    results: list[dict[str, Any]] = []
    physics_budget = 6
    for idx, (screen_cost, club, line) in enumerate(screen_rank):
        use_physics = idx < physics_budget or club["id"] in requested_ids
        request: dict[str, Any] = {
            **env,
            "hole": hole,
            "model": "ballistic",
            "candidate_model": VERSION,
            "easting": start[0],
            "northing": start[1],
            "player_id": player["id"],
            "club_id": club["id"],
            "club_ranges": club,
            "miss": strategy.miss,
            "profile_spread": True,
            "aim_azimuth_deg": line.azimuth,
            "carry_target_yd": line.carry,
            "seed": BROWSER_SEED,
            "count": BROWSER_DRAWS,
            # The full simulation must play the lie the golfer picked, not the mapped one.
            "lie_override": lie_override if lie_override in allowed_lies else None,
        }
        if use_physics:
            summary = evaluate(strategy, request, _sample_cloud)
            if summary is not None:
                card = summary["caddie"]
                rows = strategy.cache[card["input_id"]]
                est = summary["expected_strokes"]
                cx, cz = card["rest_xz"]
                carries = [float(r["carry_m"]) for r in rows if r.get("carry_m") is not None]
                totals = [float(r["total_m"]) for r in rows if r.get("total_m") is not None]
                rems = [
                    math.dist(
                        (
                            runtime.grid.origin_center_x + float(r["rest_x"]),
                            runtime.grid.origin_center_y - float(r["rest_z"]),
                        ),
                        target,
                    )
                    for r in rows
                ]
                theta = math.radians(line.azimuth)
                aim_range = min(math.hypot(float(cx) - sx, float(cz) - sz), distance_m)
                rates = card["probabilities"]
                results.append(
                    {
                        "club_id": club["id"],
                        "club_name": club["name"],
                        "is_partial": line.carry is not None,
                        "carry_target_yd": line.carry,
                        "typical_carry_yd": float(club["typical_carry_yd"]),
                        "aim_azimuth_deg": round(float(line.azimuth), 2),
                        "offset_deg": round(float(line.offset), 1),
                        "aim_point": {
                            "x": sx + aim_range * math.cos(theta),
                            "z": sz + aim_range * math.sin(theta),
                        },
                        "median_target": {
                            "x": float(cx),
                            "z": float(cz),
                            "surface": runtime.resolve(float(cx), float(cz)),
                        },
                        "expected_strokes": round(float(est), 3) if est is not None and math.isfinite(est) else None,
                        "median_carry_m": round(float(np.median(carries)), 2) if carries else None,
                        "median_total_m": round(float(np.median(totals)), 2) if totals else None,
                        "median_remaining_m": round(float(np.median(rems)), 2) if rems else None,
                        "green_rate": round(rates["green"], 3),
                        "fairway_rate": round(rates["fairway"], 3),
                        "rough_rate": round(rates["rough"], 3),
                        "bunker_rate": round(rates["bunker"], 3),
                        "water_rate": round(rates["water"], 3),
                        "unknown_rate": round(rates["unknown"], 3),
                        "caddie": card,
                        "decision_cost": summary["decision_cost"],
                        "downside_strokes": summary["downside_strokes"],
                        "physics_scored": True,
                        "optimal": False,
                        "request": request,
                    }
                )
                continue

        # Fast screen fallback for lower-ranked clubs so browsing the full bag is snappy.
        est_carry_m = (line.carry or float(club["typical_carry_yd"])) * YARD_M * lie_spec(lie)["speed_scale"]
        est_rem = abs(distance_m - est_carry_m)
        theta = math.radians(line.azimuth)
        ax, az = sx + est_carry_m * math.cos(theta), sz + est_carry_m * math.sin(theta)
        results.append(
            {
                "club_id": club["id"],
                "club_name": club["name"],
                "is_partial": line.carry is not None,
                "carry_target_yd": line.carry,
                "typical_carry_yd": float(club["typical_carry_yd"]),
                "aim_azimuth_deg": round(float(line.azimuth), 2),
                "offset_deg": round(float(line.offset), 1),
                "aim_point": {"x": ax, "z": az},
                "median_target": {"x": ax, "z": az, "surface": runtime.resolve(ax, az)},
                "expected_strokes": round(float(screen_cost), 3) if math.isfinite(screen_cost) else None,
                "median_carry_m": round(est_carry_m, 2),
                "median_total_m": round(est_carry_m, 2),
                "median_remaining_m": round(est_rem, 2),
                "green_rate": None,
                "fairway_rate": None,
                "rough_rate": None,
                "bunker_rate": None,
                "water_rate": None,
                "unknown_rate": None,
                "physics_scored": False,
                "optimal": False,
                "request": request,
            }
        )

    results.sort(
        key=lambda item: (
            not item["physics_scored"],
            item.get("decision_cost", item["expected_strokes"]) if item["expected_strokes"] is not None else math.inf,
            item["water_rate"] or 0.0,
            abs(item["offset_deg"]),
        )
    )

    optimal = results[0]
    optimal["optimal"] = True

    # Build a deterministic, zero-noise optimal ball replay for the winning club.
    ideal_shot = simulate_optimal_ball(runtime, optimal["request"], player=player, pin=target)

    tx, tz = _local(runtime, *target)
    shot_zone = optimal_shot_zone(
        runtime,
        hole,
        start,
        target,
        target_is_pin=(target_source == "pin"),
        player_id=player["id"],
        player=player,
        club_id=optimal["club_id"],
    )
    return {
        "course_id": runtime.course_id,
        "player_id": player["id"],
        "player_name": player.get("name") or player["id"],
        "hole": hole,
        "start": {
            "easting": start[0],
            "northing": start[1],
            "x": sx,
            "z": sz,
            "elevation_m": round(float(start_elev), 2),
        },
        "target": {
            "easting": target[0],
            "northing": target[1],
            "x": tx,
            "z": tz,
            "elevation_m": round(float(target_elev), 2) if target_elev is not None else None,
            "source": target_source,
        },
        "distance_m": round(distance_m, 2),
        "elevation_change_m": (
            round(float(target_elev) - float(start_elev), 2) if target_elev is not None else None
        ),
        "lie": lie,
        "detected_lie": detected_lie,
        "lie_note": lie_note,
        "slope": lie_info.get("slope"),
        "wind": env,
        "aim_mode": aim_mode,
        "clubs": results,
        "optimal": {
            **optimal,
            "ideal_shot": ideal_shot,
        },
        "optimal_zones": shot_zone,
        "assumptions": True,
        "verified": False,
    }
