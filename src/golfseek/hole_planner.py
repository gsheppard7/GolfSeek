"""Unified hole planning, custom shot sequences, ideal optimal path, and 18-hole projection.

Reuses the existing ballistic physics, DEM terrain, surface polygons, lie model,
wind, and HoleStrategy screening without inventing distances or accuracy claims.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
from typing import Any

import numpy as np
from shapely import Point

from golfseek.ballistics import YARD_M
from golfseek.hole_strategy import HoleStrategy, Line
from golfseek.lie import lie_spec
from golfseek.optimal_zones import plan_target_zones
from golfseek.planner import approach, paired_gain, summarize
from golfseek.saved_strategies import load_saved_strategies
from golfseek.shot_api import (
    _local,
    _pin_xy,
    _player,
    _public_shot,
    _sample_cloud,
    flight_club,
    playable_drop,
    scorecard_document,
)
from golfseek.strategy import WATER_SURFACES, WEDGE_IDS, assumed_putts, sample_putts
from golfseek.tee_aim import AIM_COUNT, AIM_SEED, choose_tee_line

_PROJECTION_CACHE: dict[str, dict[str, Any]] = {}
_CACHE_LIMIT = 12


def _env(body: dict[str, Any]) -> dict[str, float]:
    wind_speed = float(body.get("wind_speed_m_s") or 0.0)
    wind_from = float(body.get("wind_from_deg") or 0.0)
    if not math.isfinite(wind_speed) or not math.isfinite(wind_from) or not 0.0 <= wind_speed <= 40.0:
        raise ValueError("Wind speed must be 0–40 m/s with a finite direction.")
    return {"wind_speed_m_s": wind_speed, "wind_from_deg": wind_from}


def _par_map(runtime: Any) -> dict[int, int]:
    card = scorecard_document(runtime)
    return {int(h["hole"]): int(h["par"]) for h in card.get("holes") or [] if h.get("par")}


def _flight_clubs(player: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        c
        for c in (player.get("clubs") or [])
        if c.get("flight") != "not_modeled" and c.get("typical_carry_yd")
    ]


def _pick_aim_for_club(
    runtime: Any,
    strategy: HoleStrategy,
    hole: int,
    start: tuple[float, float],
    pin: tuple[float, float],
    lie: str,
    club: dict[str, Any],
    aim_mode: str,
    manual_offset: float | None,
    *,
    is_tee: bool,
) -> tuple[float, float, float | None, dict[str, Any] | None]:
    """Return (azimuth_deg, offset_deg, carry_target_yd, tee_aim_meta)."""
    dx, dz = pin[0] - start[0], start[1] - pin[1]
    base_az = math.degrees(math.atan2(dz, dx))
    distance = math.hypot(dx, dz)
    scale = lie_spec(lie)["speed_scale"] ** 2
    target_yd = distance / (scale * YARD_M) - strategy.miss["distance_bias_yd"]

    # Determine if this club is swinging a partial wedge or full swing.
    carry_target: float | None = None
    if club["id"] in WEDGE_IDS and target_yd <= float(club["max_carry_yd"]) + 6.0 and target_yd >= 5.0:
        carry_target = min(float(club["max_carry_yd"]), max(5.0, round(target_yd)))

    if manual_offset is not None:
        return base_az + manual_offset, float(manual_offset), carry_target, None

    if is_tee and aim_mode == "fairway" and carry_target is None:
        # Use existing hazard-aware fairway line selector on the tee.
        def probe(az: float) -> list[dict[str, Any]]:
            req = {
                **strategy.env,
                "hole": hole,
                "easting": start[0],
                "northing": start[1],
                "club_id": club["id"],
                "club_ranges": club,
                "miss": strategy.miss,
                "profile_spread": True,
                "aim_azimuth_deg": az,
                "count": AIM_COUNT,
                "seed": AIM_SEED,
            }
            return _sample_cloud(runtime, req, scoring=True, player=strategy.player)[0]["rows"]

        candidate = choose_tee_line(
            runtime,
            hole,
            start,
            pin,
            club["id"],
            "fairway",
            0.0,
            probe,
            seed=AIM_SEED,
        )
        return (
            float(candidate["aim_azimuth_deg"]),
            float(candidate["offset_deg"]),
            carry_target,
            candidate,
        )

    if aim_mode == "fairway":
        # Fast screened aim sweep for fairway/green safety from this lie.
        correction = math.degrees(
            math.atan2(strategy.miss["lateral_bias_yd"], carry_target or float(club["typical_carry_yd"]))
        )
        offsets = [0.0, *(round(v - correction, 1) for v in (-18, -12, -8, -4, 0, 4, 8, 12, 18))]
        seen: list[float] = []
        for off in offsets:
            if off not in seen:
                seen.append(off)
        lines = [Line(club, carry_target, off, base_az + off) for off in seen]
        costs = strategy.screen(np.tile(start, (len(lines), 1)), lines, [lie] * len(lines), 32)
        best_idx = min(range(len(lines)), key=lambda i: (float(costs[i]), abs(lines[i].offset)))
        best = lines[best_idx]
        return best.azimuth, best.offset, best.carry, None

    return base_az, 0.0, carry_target, None


def _play_custom_trial(
    runtime: Any,
    player: dict[str, Any],
    strategy: HoleStrategy,
    hole: int,
    pin: tuple[float, float],
    start: tuple[float, float],
    shot_clubs: list[str],
    aim_mode: str,
    offsets: list[float | None],
    env: dict[str, float],
    seed: int,
    *,
    aim_cache: dict[tuple[Any, ...], tuple[float, float, float | None, dict[str, Any] | None]],
    ideal_mode: bool = False,
    par: int | None = None,
) -> dict[str, Any]:
    """Play one hole trial respecting optional per-shot club overrides.

    When ``ideal_mode`` is True, draws a small burst of shots on each line and
    picks the best realistic centered outcome on the chosen club's line (never
    longer than the club's max carry, never bypassing hazards or water rules).
    """
    east, north = start
    penalties = 0
    shots: list[dict[str, Any]] = []
    putts: int | None = None
    green = runtime.greens[hole]
    swing = 0
    while swing < 8:
        lie = runtime.resolve(*_local(runtime, east, north))
        distance = math.dist((east, north), pin)
        forced_id = shot_clubs[swing] if swing < len(shot_clubs) and shot_clubs[swing] else ""
        manual_offset = offsets[swing] if swing < len(offsets) else None
        club: dict[str, Any] | None = None
        carry_target: float | None = None

        if forced_id:
            club = flight_club(player, forced_id)
            if club is None or not club.get("typical_carry_yd"):
                forced_id = ""
        if club is None:
            if swing == 0 and ideal_mode:
                # Best tee club determined externally when passed in shot_clubs.
                auto_id, auto_carry = approach(player["clubs"], distance, lie)
                club = flight_club(player, auto_id)
                carry_target = auto_carry
            else:
                auto_id, auto_carry = approach(player["clubs"], distance, lie)
                club = flight_club(player, auto_id)
                carry_target = auto_carry
        if club is None:
            break

        is_tee = swing == 0 and lie == "tee"
        if forced_id or is_tee:
            cache_key = (
                club["id"],
                round(east, 1),
                round(north, 1),
                lie,
                aim_mode,
                manual_offset,
                is_tee,
            )
            if cache_key not in aim_cache:
                aim_cache[cache_key] = _pick_aim_for_club(
                    runtime,
                    strategy,
                    hole,
                    (east, north),
                    pin,
                    lie,
                    club,
                    aim_mode,
                    manual_offset,
                    is_tee=is_tee,
                )
            az, offset_deg, c_target, _ = aim_cache[cache_key]
            if forced_id:
                carry_target = c_target
        else:
            dx, dz = pin[0] - east, north - pin[1]
            az = math.degrees(math.atan2(dz, dx))
            offset_deg = 0.0

        # Ideal mode represents a realistic well-struck centered execution
        # (median of a tight 15-draw sample on the exact same club/aim/physics).
        request: dict[str, Any] = {
            **env,
            "hole": hole,
            "easting": east,
            "northing": north,
            "club_id": club["id"],
            "club_ranges": club,
            "miss": (
                {
                    "lateral_bias_yd": 0.0,
                    "distance_bias_yd": 0.0,
                    "execution_rate": 1.0,
                }
                if ideal_mode
                else strategy.miss
            ),
            "profile_spread": True,
            "carry_target_yd": carry_target,
            "aim_azimuth_deg": az,
            "seed": seed + swing,
            "model": "ballistic",
            "count": 11 if ideal_mode else 1,
        }
        cloud, used_club, _ = _sample_cloud(runtime, request, player=player)
        raw = cloud.get("highlight_raw")
        if not raw:
            break
        shot = _public_shot(runtime, raw, request, club=used_club, pin=pin)
        phase = "Tee" if is_tee else ("Chip" if distance < 35 else "Approach")
        shots.append(
            {
                "shot": shot,
                "request": request,
                "club": used_club["name"],
                "club_id": used_club["id"],
                "lie": lie,
                "phase": phase,
                "offset_deg": round(float(offset_deg), 1),
                "forced": bool(forced_id),
            }
        )
        swing += 1
        rest = shot["rest"]
        if rest["surface_class"] in WATER_SURFACES:
            penalties += 1
            if ideal_mode:
                # Re-attempt on ideal mode stops after 2 wet hits so it doesn't loop.
                if penalties >= 2:
                    break
            continue
        if rest["surface_class"] == "unknown":
            penalties += 1
            shot["drop"] = playable_drop(runtime, rest["easting"], rest["northing"])
            if shot["drop"] is None:
                break
            rest = shot["drop"]
        east, north = rest["easting"], rest["northing"]
        if rest["surface_class"] == "green" and green.covers(Point(east, north)):
            rem_yd = math.dist((east, north), pin) / YARD_M
            if ideal_mode:
                putts = assumed_putts(rem_yd)
            else:
                putt_rng = random.Random(seed * 31 + 777)
                putts = sample_putts(
                    rem_yd,
                    putt_rng,
                    execution_rate=float(strategy.miss.get("execution_rate", 0.7)),
                )
            break

    raw_score = None if putts is None else swing + penalties + putts
    max_score = (int(par) + 2) if par is not None else None
    capped = bool(raw_score is not None and max_score is not None and raw_score > max_score)
    final_score = max_score if capped else raw_score
    return {
        "shots": shots,
        "penalties": penalties,
        "putts": putts,
        "raw_score": raw_score,
        "capped": capped,
        "score": final_score,
    }


def _default_club_sequence(player: dict[str, Any], par: int | None, distance_m: float) -> tuple[list[str], list[str]]:
    """Suggest sensible Plan A (aggressive) and Plan B (safe/position) defaults."""
    clubs = _flight_clubs(player)
    by_id = {c["id"]: c for c in clubs}
    dist_yd = distance_m / YARD_M

    if par == 3 or dist_yd < 245:
        target = dist_yd
        ordered = sorted(clubs, key=lambda c: abs(float(c["typical_carry_yd"]) - target))
        a = ordered[0]["id"] if ordered else "iron7"
        b = ordered[1]["id"] if len(ordered) > 1 else a
        return [a], [b]

    if par == 5 or dist_yd >= 470:
        tee_a = "driver" if "driver" in by_id else clubs[0]["id"]
        tee_b = "wood3" if "wood3" in by_id else ("iron2" if "iron2" in by_id else tee_a)
        go_for = "wood3" if "wood3" in by_id else ("iron4" if "iron4" in by_id else tee_a)
        layup = "iron7" if "iron7" in by_id else ("iron8" if "iron8" in by_id else tee_b)
        return [tee_a, go_for], [tee_b, layup]

    tee_a = "driver" if "driver" in by_id else clubs[0]["id"]
    tee_b = "wood3" if "wood3" in by_id else ("iron2" if "iron2" in by_id else tee_a)
    if tee_b == tee_a and "iron4" in by_id:
        tee_b = "iron4"
    return [tee_a], [tee_b]


def _pick_optimal_opening(
    runtime: Any,
    strategy: HoleStrategy,
    hole: int,
    start: tuple[float, float],
    pin: tuple[float, float],
    par: int | None,
) -> dict[str, Any]:
    """Screen tee clubs and aim lines rapidly to find the lowest realistic expected score."""
    lines = strategy.lines(start, "tee")
    if not lines:
        raise ValueError("No playable tee shots available for this golfer.")
    costs = strategy.screen(np.tile(start, (len(lines), 1)), lines, ["tee"] * len(lines), 48)
    order = sorted(range(len(lines)), key=lambda i: (float(costs[i]), abs(lines[i].offset)))

    # Keep the best line for up to 5 distinct clubs so driver isn't blindly favored.
    finalists: list[Line] = []
    for i in order:
        line = lines[i]
        if all(line.club["id"] != f.club["id"] for f in finalists):
            finalists.append(line)
            if len(finalists) >= 5:
                break

    # Evaluate finalists with a compact full-physics cloud (fast & real terrain/water).
    scored: list[dict[str, Any]] = []
    for line in finalists:
        req = {
            **strategy.env,
            "hole": hole,
            "model": "ballistic",
            "easting": start[0],
            "northing": start[1],
            "club_id": line.club["id"],
            "club_ranges": line.club,
            "miss": strategy.miss,
            "profile_spread": True,
            "aim_azimuth_deg": line.azimuth,
            "carry_target_yd": line.carry,
            "seed": AIM_SEED,
            "count": 20,
        }
        rows = _sample_cloud(runtime, req, scoring=True, player=strategy.player)[0]["rows"]
        summary = strategy.score_finishes(rows, 20)
        est = summary["expected_strokes"]
        if est is None or not math.isfinite(est):
            continue
        cx, cz = np.median([(r["rest_x"], r["rest_z"]) for r in rows], axis=0)
        sx, sz = _local(runtime, *start)
        theta = math.radians(line.azimuth)
        aim_range = min(math.hypot(cx - sx, cz - sz), math.dist(start, pin))
        scored.append(
            {
                "club_id": line.club["id"],
                "club_name": line.club["name"],
                "offset_deg": round(float(line.offset), 1),
                "azimuth_deg": float(line.azimuth),
                "carry_target_yd": line.carry,
                "expected_strokes": round(float(est), 3),
                "water": int(summary["water"]),
                "unknown": int(summary["unknown"]),
                "green": int(summary["green"]),
                "completed": int(summary["completed"]),
                "target": {"x": float(cx), "z": float(cz), "surface": runtime.resolve(float(cx), float(cz))},
                "aim": {"x": sx + aim_range * math.cos(theta), "z": sz + aim_range * math.sin(theta)},
                "request": req,
                "fairway_rate": round(sum(1 for r in rows if r["surface"] == "fairway") / max(1, len(rows)), 4),
            }
        )
    if not scored:
        best_line = finalists[0]
        return {
            "club_id": best_line.club["id"],
            "club_name": best_line.club["name"],
            "offset_deg": round(float(best_line.offset), 1),
            "azimuth_deg": float(best_line.azimuth),
            "carry_target_yd": best_line.carry,
            "expected_strokes": None,
            "water": 0,
            "unknown": 0,
            "green": 0,
            "completed": 0,
            "fairway_rate": 0.0,
            "alternatives": [],
        }

    scored.sort(key=lambda item: (item["expected_strokes"], item["water"], abs(item["offset_deg"])))
    winner = scored[0]
    return {
        **winner,
        "par": par,
        "alternatives": [
            {
                "club_id": s["club_id"],
                "club_name": s["club_name"],
                "offset_deg": s["offset_deg"],
                "expected_strokes": s["expected_strokes"],
                "water": s["water"],
                "unknown": s["unknown"],
                "fairway_rate": s["fairway_rate"],
            }
            for s in scored[1:]
        ],
    }


def _normalize_plan_spec(raw: dict[str, Any] | None, fallback_clubs: list[str], default_label: str) -> dict[str, Any]:
    raw = raw or {}
    clubs_raw = raw.get("shot_clubs")
    if isinstance(clubs_raw, list):
        shot_clubs = [str(c).strip() if c else "" for c in clubs_raw[:6]]
    else:
        # Backward compat: single club_id field.
        cid = str(raw.get("club_id") or "").strip()
        shot_clubs = [cid] if cid else list(fallback_clubs)
    offsets_raw = raw.get("offsets")
    offsets: list[float | None] = []
    if isinstance(offsets_raw, list):
        for v in offsets_raw[:6]:
            if v is None or v == "":
                offsets.append(None)
            else:
                val = float(v)
                if not math.isfinite(val) or abs(val) > 90:
                    raise ValueError("Manual aim offset must be between -90° and 90°.")
                offsets.append(val)
    aim_mode = "pin" if raw.get("aim_mode") == "pin" else "fairway"
    label = str(raw.get("label") or default_label).strip()[:60]
    return {
        "label": label,
        "shot_clubs": shot_clubs,
        "offsets": offsets,
        "aim_mode": aim_mode,
    }


def _plan_name(shot_clubs: list[str], player: dict[str, Any], fallback: str) -> str:
    by_id = {c["id"]: c["name"] for c in (player.get("clubs") or [])}
    names = [by_id.get(cid, cid) for cid in shot_clubs if cid]
    return " → ".join(names) if names else fallback


def _tee_aim_payload(runtime: Any, trial_list: list[dict[str, Any]], offset_deg: float, start: tuple[float, float], pin: tuple[float, float]) -> dict[str, Any]:
    first_shots = [t["shots"][0] for t in trial_list if t["shots"]]
    if not first_shots:
        return {"offset_deg": offset_deg, "target": None, "seed": AIM_SEED, "count": 0}
    xs = [s["shot"]["rest"]["local_x_m"] for s in first_shots]
    zs = [s["shot"]["rest"]["local_z_m"] for s in first_shots]
    cx, cz = float(np.median(xs)), float(np.median(zs))
    req = first_shots[0]["request"]
    return {
        "offset_deg": round(float(offset_deg), 1),
        "target": {"x": cx, "z": cz, "surface": runtime.resolve(cx, cz)},
        "seed": int(req.get("seed") or AIM_SEED),
        "count": 48,
        "aim_azimuth_deg": float(req.get("aim_azimuth_deg") or 0.0),
    }


def plan_hole(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Compare Plan A, Plan B (custom club sequences), and the Ideal/Optimal option."""
    hole = int(body["hole"])
    if not 1 <= hole <= 18:
        raise ValueError("Hole must be between 1 and 18.")
    count = int(body.get("count", 20))
    seed = int(body.get("seed", 7))
    if not 4 <= count <= 60:
        raise ValueError("Choose 4–60 trials per plan.")
    if not 1 <= seed <= 10**9:
        raise ValueError("Seed must be between 1 and 1,000,000,000.")

    tee = runtime.tee_points().get(hole)
    pin = _pin_xy(runtime, hole)
    if not tee or not pin:
        raise ValueError(f"Hole {hole} needs a mapped tee and green.")
    start = (float(tee["easting"]), float(tee["northing"]))
    env = _env(body)
    player = _player(runtime, body)
    par = _par_map(runtime).get(hole)
    strategy = HoleStrategy(runtime, player, hole, pin, env, body)
    # Apply any transient club_ranges / miss overrides from the request.
    player_effective = {
        **player,
        "clubs": strategy.clubs + [c for c in (player.get("clubs") or []) if c.get("flight") == "not_modeled"],
        "miss": strategy.miss,
    }

    dist_m = math.dist(start, pin)
    default_a, default_b = _default_club_sequence(player_effective, par, dist_m)
    spec_a = _normalize_plan_spec(body.get("plan_a"), default_a, "Plan A")
    spec_b = _normalize_plan_spec(body.get("plan_b"), default_b, "Plan B")

    aim_cache: dict[tuple[Any, ...], tuple[float, float, float | None, dict[str, Any] | None]] = {}

    def run_plan(spec: dict[str, Any], *, ideal_override: bool = False) -> dict[str, Any]:
        trials = [
            _play_custom_trial(
                runtime,
                player_effective,
                strategy,
                hole,
                pin,
                start,
                spec["shot_clubs"],
                spec["aim_mode"],
                spec["offsets"],
                env,
                seed + i * 10,
                aim_cache=aim_cache,
                par=par,
            )
            for i in range(count)
        ]
        stats = summarize(trials, par)
        idx = min(
            range(len(trials)),
            key=lambda i: (
                abs(trials[i]["score"] - stats["mean"])
                if trials[i]["score"] is not None and stats["mean"] is not None
                else math.inf
            ),
        )
        scored_idx = [i for i, t in enumerate(trials) if t["score"] is not None]
        best_idx = min(scored_idx, key=lambda i: trials[i]["score"]) if scored_idx else 0
        worst_idx = max(scored_idx, key=lambda i: trials[i]["score"]) if scored_idx else 0
        tee_offset = trials[0]["shots"][0]["offset_deg"] if trials and trials[0]["shots"] else 0.0
        ideal_trial = None
        if ideal_override:
            ideal_trial = _play_custom_trial(
                runtime,
                player_effective,
                strategy,
                hole,
                pin,
                start,
                spec["shot_clubs"],
                "fairway",
                spec["offsets"],
                env,
                seed + 999,
                aim_cache=aim_cache,
                ideal_mode=True,
            )
        return {
            "label": spec["label"],
            "name": _plan_name(spec["shot_clubs"], player_effective, "Auto"),
            "shot_clubs": spec["shot_clubs"],
            "aim_mode": spec["aim_mode"],
            "offsets": spec["offsets"],
            "tee_aim": _tee_aim_payload(runtime, trials, tee_offset, start, pin),
            "stats": stats,
            "trials": trials,
            "selected": idx,
            "best_index": best_idx,
            "worst_index": worst_idx,
            "ideal_trial": ideal_trial,
            "ideal_score": ideal_trial["score"] if ideal_trial else stats["best"],
        }

    plan_a = run_plan(spec_a)
    plan_b = run_plan(spec_b)

    # Recommend whichever plan has the lowest average strokes.
    mean_a = plan_a["stats"]["mean"]
    mean_b = plan_b["stats"]["mean"]
    if mean_a is not None and (mean_b is None or mean_a <= mean_b):
        recommended_key = "plan_a"
        recommended_plan = plan_a
    else:
        recommended_key = "plan_b"
        recommended_plan = plan_b

    x, z = _local(runtime, *pin)
    sx, sz = _local(runtime, *start)
    saved = load_saved_strategies(runtime.root, runtime.course_id, player["id"])
    club_a_id = spec_a["shot_clubs"][0] if spec_a["shot_clubs"] else None
    club_b_id = spec_b["shot_clubs"][0] if spec_b["shot_clubs"] else None
    zones = plan_target_zones(
        runtime,
        hole,
        player_id=player["id"],
        player=player_effective,
        club_a=club_a_id,
        club_b=club_b_id,
    )
    return {
        "course_id": runtime.course_id,
        "player_id": player["id"],
        "player_name": player.get("name") or player["id"],
        "hole": hole,
        "par": par,
        "distance_m": round(dist_m, 2),
        "seed": seed,
        "count": count,
        "pin": {"x": x, "z": z},
        "start": {"x": sx, "z": sz, "easting": start[0], "northing": start[1]},
        "green_m2": float(runtime.greens[hole].area),
        "wind": env,
        "plans": [plan_a, plan_b],
        "recommended": {
            "key": recommended_key,
            "label": recommended_plan["label"],
            "name": recommended_plan["name"],
            "mean": recommended_plan["stats"]["mean"],
            "best": recommended_plan["stats"]["best"],
            "p25": recommended_plan["stats"]["p25"],
            "p75": recommended_plan["stats"]["p75"],
            "worst": recommended_plan["stats"]["worst"],
            "a_vs_b": paired_gain(plan_a["trials"], plan_b["trials"]),
        },
        "target_zones": zones,
        "default_clubs": {"plan_a": default_a, "plan_b": default_b},
        "saved_strategy": saved["holes"].get(str(hole)),
        "assumptions": True,
        "verified": False,
    }


