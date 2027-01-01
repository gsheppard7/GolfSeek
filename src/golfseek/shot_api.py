"""Turn a player request into the shot JSON the viewer already understands."""

from __future__ import annotations

import json
import math
from typing import Any

from shapely.geometry import Point

from golfseek.candidate_evaluation import VERSION, evaluate, with_history
from golfseek.areas import search_areas
from golfseek.features_holes import numbered_fairway_union
from golfseek.lie import apply_lie, lie_spec
from golfseek.localize import condition_cloud, confirm_find
from golfseek.monte_carlo import dispersion_payload, sample_dispersion
from golfseek.pins import pin_position
from golfseek.player import (
    apply_distance_tendency,
    club_by_id,
    load_player,
    mark_distance_limit,
    partial_swing_speeds,
    reference_speeds,
    resolve_ball_speed,
)
from golfseek.scorecard import load_scorecard, yardage_report
from golfseek.strategy import build_candidates, recommend
from golfseek.tee_aim import choose_tee_line


def _local(runtime: Any, easting: float, northing: float) -> tuple[float, float]:
    return runtime.grid.local_xz(float(easting), float(northing))


def _ground(runtime: Any, x_m: float, z_m: float) -> tuple[float, float]:
    easting = runtime.grid.origin_center_x + float(x_m)
    northing = runtime.grid.origin_center_y - float(z_m)
    return float(easting), float(northing)


def playable_drop(runtime: Any, easting: float, northing: float) -> dict[str, Any] | None:
    """Apply the local unmapped-ground rule at the final rest, never in flight."""
    from golfseek.sample import sample_height

    point = runtime.lookup.nearest_playable(easting, northing)
    if point is None:
        return None
    east, north, surface = point
    height = sample_height(runtime.elevation, runtime.valid, runtime.grid, east, north)
    if height is None:
        return None
    x, z = _local(runtime, east, north)
    return dict(easting=east, northing=north, local_x_m=x, local_z_m=z, surface_class=surface, elevation_m=height,
                distance_m=math.hypot(east-easting, north-northing))


