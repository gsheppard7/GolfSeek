"""Turn a player request into the shot JSON the viewer already understands."""

from __future__ import annotations

import json
from typing import Any

from shapely.geometry import Point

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


def _local(runtime: Any, easting: float, northing: float) -> tuple[float, float]:
    return runtime.grid.local_xz(float(easting), float(northing))


def _ground(runtime: Any, x_m: float, z_m: float) -> tuple[float, float]:
    easting = runtime.grid.origin_center_x + float(x_m)
    northing = runtime.grid.origin_center_y - float(z_m)
    return float(easting), float(northing)


def _player(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    player_id = str(body.get("player_id") or "default")
    return load_player(runtime.root / "players" / f"{player_id}.json", player_id=player_id)


def _environment(body: dict[str, Any]) -> dict[str, float]:
    return {
        "wind_speed_m_s": float(body.get("wind_speed_m_s") or 0.0),
        "wind_from_deg": float(body.get("wind_from_deg") or 0.0),
        "temperature_c": float(body.get("temperature_c") or 20.0),
        "pressure_pa": float(body.get("pressure_pa") or 101325.0),
    }


def _course_crs(runtime: Any) -> str:
    return runtime.config.get("horizontal_crs") or "EPSG:26917"


def _pin_xy(runtime: Any, hole: int) -> tuple[float, float] | None:
    return pin_position(runtime.features, int(hole), root=runtime.root, horizontal_crs=_course_crs(runtime))


def _remaining_m(runtime: Any, hole: int | None, easting: float, northing: float) -> float | None:
    if not hole:
        return None
    pin = _pin_xy(runtime, int(hole))
    if pin is None:
        return None
    return float(Point(easting, northing).distance(Point(pin[0], pin[1])))


def _public_shot(runtime: Any, raw: dict[str, Any], body: dict[str, Any], *, club: dict[str, Any] | None) -> dict[str, Any]:
    start_e = float(body["easting"])
    start_n = float(body["northing"])
    start_x, start_z = _local(runtime, start_e, start_n)
    land_e, land_n = _ground(runtime, raw["first_contact"]["x"], raw["first_contact"]["z"])
    rest_e, rest_n = _ground(runtime, raw["rest"]["x"], raw["rest"]["z"])
    hole = body.get("hole")
    remaining = _remaining_m(runtime, int(hole) if hole else None, rest_e, rest_n)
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
        if value <= 0:
            raise ValueError(f"{key} must be positive")
        updated[key] = value
    for key in _PATTERN_KEYS:
        if entry.get(key) is None:
            continue
        value = float(entry[key])
        if value < 0:
            raise ValueError(f"{key} must be zero or positive")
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
    if any(isinstance(value, dict) for value in ranges.values()):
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
        for key in _RANGE_KEYS:
            if incoming.get(key) is None:
                continue
            value = float(incoming[key])
            if value <= 0:
                raise ValueError(f"{key} must be positive")
            club[key] = value
        if float(club.get("max_carry_yd") or 0) < float(club.get("typical_carry_yd") or 0):
            raise ValueError(f"{club.get('id')} max carry must be at least the typical carry")
        for key in _PATTERN_KEYS:
            if incoming.get(key) is None:
                continue
            value = float(incoming[key])
            if value < 0 or (key == "mishit_probability" and value > 1):
                raise ValueError(f"{club.get('id')} {key} is out of range")
            club[key] = value
        club["source"] = "entered_in_viewer"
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


def ballistic_shot(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    from golfseek.ballistics import simulate_ballistic_shot

    player = _player(runtime, body)
    club = club_by_id(player, body.get("club_id")) or club_by_id(player, "driver")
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


def ballistic_cloud(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    player = _player(runtime, body)
    club = club_by_id(player, body.get("club_id")) or club_by_id(player, "driver")
    if club is None or club.get("flight") == "not_modeled":
        raise ValueError("dispersion needs a full-swing club")
    club = apply_club_ranges(club, body)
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
    club, speeds, lie_warnings = apply_lie(club, speeds, runtime.resolve(x_m, z_m))
    if partial:
        lie_warnings.append(
            f"Partial swing aimed at {intended:.0f} yards. The length is assumed, not a measured wedge gapping."
        )
    miss = player.get("miss") if isinstance(player.get("miss"), dict) else {}
    env = _environment(body)
    cloud = sample_dispersion(
        player_club=club,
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
    payload = dispersion_payload(cloud, float(body["aim_azimuth_deg"]))
    payload["club_id"] = club["id"]
    payload["hole"] = body.get("hole")
    payload["rows"] = cloud["rows"]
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
        highlight["seed"] = seed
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
    candidates = build_candidates(
        player,
        start_easting=start_e,
        start_northing=start_n,
        aim_azimuth_deg=float(body.get("aim_azimuth_deg") or 0.0),
        targets=targets,
    )
    count = min(40, max(8, int(body.get("count") or 16)))
    seed = int(body.get("seed") or 7)

    def sample(candidate: dict[str, Any]) -> list[dict[str, Any]]:
        request = dict(body)
        request["club_id"] = candidate["club_id"]
        request["aim_azimuth_deg"] = candidate["aim_azimuth_deg"]
        request.pop("carry_target_yd", None)
        if candidate.get("carry_target_yd") is not None:
            request["carry_target_yd"] = candidate["carry_target_yd"]
        request["count"] = count
        request["seed"] = seed
        cloud = ballistic_cloud(runtime, request)
        samples = []
        for row in cloud.get("rows") or []:
            rest_e, rest_n = _ground(runtime, row["rest_x"], row["rest_z"])
            remaining = _remaining_m(runtime, int(hole) if hole else None, rest_e, rest_n)
            if remaining is None:
                remaining = max(0.0, float(candidate["target_distance_m"]) - float(row["total_m"]))
            samples.append({"surface": row["surface"], "distance_remaining_m": remaining})
        return samples

    preference = str(body.get("preference") or "balanced")
    result = recommend(candidates, sample, preference=preference)
    result["sample_count"] = count
    result["note"] = "Each candidate uses a small ballistic sample. It is an estimate, not a measured scoring model."
    return result


def find_response(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    request = dict(body)
    request["count"] = min(2000, max(20, int(body.get("count") or 200)))
    cloud = ballistic_cloud(runtime, request)
    payload = condition_cloud(
        {
            "rows": cloud["rows"],
            "seed": cloud["seed"],
            "trajectory_count_requested": cloud["trajectory_count_requested"],
            "trajectory_count_completed": len(cloud["rows"]),
            "elapsed_s": cloud["elapsed_s"],
            "dt_s": cloud["integration_dt_s"],
            "note": cloud["note"],
        },
        body,
        float(body["aim_azimuth_deg"]),
    )
    center = payload.get("search_center_local")
    if center:
        center_e, center_n = _ground(runtime, center["x"], center["z"])
        payload["search_center"] = {"easting": center_e, "northing": center_n}
        payload["distance_to_search_m"] = (
            (center_e - float(body["easting"])) ** 2 + (center_n - float(body["northing"])) ** 2
        ) ** 0.5
    payload["club_id"] = cloud.get("club_id")
    payload["hole"] = body.get("hole")
    return payload


def confirm_response(runtime: Any, body: dict[str, Any]) -> dict[str, Any]:
    if "easting" not in body or "northing" not in body:
        raise ValueError("missing easting, northing")
    record = dict(body)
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