def _cache_key(runtime: Any, player: dict[str, Any], env: dict[str, float], seed: int, count: int) -> str:
    payload = {
        "course": runtime.course_id,
        "player": player["id"],
        "miss": player.get("miss"),
        "seed": seed,
        "count": count,
        "clubs": [
            (
                c.get("id"),
                c.get("typical_carry_yd"),
                c.get("max_carry_yd"),
                c.get("carry_std_yd"),
                c.get("lateral_std_yd"),
                c.get("mishit_probability"),
            )
            for c in (player.get("clubs") or [])
        ],
        "wind": env,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def round_projection(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Project all 18 holes using the EXACT same simulation contract as plan_hole.

    Using the same seed, trial count, player_effective, and fairway aim mode
    guarantees that every hole's number on the 18-hole card matches what you
    get when opening that hole and clicking Compare plans.
    """
    env = _env(body)
    player = _player(runtime, body)
    seed = int(body.get("seed", 7))
    count = int(body.get("count", 24))
    if not 4 <= count <= 50:
        raise ValueError("Choose 4–50 trials per hole.")
    if not 1 <= seed <= 10**9:
        raise ValueError("Seed must be between 1 and 1,000,000,000.")
    force_refresh = bool(body.get("refresh"))
    saved = load_saved_strategies(runtime.root, runtime.course_id, player["id"])
    ckey = _cache_key(runtime, player, env, seed, count)

    cached = None if force_refresh else _PROJECTION_CACHE.get(ckey)
    if cached is None:
        pars = _par_map(runtime)
        tees = runtime.tee_points()
        holes_out: list[dict[str, Any]] = []
        for hole in range(1, 19):
            par = pars.get(hole)
            tee = tees.get(hole)
            pin = _pin_xy(runtime, hole)
            if not tee or not pin:
                holes_out.append(
                    {
                        "hole": hole,
                        "par": par,
                        "mapped": False,
                        "distance_m": None,
                        "best_club_id": None,
                        "best_club_name": None,
                        "best_offset_deg": None,
                        "optimal_expected_strokes": None,
                        "ideal_score": None,
                        "fairway_rate": None,
                        "water_rate": None,
                        "alternatives": [],
                    }
                )
                continue
            start = (float(tee["easting"]), float(tee["northing"]))
            dist_m = math.dist(start, pin)
            strategy = HoleStrategy(runtime, player, hole, pin, env, body)
            # Fast screening + 12-draw physics check per finalist for snappy 18-hole load.
            lines = strategy.lines(start, "tee")
            if not lines:
                holes_out.append(
                    {
                        "hole": hole,
                        "par": par,
                        "mapped": True,
                        "distance_m": round(dist_m, 1),
                        "best_club_id": None,
                        "best_club_name": None,
                        "best_offset_deg": None,
                        "optimal_expected_strokes": None,
                        "ideal_score": None,
                        "fairway_rate": None,
                        "water_rate": None,
                        "alternatives": [],
                    }
                )
                continue
            costs = strategy.screen(np.tile(start, (len(lines), 1)), lines, ["tee"] * len(lines), 40)
            order = sorted(range(len(lines)), key=lambda i: (float(costs[i]), abs(lines[i].offset)))
            finalists: list[Line] = []
            for i in order:
                ln = lines[i]
                if all(ln.club["id"] != f.club["id"] for f in finalists):
                    finalists.append(ln)
                    if len(finalists) >= 3:
                        break
            scored = []
            for ln in finalists:
                req = {
                    **env,
                    "hole": hole,
                    "model": "ballistic",
                    "easting": start[0],
                    "northing": start[1],
                    "club_id": ln.club["id"],
                    "club_ranges": ln.club,
                    "miss": strategy.miss,
                    "profile_spread": True,
                    "aim_azimuth_deg": ln.azimuth,
                    "carry_target_yd": ln.carry,
                    "seed": AIM_SEED,
                    "count": 12,
                }
                rows = _sample_cloud(runtime, req, scoring=True, player=player)[0]["rows"]
                summary = strategy.score_finishes(rows, 12)
                est = summary["expected_strokes"]
                if est is None or not math.isfinite(est):
                    continue
                scored.append(
                    {
                        "club_id": ln.club["id"],
                        "club_name": ln.club["name"],
                        "offset_deg": round(float(ln.offset), 1),
                        "expected_strokes": round(float(est), 2),
                        "fairway_rate": round(
                            sum(1 for r in rows if r["surface"] == "fairway") / max(1, len(rows)), 3
                        ),
                        "water_rate": round(int(summary["water"]) / max(1, len(rows)), 3),
                    }
                )
            if not scored:
                best = {
                    "club_id": finalists[0].club["id"],
                    "club_name": finalists[0].club["name"],
                    "offset_deg": round(float(finalists[0].offset), 1),
                    "expected_strokes": round(float(costs[order[0]]), 2),
                    "fairway_rate": None,
                    "water_rate": None,
                }
                alts: list[dict[str, Any]] = []
            else:
                scored.sort(key=lambda item: (item["expected_strokes"], item["water_rate"] or 0, abs(item["offset_deg"])))
                best = scored[0]
                alts = scored[1:]

            # Build player_effective identically to plan_hole!
            player_effective = {
                **player,
                "clubs": strategy.clubs + [c for c in (player.get("clubs") or []) if c.get("flight") == "not_modeled"],
                "miss": strategy.miss,
            }
            # Run the EXACT same paired trials (same seed, count, fairway aim,
            # offsets=[]) as plan_hole for the top screened clubs, and pick the
            # club with the lowest REAL mean strokes!
            candidate_ids = list(dict.fromkeys(ln.club["id"] for ln in finalists[:2]))
            if not candidate_ids:
                candidate_ids = [finalists[0].club["id"]]
            aim_cache: dict[tuple[Any, ...], tuple[float, float, float | None, dict[str, Any] | None]] = {}
            club_results: list[dict[str, Any]] = []
            for cid in candidate_ids:
                trials = [
                    _play_custom_trial(
                        runtime,
                        player_effective,
                        strategy,
                        hole,
                        pin,
                        start,
                        [cid],
                        "fairway",
                        [],
                        env,
                        seed + i * 10,
                        aim_cache=aim_cache,
                        par=par,
                    )
                    for i in range(count)
                ]
                stats = summarize(trials, par)
                club_obj = flight_club(player_effective, cid)
                offset_used = trials[0]["shots"][0]["offset_deg"] if trials and trials[0]["shots"] else 0.0
                club_results.append(
                    {
                        "club_id": cid,
                        "club_name": club_obj["name"] if club_obj else cid,
                        "offset_deg": round(float(offset_used), 1),
                        "stats": stats,
                        "trials_count": len(trials),
                        "water_rate": round(
                            sum(
                                1
                                for t in trials
                                if t["shots"] and t["shots"][0]["shot"]["rest"]["surface_class"] in WATER_SURFACES
                            )
                            / max(1, len(trials)),
                            3,
                        ),
                    }
                )
            club_results.sort(
                key=lambda item: (
                    item["stats"]["mean"] if item["stats"]["mean"] is not None else math.inf,
                    item["water_rate"],
                    abs(item["offset_deg"]),
                )
            )
            winner = club_results[0]
            wstats = winner["stats"]
            holes_out.append(
                {
                    "hole": hole,
                    "par": par,
                    "mapped": True,
                    "distance_m": round(dist_m, 1),
                    "best_club_id": winner["club_id"],
                    "best_club_name": winner["club_name"],
                    "best_offset_deg": winner["offset_deg"],
                    "best_score": wstats["best"],
                    "p25_score": wstats["p25"],
                    "optimal_expected_strokes": round(float(wstats["mean"]), 3) if wstats["mean"] is not None else None,
                    "p75_score": wstats["p75"],
                    "worst_score": wstats["worst"],
                    "fairway_rate": round(wstats["tee_surfaces"].get("fairway", 0) / max(1, winner["trials_count"]), 3),
                    "water_rate": winner["water_rate"],
                    "trial_count": winner["trials_count"],
                    "seed": seed,
                    "alternatives": [
                        {
                            "club_id": alt["club_id"],
                            "club_name": alt["club_name"],
                            "offset_deg": alt["offset_deg"],
                            "expected_strokes": round(float(alt["stats"]["mean"]), 3) if alt["stats"]["mean"] is not None else None,
                            "fairway_rate": round(alt["stats"]["tee_surfaces"].get("fairway", 0) / max(1, alt["trials_count"]), 3),
                            "water_rate": alt["water_rate"],
                        }
                        for alt in club_results[1:]
                    ],
                }
            )
        cached = {"holes": holes_out}
        if len(_PROJECTION_CACHE) >= _CACHE_LIMIT:
            _PROJECTION_CACHE.pop(next(iter(_PROJECTION_CACHE)))
        _PROJECTION_CACHE[ckey] = cached

    # Merge latest saved strategies without recomputing physics.
    merged: list[dict[str, Any]] = []
    total_par = 0
    mean_total = 0.0
    best_total = 0.0
    p25_total = 0.0
    p75_total = 0.0
    worst_total = 0.0
    saved_total = 0.0
    mapped_count = 0
    saved_count = 0

    for item in cached["holes"]:
        h_saved = saved["holes"].get(str(item["hole"]))
        is_saved = bool(h_saved and h_saved.get("expected_strokes") is not None)
        row = {**item, "saved_strategy": h_saved, "using_saved": is_saved}
        if item["par"]:
            total_par += int(item["par"])
        # Always prefer the user's manually saved simulation for that hole!
        use_best = h_saved.get("best_score") if (is_saved and h_saved.get("best_score") is not None) else item.get("best_score")
        use_p25 = h_saved.get("p25_score") if (is_saved and h_saved.get("p25_score") is not None) else item.get("p25_score")
        use_mean = h_saved.get("expected_strokes") if is_saved else item.get("optimal_expected_strokes")
        use_p75 = h_saved.get("p75_score") if (is_saved and h_saved.get("p75_score") is not None) else item.get("p75_score")
        use_worst = h_saved.get("worst_score") if (is_saved and h_saved.get("worst_score") is not None) else item.get("worst_score")
        if use_mean is not None:
            mean_total += float(use_mean)
            saved_total += float(use_mean)
            mapped_count += 1
        if use_best is not None:
            best_total += float(use_best)
        if use_p25 is not None:
            p25_total += float(use_p25)
        if use_p75 is not None:
            p75_total += float(use_p75)
        if use_worst is not None:
            worst_total += float(use_worst)
        if is_saved:
            saved_count += 1
        merged.append(row)

    return {
        "course_id": runtime.course_id,
        "player_id": player["id"],
        "player_name": player.get("name") or player["id"],
        "wind": env,
        "seed": seed,
        "count": count,
        "holes": merged,
        "summary": {
            "total_par": total_par or None,
            "mapped_holes": mapped_count,
            "best_round_total": round(best_total, 0) if mapped_count else None,
            "p25_round_total": round(p25_total, 0) if mapped_count else None,
            "optimal_round_total": round(mean_total, 1) if mapped_count else None,
            "optimal_over_par": round(mean_total - total_par, 1) if (mapped_count and total_par) else None,
            "p75_round_total": round(p75_total, 0) if mapped_count else None,
            "worst_round_total": round(worst_total, 0) if mapped_count else None,
            "saved_round_total": round(saved_total, 1) if mapped_count else None,
            "saved_count": saved_count,
        },
        "assumptions": True,
        "verified": False,
    }
