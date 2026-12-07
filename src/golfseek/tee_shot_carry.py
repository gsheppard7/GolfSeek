"""T69–T70 — tee-shot carry search and tee-shots.json export."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from shapely.geometry import Point

from golfseek.assumed_shot import (
    ASSUMED_LAUNCH_ANGLE_DEG,
    MAX_ROLL_M,
    features_doc_for_course,
    load_prepared_package,
    vacuum_speed_for_carry_m,
)
from golfseek.config import find_root, load_course
from golfseek.features_holes import (
    HOLE_MAX,
    HOLE_MIN,
    aim_azimuth_rad_from_projected_delta,
    holes_with_tee_fairway_and_green,
    numbered_green_union,
    tee_first_shot_aim_azimuth_rad,
    tee_first_shot_start,
)
from golfseek.grid import GridSpec
from golfseek.lie import lie_at
from golfseek.projectile import simulate_shot_to_rest
from golfseek.round_shot import club_for_carry_m, horizontal_distance_m, load_bag
from golfseek.surface_lookup import SurfacePolygonLookup

TEE_SHOT_CARRY_NOTE = (
    "Launch speed along the green aim is a terrain physics assumption. "
    "It is not a measured tee shot or launch-monitor result."
)

TEE_SHOTS_FILE_NOTE = (
    "Tee shots start on the traced tee polygon, aim at the green centroid, "
    "and pick launch speed along that line to prefer a fairway or green rest "
    "close to the green. When the first rest is not on the green, one second "
    "shot is planned from that rest with the same preferences. "
    "This is not a measured ball flight or a search result."
)

TEE_SHOT_REST_SUMMARY_NOTE = (
    "Counts are where each hole's assumed tee shot (shot 1) came to rest. "
    "These are terrain physics assumptions, not a measured pattern and not a search result."
)

PREFERRED_REST_CLASSES = frozenset({"fairway", "green"})
UNFAVORABLE_REST_CLASSES = frozenset({"water", "bunker"})
DEFAULT_FLIGHT_DT_S = 0.02
# Flat vacuum carry fractions along tee-to-green distance (handful of candidates).
CARRY_DISTANCE_FRACTIONS = (0.45, 0.6, 0.75, 0.9, 1.05, 1.2)
# When no carry along the green-centroid aim rests on fairway or green, try these (degrees).
CENTROID_AIM_OFFSETS_DEG = (-6.0, -3.0, 0.0, 3.0, 6.0)

NO_BAG_CLUB_NOTE = (
    "No bag file; carry-search launch speed and launch angle are kept. "
    "Rest and carry_m come from the physics step, not a named club."
)
BAG_CLUB_NOTE = (
    "Nearest bag club by nominal carry_m to simulated carry. "
    "Rest and carry_m stay from the carry search; club speed and angle are assumptions."
)

SECOND_SHOT_CARRY_NOTE = (
    "Second-shot launch along the green aim is a terrain physics assumption. "
    "It is not a measured approach shot or launch-monitor result."
)


def attach_bag_club_to_tee_shot(record: dict[str, Any], bag: dict[str, Any] | None) -> None:
    """Pick the closest bag club by carry; mutate ``record`` launch fields in place."""
    launch = record["launch_assumptions"]
    club = club_for_carry_m(bag, float(record["carry_m"]))
    if club is None:
        record["club_id"] = None
        launch["bag_note"] = NO_BAG_CLUB_NOTE
        return
    record["club_id"] = club["id"]
    launch["speed_m_s"] = float(club["speed_m_s"])
    launch["launch_angle_deg"] = float(club["launch_angle_deg"])
    launch["bag_note"] = BAG_CLUB_NOTE


def horizontal_distance_to_green_m(green, easting: float, northing: float) -> float:
    """Horizontal meters from a point to the green polygon in the course CRS.

    A rest inside the green returns 0. Outside points use boundary distance, not
    centroid or scorecard yardage.
    """
    return float(green.distance(Point(easting, northing)))


def _distance_to_green_m(green, easting: float, northing: float) -> float:
    return horizontal_distance_to_green_m(green, easting, northing)


def _aim_from_point_toward_green_rad(
    start_e: float,
    start_n: float,
    green,
) -> float:
    gx, gy = float(green.centroid.x), float(green.centroid.y)
    return aim_azimuth_rad_from_projected_delta(gx - start_e, gy - start_n)


def _tee_shot_candidate_rank(candidate: dict[str, Any]) -> tuple[int, float]:
    """Prefer fairway or green, then other lies, then water or bunker; tie-break nearer the green."""
    rest_class = candidate["rest_class"]
    if rest_class in PREFERRED_REST_CLASSES:
        tier = 0
    elif rest_class in UNFAVORABLE_REST_CLASSES:
        tier = 2
    else:
        tier = 1
    return tier, candidate["distance_to_green_m"]


def candidate_speeds_for_tee_shot_m_s(
    tee_e: float,
    tee_n: float,
    green,
    *,
    launch_angle_rad: float,
) -> list[float]:
    """A small set of launch speeds bracketing the horizontal tee-to-green span."""
    dist_m = _distance_to_green_m(green, tee_e, tee_n)
    if dist_m < 1.0:
        dist_m = float(green.centroid.distance(Point(tee_e, tee_n)))
    speeds: set[float] = set()
    for frac in CARRY_DISTANCE_FRACTIONS:
        carry_m = max(20.0, frac * dist_m)
        speeds.add(round(vacuum_speed_for_carry_m(carry_m, launch_angle_rad), 3))
    return sorted(speeds)


def _resolver_from_lookup(lookup: SurfacePolygonLookup, grid: GridSpec):
    def _resolve(x_east: float, z_south: float) -> str:
        easting = grid.origin_center_x + x_east
        northing = grid.origin_center_y - z_south
        return lookup.surface_class_at(easting, northing)

    return _resolve


def _tee_shot_candidates_along_aim(
    *,
    tee_e: float,
    tee_n: float,
    green,
    aim_azimuth_rad: float,
    aim_offset_deg: float,
    speeds: list[float],
    launch_angle_rad: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    lookup: SurfacePolygonLookup,
    flight_dt_s: float,
    max_roll_distance_m: float,
) -> list[dict[str, Any]]:
    launch_x, launch_z = grid.local_xz(tee_e, tee_n)
    resolver = _resolver_from_lookup(lookup, grid)
    candidates: list[dict[str, Any]] = []
    for speed_m_s in speeds:
        try:
            rest_state = simulate_shot_to_rest(
                speed_m_s,
                launch_angle_rad,
                elevation,
                valid,
                grid,
                base_elevation_m,
                launch_x_m=launch_x,
                launch_z_m=launch_z,
                aim_azimuth_rad=aim_azimuth_rad,
                surface_class_resolver=resolver,
                default_surface_without_grid="unknown",
                flight_dt_s=flight_dt_s,
                max_roll_distance_m=max_roll_distance_m,
            )
        except ValueError:
            continue
        land_e = grid.origin_center_x + float(rest_state.flight.position_m[0])
        land_n = grid.origin_center_y - float(rest_state.flight.position_m[2])
        rest_e = grid.origin_center_x + float(rest_state.position_m[0])
        rest_n = grid.origin_center_y - float(rest_state.position_m[2])
        rest_class = lookup.surface_class_at(rest_e, rest_n)
        dist_green = _distance_to_green_m(green, rest_e, rest_n)
        candidates.append(
            {
                "speed_m_s": speed_m_s,
                "carry_m": horizontal_distance_m(tee_e, tee_n, land_e, land_n),
                "rest_easting": rest_e,
                "rest_northing": rest_n,
                "rest_class": rest_class,
                "distance_to_green_m": dist_green,
                "on_preferred": rest_class in PREFERRED_REST_CLASSES,
                "aim_offset_deg": aim_offset_deg,
                "aim_azimuth_rad": aim_azimuth_rad,
            }
        )
    return candidates


def _pick_best_shot_along_green_aim(
    *,
    start_e: float,
    start_n: float,
    green,
    centroid_aim_rad: float,
    speeds: list[float],
    launch_angle_rad: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    lookup: SurfacePolygonLookup,
    flight_dt_s: float,
    max_roll_distance_m: float,
) -> tuple[dict[str, Any], list[float]] | None:
    """Return the best carry-search candidate and aim_offsets_deg_tried, or None."""
    sim_kwargs = dict(
        tee_e=start_e,
        tee_n=start_n,
        green=green,
        speeds=speeds,
        launch_angle_rad=launch_angle_rad,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=base_elevation_m,
        lookup=lookup,
        flight_dt_s=flight_dt_s,
        max_roll_distance_m=max_roll_distance_m,
    )
    direct_candidates = _tee_shot_candidates_along_aim(
        aim_azimuth_rad=centroid_aim_rad,
        aim_offset_deg=0.0,
        **sim_kwargs,
    )
    if any(c["on_preferred"] for c in direct_candidates):
        candidates = direct_candidates
        aim_offsets_deg_tried = [0.0]
    else:
        candidates = []
        for offset_deg in CENTROID_AIM_OFFSETS_DEG:
            offset_rad = math.radians(offset_deg)
            candidates.extend(
                _tee_shot_candidates_along_aim(
                    aim_azimuth_rad=centroid_aim_rad + offset_rad,
                    aim_offset_deg=offset_deg,
                    **sim_kwargs,
                )
            )
        aim_offsets_deg_tried = list(CENTROID_AIM_OFFSETS_DEG)

    if not candidates:
        return None
    chosen = min(candidates, key=_tee_shot_candidate_rank)
    return chosen, aim_offsets_deg_tried


def _start_dict_from_lie(
    start_e: float,
    start_n: float,
    surface_class: str,
    tee_start_lie: dict[str, Any] | None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "easting": start_e,
        "northing": start_n,
        "surface_class": surface_class,
    }
    if tee_start_lie is None:
        return out
    out["elevation_m"] = tee_start_lie["elevation_m"]
    out["vertical_datum"] = tee_start_lie["vertical_datum"]
    out["slope"] = tee_start_lie["slope"]
    return out


def _shot_record_from_carry_search(
    *,
    hole: int,
    shot: int,
    start_e: float,
    start_n: float,
    green,
    centroid_aim_rad: float,
    chosen: dict[str, Any],
    aim_offsets_deg_tried: list[float],
    speeds: list[float],
    launch_angle_rad: float,
    lookup: SurfacePolygonLookup,
    flight_dt_s: float,
    note: str,
    tee_distance_to_green_m: float | None,
    bag: dict[str, Any] | None,
    aim_note: str | None = None,
    tee_start_lie: dict[str, Any] | None = None,
) -> dict[str, Any]:
    used_aim_rad = chosen["aim_azimuth_rad"]
    left_fairway = not chosen["on_preferred"]
    rest_is_water = chosen["rest_class"] == "water"
    full_note = note
    if rest_is_water:
        full_note = f"{note} Chosen rest is in water."

    launch_assumptions: dict[str, Any] = {
        "speed_m_s": chosen["speed_m_s"],
        "launch_angle_deg": math.degrees(launch_angle_rad),
        "aim_azimuth_deg_from_east": math.degrees(used_aim_rad),
        "aim_offset_deg_from_green_centroid": chosen["aim_offset_deg"],
        "aim_offsets_deg_tried": aim_offsets_deg_tried,
        "centroid_aim_azimuth_deg_from_east": math.degrees(centroid_aim_rad),
        "aim_note": aim_note
        or (
            "From start toward green centroid; positive turns toward south. "
            "When the centroid line cannot rest on fairway or green, small aim offsets "
            "are compared under the same launch assumptions; this is not a claimed line."
        ),
        "candidate_speeds_m_s": speeds,
        "flight_dt_s": flight_dt_s,
    }

    rest_e = float(chosen["rest_easting"])
    rest_n = float(chosen["rest_northing"])
    rest_class = chosen["rest_class"]
    rest_dist_green = horizontal_distance_to_green_m(green, rest_e, rest_n)

    record: dict[str, Any] = {
        "assumptions": True,
        "verified": False,
        "shot": shot,
        "note": full_note,
        "water": rest_is_water,
        "hole": hole,
        "left_fairway": left_fairway,
        "launch_assumptions": launch_assumptions,
        "start": _start_dict_from_lie(
            start_e,
            start_n,
            lookup.surface_class_at(start_e, start_n),
            tee_start_lie if shot == 1 else None,
        ),
        "carry_m": chosen["carry_m"],
        "rest": {
            "easting": rest_e,
            "northing": rest_n,
            "surface_class": rest_class,
        },
        "distance_to_green_m": rest_dist_green,
    }
    if tee_distance_to_green_m is not None:
        record["tee_distance_to_green_m"] = tee_distance_to_green_m
    attach_bag_club_to_tee_shot(record, bag)
    return record


def choose_second_shot_from_first_tee_shot(
    first_shot: dict[str, Any],
    *,
    features_doc: dict[str, Any],
    grid: GridSpec,
    elevation: np.ndarray,
    valid: np.ndarray,
    base_elevation_m: float,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    launch_angle_rad: float | None = None,
    flight_dt_s: float = DEFAULT_FLIGHT_DT_S,
    max_roll_distance_m: float = MAX_ROLL_M,
    bag: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Plan one approach shot from the first tee-shot rest; None when already on the green."""
    if first_shot.get("rest", {}).get("surface_class") == "green":
        return None

    hole = first_shot.get("hole")
    if not isinstance(hole, int):
        return None

    rest = first_shot.get("rest")
    start = first_shot.get("start")
    if not isinstance(rest, dict) or not isinstance(start, dict):
        return None

    start_e = float(rest["easting"])
    start_n = float(rest["northing"])

    green = numbered_green_union(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    if green is None or green.is_empty:
        return None

    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)

    lookup = SurfacePolygonLookup.from_features_doc(
        features_doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    centroid_aim_rad = _aim_from_point_toward_green_rad(start_e, start_n, green)
    speeds = candidate_speeds_for_tee_shot_m_s(
        start_e, start_n, green, launch_angle_rad=launch_angle_rad
    )
    picked = _pick_best_shot_along_green_aim(
        start_e=start_e,
        start_n=start_n,
        green=green,
        centroid_aim_rad=centroid_aim_rad,
        speeds=speeds,
        launch_angle_rad=launch_angle_rad,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=base_elevation_m,
        lookup=lookup,
        flight_dt_s=flight_dt_s,
        max_roll_distance_m=max_roll_distance_m,
    )
    if picked is None:
        return None
    chosen, aim_offsets_deg_tried = picked
    tee_dist = first_shot.get("tee_distance_to_green_m")
    if tee_dist is None and "start" in first_shot:
        tee_e = float(first_shot["start"]["easting"])
        tee_n = float(first_shot["start"]["northing"])
        tee_dist = _distance_to_green_m(green, tee_e, tee_n)

    return _shot_record_from_carry_search(
        hole=hole,
        shot=2,
        start_e=start_e,
        start_n=start_n,
        green=green,
        centroid_aim_rad=centroid_aim_rad,
        chosen=chosen,
        aim_offsets_deg_tried=aim_offsets_deg_tried,
        speeds=speeds,
        launch_angle_rad=launch_angle_rad,
        lookup=lookup,
        flight_dt_s=flight_dt_s,
        note=SECOND_SHOT_CARRY_NOTE,
        tee_distance_to_green_m=float(tee_dist) if tee_dist is not None else None,
        bag=bag,
    )


def choose_tee_shot_rest_along_green_aim(
    *,
    features_doc: dict[str, Any],
    hole: int,
    grid: GridSpec,
    elevation: np.ndarray,
    valid: np.ndarray,
    base_elevation_m: float,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    launch_angle_rad: float | None = None,
    flight_dt_s: float = DEFAULT_FLIGHT_DT_S,
    max_roll_distance_m: float = MAX_ROLL_M,
    bag: dict[str, Any] | None = None,
    vertical_datum: str = "unspecified",
) -> dict[str, Any] | None:
    """Pick a tee-shot rest from several speeds along the green aim; None when tee or green is missing."""
    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)

    start = tee_first_shot_start(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    aim_rad = tee_first_shot_aim_azimuth_rad(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    green = numbered_green_union(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    if start is None or aim_rad is None or green is None or green.is_empty:
        return None

    tee_e, tee_n = start
    lookup = SurfacePolygonLookup.from_features_doc(
        features_doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    tee_start_lie = lie_at(
        elevation,
        valid,
        grid,
        tee_e,
        tee_n,
        vertical_datum=vertical_datum,
        surface_class=lookup.surface_class_at(tee_e, tee_n),
    )
    if tee_start_lie["elevation_m"] is None or tee_start_lie["slope"] is None:
        return None
    speeds = candidate_speeds_for_tee_shot_m_s(
        tee_e, tee_n, green, launch_angle_rad=launch_angle_rad
    )
    picked = _pick_best_shot_along_green_aim(
        start_e=tee_e,
        start_n=tee_n,
        green=green,
        centroid_aim_rad=aim_rad,
        speeds=speeds,
        launch_angle_rad=launch_angle_rad,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=base_elevation_m,
        lookup=lookup,
        flight_dt_s=flight_dt_s,
        max_roll_distance_m=max_roll_distance_m,
    )
    if picked is None:
        return None
    chosen, aim_offsets_deg_tried = picked
    tee_dist_green = _distance_to_green_m(green, tee_e, tee_n)
    return _shot_record_from_carry_search(
        hole=hole,
        shot=1,
        start_e=tee_e,
        start_n=tee_n,
        green=green,
        centroid_aim_rad=aim_rad,
        chosen=chosen,
        aim_offsets_deg_tried=aim_offsets_deg_tried,
        speeds=speeds,
        launch_angle_rad=launch_angle_rad,
        lookup=lookup,
        flight_dt_s=flight_dt_s,
        note=TEE_SHOT_CARRY_NOTE,
        tee_distance_to_green_m=tee_dist_green,
        bag=bag,
        aim_note=(
            "From tee toward green centroid; positive turns toward south. "
            "When the centroid line cannot rest on fairway or green, small aim offsets "
            "are compared under the same launch assumptions; this is not a claimed line."
        ),
        tee_start_lie=tee_start_lie,
    )


def summarize_tee_shot_rests(shots: list[dict[str, Any]]) -> dict[str, Any]:
    """Count shot-1 rest surface classes (one assumed tee shot per hole)."""
    counts: dict[str, int] = {}
    tee_shot_count = 0
    for shot in shots:
        if shot.get("shot") != 1:
            continue
        tee_shot_count += 1
        rest_class = shot["rest"]["surface_class"]
        counts[rest_class] = counts.get(rest_class, 0) + 1
    return {
        "tee_shot_count": tee_shot_count,
        "counts": counts,
        "water": counts.get("water", 0),
        "bunker": counts.get("bunker", 0),
        "note": TEE_SHOT_REST_SUMMARY_NOTE,
    }


def validate_tee_shot_record(record: dict[str, Any]) -> None:
    """Raise AssertionError when a tee-shot record is missing required fields."""
    assert record.get("assumptions") is True, "assumptions must be true"
    assert record.get("verified") is False, "verified must be false"
    assert isinstance(record.get("hole"), int)
    shot_n = record.get("shot")
    if shot_n is not None:
        assert shot_n in (1, 2)
    start = record.get("start")
    assert isinstance(start, dict)
    assert "easting" in start and "northing" in start and "surface_class" in start
    if shot_n == 1:
        assert isinstance(start.get("elevation_m"), (int, float))
        assert isinstance(start.get("vertical_datum"), str) and start["vertical_datum"].strip()
        slope = start.get("slope")
        assert isinstance(slope, dict)
        for key in (
            "slope_rise_over_run",
            "slope_percent",
            "slope_deg",
            "downhill_azimuth_deg_from_north",
            "dz_deast",
            "dz_dsouth",
        ):
            assert key in slope
    rest = record.get("rest")
    assert isinstance(rest, dict)
    assert "easting" in rest and "northing" in rest and "surface_class" in rest
    launch = record.get("launch_assumptions")
    assert isinstance(launch, dict)
    assert "speed_m_s" in launch
    assert "launch_angle_deg" in launch
    assert "aim_azimuth_deg_from_east" in launch
    assert isinstance(launch.get("aim_offset_deg_from_green_centroid"), (int, float))
    offsets = launch.get("aim_offsets_deg_tried")
    assert isinstance(offsets, list) and offsets
    assert isinstance(record.get("carry_m"), (int, float))
    dist_green = record.get("distance_to_green_m")
    assert isinstance(dist_green, (int, float))
    assert dist_green >= 0
    if rest.get("surface_class") == "green":
        assert dist_green == 0.0, "rest on green must record zero distance to the green"
    assert isinstance(record.get("left_fairway"), bool)
    assert isinstance(record.get("water"), bool)
    if record.get("water"):
        assert "water" in record.get("note", "").lower()
    assert "club_id" in record
    bag_note = launch.get("bag_note")
    assert isinstance(bag_note, str) and bag_note.strip()


def write_tee_shots_json(
    root: Path,
    course_id: str,
    *,
    first_hole: int = HOLE_MIN,
    last_hole: int = HOLE_MAX,
    flight_dt_s: float = DEFAULT_FLIGHT_DT_S,
) -> Path:
    """Write tee-shot results for holes with tee, fairway, and green on the playing map."""
    config = load_course(root, course_id)
    processed = root / "data" / "processed" / course_id
    grid, elevation, valid, base, manifest = load_prepared_package(processed)
    vertical_datum = str(manifest.get("vertical_datum") or "unspecified")
    features_doc = features_doc_for_course(root, course_id, processed)
    from golfseek.playing import course_features_path

    features_path = course_features_path(root, course_id)
    horizontal_crs = config.get("horizontal_crs") or "EPSG:26917"
    bag = load_bag(root / "courses" / course_id / "bag.json")
    playable = set(holes_with_tee_fairway_and_green(features_doc))

    missing: list[int] = []
    shots: list[dict[str, Any]] = []
    for hole in range(first_hole, last_hole + 1):
        if hole not in playable:
            missing.append(hole)
            continue
        result = choose_tee_shot_rest_along_green_aim(
            features_doc=features_doc,
            hole=hole,
            grid=grid,
            elevation=elevation,
            valid=valid,
            base_elevation_m=base,
            horizontal_crs=horizontal_crs,
            geometry_crs="EPSG:4326",
            flight_dt_s=flight_dt_s,
            bag=bag,
            vertical_datum=vertical_datum,
        )
        if result is None:
            missing.append(hole)
            continue
        shots.append(result)
        second = choose_second_shot_from_first_tee_shot(
            result,
            features_doc=features_doc,
            grid=grid,
            elevation=elevation,
            valid=valid,
            base_elevation_m=base,
            horizontal_crs=horizontal_crs,
            geometry_crs="EPSG:4326",
            flight_dt_s=flight_dt_s,
            bag=bag,
        )
        if second is not None:
            shots.append(second)

    payload: dict[str, Any] = {
        "assumptions": True,
        "verified": False,
        "note": TEE_SHOTS_FILE_NOTE,
        "course_id": course_id,
        "horizontal_crs": horizontal_crs,
        "features_path": str(features_path.relative_to(root)),
        "missing_holes": missing,
        "tee_shot_rest_summary": summarize_tee_shot_rests(shots),
        "shots": shots,
    }
    out_path = processed / "tee-shots.json"
    out_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return out_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Write tee shots (tee start, green aim, carry search) for a prepared course.",
    )
    parser.add_argument("--course", required=True)
    args = parser.parse_args(argv)
    root = find_root()
    out = write_tee_shots_json(root, args.course)
    payload = json.loads(out.read_text(encoding="utf-8"))
    print(
        f"Wrote {out} ({len(payload['shots'])} shots, missing {payload['missing_holes']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())