def _player(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    player_id = str(body.get("player_id") or "default")
    return load_player(runtime.root / "players" / f"{player_id}.json", player_id=player_id)


def _environment(body: dict[str, Any]) -> dict[str, float]:
    stimp_raw = body.get("green_stimp_ft")
    stimp = 10.0 if stimp_raw is None else min(15.0, max(5.0, float(stimp_raw)))
    return {
        "wind_speed_m_s": float(body.get("wind_speed_m_s") or 0.0),
        "wind_from_deg": float(body.get("wind_from_deg") or 0.0),
        "temperature_c": float(body.get("temperature_c") or 20.0),
        "pressure_pa": float(body.get("pressure_pa") or 101325.0),
        "green_stimp_ft": stimp,
    }


def _course_crs(runtime: Any) -> str:
    return runtime.config.get("horizontal_crs") or "EPSG:26917"


def _pin_xy(runtime: Any, hole: int) -> tuple[float, float] | None:
    return pin_position(runtime.features, int(hole), root=runtime.root, horizontal_crs=_course_crs(runtime), greens=getattr(runtime, "greens", None))


def _remaining_m(runtime: Any, hole: int | None, easting: float, northing: float) -> float | None:
    if not hole:
        return None
    pin = _pin_xy(runtime, int(hole))
    if pin is None:
        return None
    return float(Point(easting, northing).distance(Point(pin[0], pin[1])))


def _public_shot(runtime: Any, raw: dict[str, Any], body: dict[str, Any], *, club: dict[str, Any] | None, pin=None) -> dict[str, Any]:
    start_e = float(body["easting"])
    start_n = float(body["northing"])
    start_x, start_z = _local(runtime, start_e, start_n)
    land_e, land_n = _ground(runtime, raw["first_contact"]["x"], raw["first_contact"]["z"])
    rest_e, rest_n = _ground(runtime, raw["rest"]["x"], raw["rest"]["z"])
    hole = body.get("hole")
    remaining = math.dist(pin, (rest_e, rest_n)) if pin else _remaining_m(runtime, int(hole) if hole else None, rest_e, rest_n)
    return {
        **raw,
        "model_id": "ballistic",
        "hole": hole,
        "club_id": None if club is None else club.get("id"),
        "player_id": body.get("player_id") or "default",
        "note": "Ballistic point-mass model with drag and lift. Coefficients are not a personal calibration, and the path is not a measured flight.",
        "launch_assumptions": {
            "speed_m_s": raw["launch"]["ball_speed_m_s"],
            "launch_angle_deg": raw["launch"]["launch_angle_deg"],
            "aim_azimuth_deg_from_east": raw["launch"]["aim_azimuth_deg_from_east"],
            "aim_note": "0 degrees is east. Positive aim turns toward south.",
        },
        "start": {"easting": start_e, "northing": start_n, "local_x_m": start_x, "local_z_m": start_z},
        "first_contact": {
            "easting": land_e,
            "northing": land_n,
            "local_x_m": raw["first_contact"]["x"],
            "local_z_m": raw["first_contact"]["z"],
            "surface_class": raw["first_contact"]["surface"],
        },
        "rest": {
            "easting": rest_e,
            "northing": rest_n,
            "local_x_m": raw["rest"]["x"],
            "local_z_m": raw["rest"]["z"],
            "surface_class": raw["rest"]["surface"],
        },
        "carry_m": raw["carry_m"],
        "total_m": raw["total_m"],
        "roll_m": raw.get("roll_m", max(0.0, float(raw["total_m"]) - float(raw["carry_m"]))),
        "roll_start_t": raw.get("roll_start_t"),
        "green_stimp_ft": raw.get("green_stimp_ft", 10.0),
        "distance_remaining_m": None if remaining is None else round(remaining, 2),
        "water": raw["rest"]["surface"] in {"water", "wetland", "wetlands"},
        "verified": False,
        "assumptions": True,
    }


def _putter_shot(runtime: Any, body: dict[str, Any], warnings: list[str]) -> dict[str, Any]:
    easting = float(body["easting"])
    northing = float(body["northing"])
    x_m, z_m = _local(runtime, easting, northing)
    point = {"easting": easting, "northing": northing, "local_x_m": x_m, "local_z_m": z_m, "surface_class": runtime.resolve(x_m, z_m)}
    return {
        "model": "ballistic-1",
        "model_id": "ballistic",
        "calibration": "literature_default",
        "assumptions": True,
        "verified": False,
        "hole": body.get("hole"),
        "club_id": "putter",
        "warnings": warnings,
        "limit_exceeded": False,
        "mode": body.get("mode") or "player",
        "note": warnings[0] if warnings else "Putter strokes are not modeled as full-swing ball flights.",
        "launch_assumptions": {
            "speed_m_s": 0.0,
            "launch_angle_deg": 0.0,
            "aim_azimuth_deg_from_east": float(body["aim_azimuth_deg"]),
            "aim_note": "0 degrees is east. Positive aim turns toward south.",
        },
        "start": point,
        "first_contact": point,
        "rest": point,
        "trajectory": [],
        "carry_m": 0.0,
        "total_m": 0.0,
        "apex_m": 0.0,
        "flight_time_s": 0.0,
        "landing_angle_deg": 0.0,
        "events": [],
        "bounces": [],
        "water": point["surface_class"] == "water",
    }


_RANGE_KEYS = ("typical_carry_yd", "typical_total_yd", "max_carry_yd", "max_total_yd")
_PATTERN_KEYS = ("carry_std_yd", "lateral_std_yd", "mishit_probability")


def _apply_range_entry(club: dict[str, Any], entry: dict[str, Any]) -> dict[str, Any]:
    updated = dict(club)
    for key in _RANGE_KEYS:
        if entry.get(key) is None:
            continue
        value = float(entry[key])
        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"{key} must be positive")
        updated[key] = value
    if entry.get("carry_lateral_correlation") is not None:
        rho = float(entry["carry_lateral_correlation"])
        if not -1 <= rho <= 1:
            raise ValueError("Carry/lateral correlation must be between -1 and 1.")
        updated["carry_lateral_correlation"] = rho
    for key in _PATTERN_KEYS:
        if entry.get(key) is None:
            continue
        value = float(entry[key])
        if not math.isfinite(value) or value < 0 or (key == "mishit_probability" and value > 1):
            raise ValueError(f"{key} is out of range")
        updated[key] = value
    if float(updated.get("max_carry_yd") or 0) < float(updated.get("typical_carry_yd") or 0):
        raise ValueError("max carry must be at least the typical carry")
    updated["source"] = "entered_in_viewer"
    return updated


def apply_club_ranges(club: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
    """Copy a club and apply yards typed in the viewer. A bag entry applies only to that club."""
    ranges = body.get("club_ranges")
    if not isinstance(ranges, dict):
        return club
    named = ranges.get(club.get("id"))
    if isinstance(named, dict):
        return _apply_range_entry(club, named)
    if any(isinstance(value, dict) for key, value in ranges.items() if key != "skill_history"):
        return club
    owner = ranges.get("club_id")
    if owner not in (None, club.get("id")):
        return club
    return _apply_range_entry(club, ranges)


def save_player_ranges(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    """Write entered club yards back to the player file."""
    player = _player(runtime, body)
    clubs = body.get("clubs")
    if not isinstance(clubs, list):
        raise ValueError("clubs must be a list")
    by_id = {str(item.get("id")): item for item in clubs if isinstance(item, dict)}
    for club in player.get("clubs") or []:
        incoming = by_id.get(str(club.get("id")))
        if not incoming:
            continue
        club.update(_apply_range_entry(club, incoming))
    miss = body.get("miss")
    if isinstance(miss, dict):
        rate = miss.get("execution_rate")
        player["miss"] = {
            "lateral_bias_yd": float(miss.get("lateral_bias_yd") or 0.0),
            "distance_bias_yd": float(miss.get("distance_bias_yd") or 0.0),
            "execution_rate": 0.7 if rate is None else min(1.0, max(0.0, float(rate))),
            "note": "Entered tendencies, not a launch-monitor fitting.",
        }
    path = runtime.root / "players" / f"{body.get('player_id') or 'default'}.json"
    path.write_text(json.dumps(player, indent=2) + "\n", encoding="utf-8")
    return player


def flight_club(player, club_id):
    club = club_by_id(player, club_id)
    if club is None and club_id == "iron2":
        # Optional comparison preset. Keep the saved bag and caddie candidates intact.
        return dict(id="iron2", name="2-iron", typical_carry_yd=230, typical_total_yd=244,
                    max_carry_yd=240, max_total_yd=255, lateral_std_yd=12, carry_std_yd=9,
                    spin_rpm=3500, launch_angle_deg=12, mishit_probability=0.10, source="stated")
    return club


def ballistic_shot(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    from golfseek.ballistics import simulate_ballistic_shot

    player = _player(runtime, body)
    club = flight_club(player, body.get("club_id")) or club_by_id(player, "driver")
    if club is None:
        raise ValueError("no club is available on this player")
    club = apply_club_ranges(club, body)
    mode = "unrestricted" if body.get("mode") == "unrestricted" else "player"
    speed, warnings = resolve_ball_speed(
        club,
        mode=mode,
        requested_m_s=None if body.get("speed_m_s") is None else float(body["speed_m_s"]),
        advanced_launch=bool(body.get("advanced_launch")),
    )
    easting = float(body["easting"])
    northing = float(body["northing"])
    x_m, z_m = _local(runtime, easting, northing)
    spec = lie_spec(runtime.resolve(x_m, z_m))
    if speed is None:
        return _putter_shot(runtime, body, warnings)
    speed = float(speed) * float(spec["speed_scale"])
    if spec["speed_scale"] != 1.0 or spec["launch_add_deg"] or spec["lateral_scale"] != 1.0:
        warnings.append(f"Lie is {spec['surface']}. Launch is scaled by an assumption, not a measured fitting.")
    launch_angle = float(body["launch_angle_deg"]) if body.get("advanced_launch") and body.get("launch_angle_deg") is not None else float(club["launch_angle_deg"])
    launch_angle += float(spec["launch_add_deg"])
    env = _environment(body)
    raw = simulate_ballistic_shot(
        ball_speed_m_s=speed,
        launch_angle_deg=launch_angle,
        aim_azimuth_deg=float(body["aim_azimuth_deg"]),
        spin_rpm=float(club["spin_rpm"]),
        spin_axis_tilt_deg=float(body.get("spin_axis_tilt_deg") or 0.0),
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
    raw["warnings"] = warnings + list(raw.get("warnings") or [])
    raw = mark_distance_limit(raw, club, mode)
    shot = _public_shot(runtime, raw, body, club=club)
    if shot["rest"]["surface_class"] == "unknown":
        shot["drop"] = playable_drop(runtime,shot["rest"]["easting"],shot["rest"]["northing"])
    shot["warnings"] = raw["warnings"]
    shot["limit_exceeded"] = raw["limit_exceeded"]
    shot["mode"] = raw["mode"]
    return shot


def _swing_speeds(player: dict[str, Any], club: dict[str, Any], body: dict[str, Any]) -> dict[str, Any] | None:
    """Full-swing reference, or a partial wedge centered on carry_target_yd, then the entered distance tendency."""
    base = reference_speeds(club)
    if base is None:
        return None
    club_max = float(base["max_ball_speed_m_s"])
    if body.get("carry_target_yd") is not None:
        speeds = partial_swing_speeds(club, float(body["carry_target_yd"]))
        if speeds is None:
            return None
        intended = float(speeds["carry_target_yd"])
    else:
        speeds = base
        intended = float(club.get("typical_carry_yd") or 0.0)
    miss = player.get("miss") if isinstance(player.get("miss"), dict) else {}
    return apply_distance_tendency(club, speeds, float(miss.get("distance_bias_yd") or 0.0), intended, club_max)


def miss_settings(player, body):
    """Resolve transient golfer edits, including replay of the original settings."""
    saved = player.get("miss") or {}
    edits = body.get("miss", {})
    if not isinstance(edits, dict):
        raise ValueError("Check golfer miss settings.")
    defaults = dict(lateral_bias_yd=0, distance_bias_yd=0, execution_rate=0.7)
    values = {k: float(edits.get(k, saved.get(k, v))) for k, v in defaults.items()}
    if not all(map(math.isfinite, values.values())) or not 0 <= values["execution_rate"] <= 1:
        raise ValueError("Check golfer miss settings.")
    return values


def _sample_cloud(
    runtime: Any, body: dict[str, Any], *, scoring=False, player=None
) -> tuple[dict[str, Any], dict[str, Any], list[str]]:
    """Keep local launch coordinates with the raw draws until weighting is complete."""
    player = player or _player(runtime, body)
    club = flight_club(player, body.get("club_id")) or club_by_id(player, "driver")
    if club is None or club.get("flight") == "not_modeled":
        raise ValueError("dispersion needs a full-swing club")
    if body.get("candidate_model") == VERSION:
        club = with_history(club)
    club = apply_club_ranges(club, body)
    if "miss" in body:
        player = {**player, "miss": miss_settings(player, body)}
    speeds = _swing_speeds(player, club, body)
    if speeds is None:
        raise ValueError("this club has no reference speed")
    partial = bool(speeds.get("partial_swing"))
    intended = float(speeds.get("carry_target_yd") or club.get("typical_carry_yd") or 0.0)
    count = min(5000, max(1, int(body.get("count") or 200)))
    seed = int(body.get("seed") or 1)
    easting = float(body["easting"])
    northing = float(body["northing"])
    x_m, z_m = _local(runtime, easting, northing)
    resolved_lie = runtime.resolve(x_m, z_m)
    lie_override = str(body.get("lie_override") or "").strip().lower()
    if lie_override in {"tee", "fairway", "rough", "deep_rough", "bunker"}:
        resolved_lie = lie_override
    club, speeds, lie_warnings = apply_lie(club, speeds, resolved_lie)
    if partial:
        lie_warnings.append(
            f"Partial swing aimed at {intended:.0f} yards. The length is assumed, not a measured wedge gapping."
        )
    miss = player.get("miss") if isinstance(player.get("miss"), dict) else {}
    env = _environment(body)
    cloud = sample_dispersion(
        player_club=club,
        candidate_model=body.get("candidate_model") == VERSION,
        profile_spread=body.get("profile_spread") is True,
        scoring=scoring,
        speeds=speeds,
        aim_azimuth_deg=float(body["aim_azimuth_deg"]),
        intended_carry_yd=max(5.0, intended + float(miss.get("distance_bias_yd") or 0.0)),
        lateral_bias_yd=float(miss.get("lateral_bias_yd") or 0.0),
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
        base_elevation_m=runtime.base,
        launch_x_m=x_m,
        launch_z_m=z_m,
        count=count,
        seed=seed,
        surface_class_resolver=runtime.resolve,
        spin_axis_tilt_deg=float(body.get("spin_axis_tilt_deg") or 0.0),
        **env,
    )
    return cloud, club, lie_warnings


def ballistic_cloud(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    cloud, club, lie_warnings = _sample_cloud(runtime, body)
    payload = dispersion_payload(cloud, float(body["aim_azimuth_deg"]))
    payload["club_id"] = club["id"]
    payload["hole"] = body.get("hole")
    payload["rows"] = cloud["rows"]
    payload["areas"] = search_areas(cloud["rows"], cloud["launch_x_m"], cloud["launch_z_m"],
                                    float(body["aim_azimuth_deg"]))
    payload["path_indexes"] = [i for i, row in enumerate(cloud["rows"]) if row["trajectory"]]
    payload["highlight_index"] = cloud.get("highlight_index")
    # Keep original sample coordinates and surfaces for history and percentages.
    payload["drops"] = {
        i: playable_drop(runtime, *_ground(runtime, row["rest_x"], row["rest_z"]))
        for i, row in enumerate(cloud["rows"]) if row["surface"] == "unknown"
    }
    payload["sample_launches"] = [
        dict(speed_m_s=row["launch"]["ball_speed_m_s"], launch_angle_deg=row["launch"]["launch_angle_deg"],
             aim_azimuth_deg_from_east=row["launch"]["aim_azimuth_deg"]) for row in cloud["rows"]
    ]
    raw = cloud.get("highlight_raw")
    if raw:
        mode = "unrestricted" if body.get("mode") == "unrestricted" else "player"
        raw = dict(raw)
        raw["warnings"] = lie_warnings + list(raw.get("warnings") or [])
        raw["warnings"].append("Highlighted path is the sample nearest the median carry. The cloud is the rest of the draw.")
        raw = mark_distance_limit(raw, club, mode)
        highlight = _public_shot(runtime, raw, body, club=club)
        highlight["warnings"] = raw["warnings"]
        highlight["limit_exceeded"] = raw["limit_exceeded"]
        highlight["mode"] = raw["mode"]
        highlight["sample_index"] = cloud.get("highlight_index")
        if highlight["rest"]["surface_class"] == "unknown":
            highlight["drop"] = payload["drops"].get(highlight["sample_index"])
        highlight["seed"] = cloud["seed"]
        payload["highlight"] = highlight
    return payload


def _fairway_waypoints(fairway: Any, start_e: float, start_n: float, pin_e: float, pin_n: float) -> list[tuple[float, float]]:
    """Points on the fairway along the start-to-pin line. Skips stations far off the corridor."""
    from shapely.ops import nearest_points

    if fairway is None or fairway.is_empty:
        return []
    length = ((pin_e - start_e) ** 2 + (pin_n - start_n) ** 2) ** 0.5
    if length < 30:
        return []
    points: list[tuple[float, float]] = []
    for fraction in (0.45, 0.7, 0.88):
        along = length * fraction
        if along < 20 or length - along < 15:
            continue
        station = Point(start_e + (pin_e - start_e) * fraction, start_n + (pin_n - start_n) * fraction)
        chosen = station if fairway.covers(station) else nearest_points(fairway, station)[0]
        if not fairway.covers(station) and chosen.distance(station) > 30:
            continue
        if any((chosen.x - east) ** 2 + (chosen.y - north) ** 2 < 12 ** 2 for east, north in points):
            continue
        points.append((float(chosen.x), float(chosen.y)))
    return points


def _targets(runtime: Any, hole: int | None, start_e: float, start_n: float) -> list[dict[str, Any]]:
    if not hole:
        return []
    pin = _pin_xy(runtime, int(hole))
    if pin is None:
        return []
    crs = _course_crs(runtime)
    targets: list[dict[str, Any]] = [{"label": "pin", "easting": pin[0], "northing": pin[1]}]
    fairway = numbered_fairway_union(runtime.features, int(hole), horizontal_crs=crs, geometry_crs="EPSG:4326")
    for easting, northing in _fairway_waypoints(fairway, start_e, start_n, pin[0], pin[1]):
        targets.append({"label": "fairway", "easting": easting, "northing": northing})
    return targets


def strategy_response(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    return _strategy_response(runtime, body, legacy=False)


def prior_strategy_response(runtime, body):
    """Benchmark only, preserving the previous heuristic and sampling."""
    return _strategy_response(runtime, body, legacy=True)


def _strategy_response(runtime, body, *, legacy):
    from golfseek.hole_strategy import HoleStrategy

    # The candidate input ID includes the request as well as the strategy.
    if "preference" in body and body["preference"] is None:
        body = body.copy()
        del body["preference"]
    player = _player(runtime, body)
    hole = body.get("hole")
    start_e = float(body["easting"])
    start_n = float(body["northing"])
    targets = _targets(runtime, int(hole) if hole else None, start_e, start_n)
    if not targets:
        return {
            "formula": "Shot cost = 1 + expected penalty strokes + expected strokes remaining. Strokes remaining is a distance-and-lie heuristic, not a strokes-gained model.",
            "preference": body.get("preference") or "balanced",
            "verified": False,
            "assumptions": True,
            "recommendation": None,
            "alternatives": [],
            "note": "This hole has no pin on a traced green, so there is no recommendation.",
        }
    model = None
    if not legacy:
        env = {k: _environment(body)[k] for k in ("wind_speed_m_s", "wind_from_deg")}
        if not 0 <= env["wind_speed_m_s"] <= 40 or not math.isfinite(env["wind_from_deg"]):
            raise ValueError("Check wind direction and speed.")
        model = HoleStrategy(runtime, player, int(hole),
                             (targets[0]["easting"], targets[0]["northing"]), env,
                             {"position_model": "position_value", "preference": "balanced", **body})
    candidates = build_candidates(
        player if legacy else dict(player, clubs=sorted(model.clubs, key=lambda c: c["id"])),
        start_easting=start_e,
        start_northing=start_n,
        aim_azimuth_deg=float(body.get("aim_azimuth_deg") or 0.0),
        targets=targets,
    )
    count = min(40, max(8, int(body.get("count") or 16)))
    seed = int(body.get("seed") or 7)

    # On the tee, evaluate one risk-aware line per full-swing club. Reuse the
    # winning probe for scoring. Keep partial wedges and non-tee play unchanged.
    from_tee = runtime.resolve(*_local(runtime, start_e, start_n)) == "tee"
    if from_tee:
        distinct = {}
        for candidate in candidates:
            key = candidate["club_id"], candidate.get("carry_target_yd")
            distinct.setdefault(key, candidate)
        candidates = list(distinct.values())

    def sample(candidate):
        request = dict(body)
        if model:
            request.update(candidate_model=VERSION, profile_spread=True, miss=model.miss)
        probes = {}
        request["club_id"] = candidate["club_id"]
        request["aim_azimuth_deg"] = candidate["aim_azimuth_deg"]
        request.pop("carry_target_yd", None)
        if candidate.get("carry_target_yd") is not None:
            request["carry_target_yd"] = candidate["carry_target_yd"]
        request["count"] = count
        request["seed"] = seed
        if from_tee and candidate.get("carry_target_yd") is None:
            def probe(aim):
                probes[aim] = _sample_cloud(runtime, dict(request, aim_azimuth_deg=aim),
                                            scoring=True, player=player)[0]["rows"]
                return probes[aim]

            line = choose_tee_line(runtime, int(hole), (start_e, start_n),
                                   (targets[0]["easting"], targets[0]["northing"]),
                                   candidate["club_id"], "fairway", 0, probe,
                                   count=count, seed=seed)
            candidate["aim_azimuth_deg"] = line["aim_azimuth_deg"]
            request["aim_azimuth_deg"] = line["aim_azimuth_deg"]
            rows = probes[line["aim_azimuth_deg"]]
            if line["target"]:
                target = line["target"]
                east, north = _ground(runtime, target["x"], target["z"])
                candidate.update(target_label=target["surface"] + " landing zone",
                                 target_easting=east, target_northing=north,
                                 target_distance_m=math.hypot(start_e-east, start_n-north))
        elif legacy:
            rows = _sample_cloud(runtime, request, scoring=True, player=player)[0]["rows"]
        if model:
            return evaluate(model, request, _sample_cloud, sampled=rows if probes else None)
        samples = []
        for row in rows:
            rest_e, rest_n = _ground(runtime, row["rest_x"], row["rest_z"])
            outcome = {"surface": row["surface"]}
            if row["surface"] == "unknown":
                drop = playable_drop(runtime, rest_e, rest_n)
                if drop:
                    rest_e, rest_n = drop["easting"], drop["northing"]
                    outcome["drop_surface"] = drop["surface_class"]
            outcome["distance_remaining_m"] = math.hypot(rest_e - targets[0]["easting"], rest_n - targets[0]["northing"])
            samples.append(outcome)
        return samples

    preference = str(body.get("preference") or "balanced")
    if legacy:
        result = recommend(candidates, sample, preference=preference)
    else:
        scored = []
        for candidate in candidates:
            summary = sample(candidate)
            if not summary:
                continue
            card = summary["caddie"]
            rates = {k + "_rate": v for k, v in card["probabilities"].items()}
            scored.append(dict(**candidate, **rates, caddie=card, count=count,
                               expected_cost=summary["decision_cost"],
                               expected_strokes=summary["expected_strokes"]))
        scored.sort(key=lambda r: (r["expected_cost"], r["club_id"], r["aim_azimuth_deg"]))
        result = dict(formula="Expected strokes including replays plus preference-weighted downside.",
                      preference=preference, verified=False, assumptions=True,
                      recommendation=scored[0] if scored else None, alternatives=scored[1:4],
                      candidates_scored=len(scored), caddie_version=VERSION)
        result["choices"] = {
            name: min(scored, key=lambda r: (r["caddie"]["costs"][name], r["club_id"],
                                             r["aim_azimuth_deg"]))["caddie"]
            for name in ("conservative", "aggressive") if scored
        }
    result["sample_count"] = count
    result["note"] = "Each candidate uses a small ballistic sample. It is an estimate, not a measured scoring model."
    return result


def validate_carry(body):
    low, high = body.get("carry_min_yd"), body.get("carry_max_yd")
    for value in (low, high):
        if value is not None and (isinstance(value, bool) or not math.isfinite(float(value)) or float(value) < 0):
            raise ValueError("Use nonnegative, finite carry distances.")
    if low is not None and high is not None and float(low) > float(high):
        raise ValueError("Minimum carry exceeds maximum carry.")


def find_response(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    validate_carry(body)
    request = dict(body)
    request["count"] = min(2000, max(20, int(body.get("count") or 200)))
    cloud, club, _ = _sample_cloud(runtime, request, scoring=True)
    payload = condition_cloud(cloud, body, float(body["aim_azimuth_deg"]))
    center = payload.get("search_center_local")
    if center:
        center_e, center_n = _ground(runtime, center["x"], center["z"])
        payload["search_center"] = {"easting": center_e, "northing": center_n}
        payload["distance_to_search_m"] = (
            (center_e - float(body["easting"])) ** 2 + (center_n - float(body["northing"])) ** 2
        ) ** 0.5
    payload["club_id"] = club["id"]
    payload["hole"] = body.get("hole")
    return payload


def confirm_response(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    if "easting" not in body or "northing" not in body:
        raise ValueError("missing easting, northing")
    from golfseek.sample import sample_height

    if body.get("course_id", runtime.course_id) != runtime.course_id:
        raise ValueError("The selected course has changed.")
    east, north = float(body["easting"]), float(body["northing"])
    if not all(map(math.isfinite, (east, north))) or sample_height(
        runtime.elevation, runtime.valid, runtime.grid, east, north
    ) is None:
        raise ValueError("Pick a point on valid terrain.")
    if body.get("request") is not None:
        validate_carry(body["request"])
    record = dict(body)
    record["surface"] = runtime.resolve(*_local(runtime, east, north))
    record["course_id"] = runtime.course_id
    return confirm_find(runtime.root, record)


def scorecard_document(runtime: Any) -> dict[str, Any]:
    path = runtime.root / "courses" / runtime.course_id / "scorecard.json"
    if not path.is_file():
        raise ValueError(f"no scorecard for {runtime.course_id}")
    return load_scorecard(path)


def yardage_document(runtime: Any, tee_id: str = "double_diamond") -> dict[str, Any]:
    card = scorecard_document(runtime)
    crs = runtime.config.get("horizontal_crs") or "EPSG:26917"
    return yardage_report(runtime.features, card, tee_id=tee_id, horizontal_crs=crs, geometry_crs="EPSG:4326")
