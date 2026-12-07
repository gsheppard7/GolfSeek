"""One aimed shot, a round log, a bag, and small clouds.

Launch numbers are assumptions unless they come from ``bag.json``. Physics
reads the analysis grid only.
"""

from __future__ import annotations

import json
import math
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

from golfseek.features_holes import aim_azimuth_rad_from_projected_delta
from golfseek.grid import GridSpec
from golfseek.lie import lie_at
from golfseek.monte_carlo import LaunchNoiseSpec, simulate_monte_carlo_resting_cloud
from golfseek.projectile import GRAVITY_M_S2, simulate_shot_to_rest

ASSUMED_SPEED_M_S = 45.0
ASSUMED_ANGLE_DEG = 12.0
SCORE_DEFINITION = (
    "Score is the fraction of rests on green or fairway, minus the fraction on water. "
    "It compares aims under the stated noise. It is not a measured recommendation."
)


def aim_deg_from_east(start_e: float, start_n: float, aim_e: float, aim_n: float) -> float:
    """Degrees in the local XZ plane. 0 is east, positive turns toward south."""
    return math.degrees(aim_azimuth_rad_from_projected_delta(aim_e - start_e, aim_n - start_n))


def horizontal_distance_m(start_e: float, start_n: float, aim_e: float, aim_n: float) -> float:
    return float(math.hypot(aim_e - start_e, aim_n - start_n))


def load_bag(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    payload = json.loads(path.read_text())
    for club in payload.get("clubs") or []:
        if "carry_yd" in club or "carry_yards" in club:
            raise ValueError("bag stores carry_m in meters, not yards")
    payload.setdefault("assumptions", True)
    payload["verified"] = False
    return payload


def club_for_carry_m(bag: dict[str, Any] | None, carry_m: float) -> dict[str, Any] | None:
    """Return the bag club whose nominal ``carry_m`` is closest to ``carry_m``."""
    if not bag:
        return None
    best: dict[str, Any] | None = None
    best_delta: float | None = None
    for club in bag.get("clubs") or []:
        nominal = float(club.get("carry_m") or 0.0)
        delta = abs(nominal - float(carry_m))
        if best is None or delta < best_delta:
            best = club
            best_delta = delta
    return best


def club_launch(bag: dict[str, Any] | None, club_id: str | None) -> dict[str, Any]:
    """Numbers for one club. Missing bag or id falls back to the shared assumption."""
    fallback = {
        "club_id": None,
        "speed_m_s": ASSUMED_SPEED_M_S,
        "launch_angle_deg": ASSUMED_ANGLE_DEG,
        "assumption": True,
        "noise": LaunchNoiseSpec(speed_std_m_s=2.0, launch_angle_std_rad=math.radians(1.5), launch_x_std_m=2.5, launch_z_std_m=2.5),
    }
    if not bag or not club_id:
        return fallback
    for club in bag.get("clubs") or []:
        if club.get("id") != club_id:
            continue
        adjustments = bag.get("lie_adjustments") or {}
        return {
            "club_id": club_id,
            "speed_m_s": float(club["speed_m_s"]),
            "launch_angle_deg": float(club["launch_angle_deg"]),
            "carry_m": float(club.get("carry_m") or 0.0),
            "assumption": True,
            "lie_adjustments_enabled": bool(adjustments.get("enabled")),
            "noise": LaunchNoiseSpec(
                speed_std_m_s=float(club.get("speed_std_m_s") or 0.0),
                launch_angle_std_rad=math.radians(float(club.get("launch_angle_std_deg") or 0.0)),
                launch_x_std_m=float(club.get("aim_std_m") or 0.0),
                launch_z_std_m=float(club.get("aim_std_m") or 0.0),
            ),
        }
    return fallback


def apply_lie_adjustment(launch: dict[str, Any], surface_class: str | None, bag: dict[str, Any] | None) -> dict[str, Any]:
    """Default off. An enabled block may scale speed and is still an assumption."""
    out = dict(launch)
    adjustments = (bag or {}).get("lie_adjustments") or {}
    if not adjustments.get("enabled"):
        out["lie_adjustment"] = None
        return out
    factor = float((adjustments.get("speed_scale") or {}).get(surface_class or "", 1.0))
    out["speed_m_s"] = float(out["speed_m_s"]) * factor
    out["lie_adjustment"] = {"surface_class": surface_class, "speed_scale": factor, "assumption": True}
    return out


def fire_shot(
    *,
    easting: float,
    northing: float,
    aim_azimuth_deg: float,
    speed_m_s: float,
    launch_angle_deg: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    hole: int | None = None,
    surface_class_resolver=None,
    vertical_datum: str = "unspecified",
    club_id: str | None = None,
    assumption: bool = True,
    flight_dt_s: float = 0.01,
) -> dict[str, Any]:
    """One shot to rest. ``flight_dt_s`` may be coarser for interaction than the test default."""
    x0, z0 = grid.local_xz(easting, northing)
    state = simulate_shot_to_rest(
        speed_m_s,
        math.radians(launch_angle_deg),
        elevation,
        valid,
        grid,
        base_elevation_m,
        launch_x_m=x0,
        launch_z_m=z0,
        aim_azimuth_rad=math.radians(aim_azimuth_deg),
        surface_class_resolver=surface_class_resolver,
        flight_dt_s=flight_dt_s,
    )
    land_e = grid.origin_center_x + float(state.flight.position_m[0])
    land_n = grid.origin_center_y - float(state.flight.position_m[2])
    rest_e = grid.origin_center_x + float(state.position_m[0])
    rest_n = grid.origin_center_y - float(state.position_m[2])
    carry = horizontal_distance_m(easting, northing, land_e, land_n)
    rest_lie = lie_at(
        elevation,
        valid,
        grid,
        rest_e,
        rest_n,
        vertical_datum=vertical_datum,
        surface_class=state.surface_class_used,
    )
    return {
        "assumptions": assumption,
        "verified": False,
        "hole": hole,
        "club_id": club_id,
        "note": "Launch numbers are assumptions unless a bag file supplied them. Not a measured flight.",
        "launch_assumptions": {
            "speed_m_s": speed_m_s,
            "launch_angle_deg": launch_angle_deg,
            "aim_azimuth_deg_from_east": aim_azimuth_deg,
            "aim_note": "0 degrees is east. Positive aim turns toward south.",
        },
        "start": {"easting": easting, "northing": northing, "local_x_m": x0, "local_z_m": z0},
        "first_contact": {
            "easting": land_e,
            "northing": land_n,
            "local_x_m": float(state.flight.position_m[0]),
            "local_z_m": float(state.flight.position_m[2]),
        },
        "rest": {
            "easting": rest_e,
            "northing": rest_n,
            "local_x_m": float(state.position_m[0]),
            "local_z_m": float(state.position_m[2]),
            "surface_class": state.surface_class_used,
            "elevation_m": rest_lie["elevation_m"],
            "slope": rest_lie["slope"],
            "vertical_datum": vertical_datum,
        },
        "carry_m": carry,
        "water": state.surface_class_used == "water",
    }


def _worker_one(payload: dict[str, Any]) -> tuple[float, float]:
    grid = GridSpec(**payload["grid"])
    elevation = np.asarray(payload["elevation"], dtype=np.float32)
    valid = np.asarray(payload["valid"], dtype=bool)
    state = simulate_shot_to_rest(
        payload["speed"],
        payload["angle"],
        elevation,
        valid,
        grid,
        payload["base"],
        launch_x_m=payload["x"],
        launch_z_m=payload["z"],
        aim_azimuth_rad=payload["aim"],
        flight_dt_s=0.02,
    )
    return float(state.position_m[0]), float(state.position_m[2])


def batch_rest_summary(
    path: Path,
    *,
    count: int,
    workers: int,
    speed_m_s: float,
    launch_angle_deg: float,
    aim_azimuth_deg: float,
    launch_x_m: float,
    launch_z_m: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    seed: int = 0,
) -> dict[str, Any]:
    """Write a thinned resting summary. Timing is for this batch only."""
    rng = np.random.default_rng(seed)
    jobs = []
    for _ in range(count):
        jobs.append(
            {
                "grid": {
                    "crs": grid.crs,
                    "width": grid.width,
                    "height": grid.height,
                    "origin_center_x": grid.origin_center_x,
                    "origin_center_y": grid.origin_center_y,
                    "spacing_x": grid.spacing_x,
                    "spacing_y": grid.spacing_y,
                },
                "elevation": elevation.tolist(),
                "valid": valid.astype(bool).tolist(),
                "base": base_elevation_m,
                "speed": speed_m_s + float(rng.normal(0.0, 0.5)),
                "angle": math.radians(launch_angle_deg),
                "aim": math.radians(aim_azimuth_deg),
                "x": launch_x_m,
                "z": launch_z_m,
            }
        )
    t0 = time.perf_counter()
    if workers > 1 and count > 1:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            rests = list(pool.map(_worker_one, jobs))
    else:
        rests = [_worker_one(job) for job in jobs]
    elapsed = time.perf_counter() - t0
    xs = [item[0] for item in rests]
    zs = [item[1] for item in rests]
    summary = {
        "verified": False,
        "assumptions": True,
        "trajectory_count": count,
        "workers": workers,
        "elapsed_s": elapsed,
        "note": "Synthetic or declared batch timing. Not a full-course 100k benchmark. Search region, not a found ball.",
        "resting_local_x_m": xs[:50],
        "resting_local_z_m": zs[:50],
        "thinned": len(xs) > 50,
    }
    path.write_text(json.dumps(summary))
    return summary


def cloud_for_shot(
    *,
    easting: float,
    northing: float,
    aim_azimuth_deg: float,
    speed_m_s: float,
    launch_angle_deg: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    noise: LaunchNoiseSpec,
    count: int = 40,
    seed: int = 1,
    surface_class_resolver=None,
) -> dict[str, Any]:
    x0, z0 = grid.local_xz(easting, northing)
    cloud = simulate_monte_carlo_resting_cloud(
        speed_m_s,
        math.radians(launch_angle_deg),
        elevation,
        valid,
        grid,
        base_elevation_m,
        noise=noise,
        trajectory_count=count,
        seed=seed,
        launch_x_m=x0,
        launch_z_m=z0,
        aim_azimuth_rad=math.radians(aim_azimuth_deg),
        surface_class_resolver=surface_class_resolver,
    )
    modes = []
    for mode in cloud.modes:
        modes.append(
            {
                "mode_index": mode.mode_index,
                "point_count": mode.point_count,
                "fraction_of_total": mode.fraction_of_total,
                "disk_containing_50": {
                    "center_local_x_m": mode.disk_containing_50.center_x_m,
                    "center_local_z_m": mode.disk_containing_50.center_z_m,
                    "radius_m": mode.disk_containing_50.radius_m,
                },
                "disk_containing_90": {
                    "center_local_x_m": mode.disk_containing_90.center_x_m,
                    "center_local_z_m": mode.disk_containing_90.center_z_m,
                    "radius_m": mode.disk_containing_90.radius_m,
                },
            }
        )
    return {
        "note": "Draws around the stated launch. Not a measured pattern. Search region, not the ball.",
        "trajectory_count_completed": cloud.trajectory_count_completed,
        "resting_local_x_m": [float(value) for value in cloud.resting_x_m],
        "resting_local_z_m": [float(value) for value in cloud.resting_z_m],
        "modes": modes,
        "search_region": "50% and 90% disks per mode",
    }


def surface_mix(rest_classes: list[str]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    for name in rest_classes:
        counts[name] = counts.get(name, 0) + 1
    uncertain = counts.get("water", 0) + counts.get("bunker", 0)
    return {
        "counts": counts,
        "higher_search_uncertainty": uncertain,
        "note": "Water and bunker rests widen the search. The disk center is not the ball.",
    }


def rank_aims(
    *,
    easting: float,
    northing: float,
    aim_azimuths_deg: list[float],
    speed_m_s: float,
    launch_angle_deg: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    noise: LaunchNoiseSpec,
    count: int,
    surface_class_resolver,
    seed: int = 2,
) -> dict[str, Any]:
    ranked = []
    for index, aim in enumerate(aim_azimuths_deg):
        cloud = cloud_for_shot(
            easting=easting,
            northing=northing,
            aim_azimuth_deg=aim,
            speed_m_s=speed_m_s,
            launch_angle_deg=launch_angle_deg,
            elevation=elevation,
            valid=valid,
            grid=grid,
            base_elevation_m=base_elevation_m,
            noise=noise,
            count=count,
            seed=seed + index,
            surface_class_resolver=surface_class_resolver,
        )
        classes = []
        if surface_class_resolver is not None:
            for x_m, z_m in zip(cloud["resting_local_x_m"], cloud["resting_local_z_m"], strict=False):
                classes.append(surface_class_resolver(x_m, z_m))
        mix = surface_mix(classes)
        total = max(1, sum(mix["counts"].values()))
        good = mix["counts"].get("green", 0) + mix["counts"].get("fairway", 0)
        water = mix["counts"].get("water", 0)
        score = good / total - water / total
        ranked.append({"aim_azimuth_deg_from_east": aim, "score": score, "counts": mix["counts"]})
    ranked.sort(key=lambda row: row["score"], reverse=True)
    return {"score_definition": SCORE_DEFINITION, "aims": ranked, "verified": False}


def green_drop_m(
    *,
    easting: float,
    northing: float,
    downhill_azimuth_deg_from_north: float,
    polygon,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
) -> dict[str, Any]:
    """Walk 1 m steps downhill until the point leaves the polygon."""
    from shapely.geometry import Point

    start = sample_height_or_none(elevation, valid, grid, easting, northing)
    azimuth = math.radians(downhill_azimuth_deg_from_north)
    east_step = math.sin(azimuth)
    north_step = math.cos(azimuth)
    cursor_e, cursor_n = easting, northing
    for _ in range(400):
        nxt_e = cursor_e + east_step
        nxt_n = cursor_n + north_step
        if not polygon.covers(Point(nxt_e, nxt_n)):
            break
        cursor_e, cursor_n = nxt_e, nxt_n
    end = sample_height_or_none(elevation, valid, grid, cursor_e, cursor_n)
    drop = None if start is None or end is None else start - end
    return {
        "downhill_azimuth_deg_from_north": downhill_azimuth_deg_from_north,
        "drop_m": drop,
        "distance_m": horizontal_distance_m(easting, northing, cursor_e, cursor_n),
        "note": "Grid measurement along the downhill azimuth to the polygon edge. Not a Stimpmeter reading.",
    }


def sample_height_or_none(elevation, valid, grid, easting, northing) -> float | None:
    from golfseek.sample import sample_height

    return sample_height(elevation, valid, grid, easting, northing)


def hole_book(
    doc: dict[str, Any],
    elevation,
    valid,
    grid: GridSpec,
    *,
    geometry_crs: str = "EPSG:4326",
    horizontal_crs: str = "EPSG:26917",
) -> dict[str, Any]:
    """Tee-to-green distance and hazard counts from polygons that exist."""
    from collections import defaultdict

    from shapely.geometry import shape
    from shapely.ops import transform as shp_transform
    from shapely.ops import unary_union

    from golfseek.crsutil import transform_xy

    def _as_grid(geom):
        if geometry_crs == horizontal_crs:
            return geom

        def _project(x, y, z=None):
            return transform_xy(geometry_crs, horizontal_crs, float(x), float(y))

        return shp_transform(_project, geom)

    grouped: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        hole = props.get("hole")
        geom = feature.get("geometry")
        if hole is None or not geom:
            continue
        try:
            hole_n = int(hole)
        except (TypeError, ValueError):
            continue
        name = str(props.get("class") or "")
        grouped[hole_n][name].append(_as_grid(shape(geom)))
    holes = []
    for hole in range(1, 19):
        classes = grouped.get(hole, {})
        tee = unary_union(classes["tee"]) if classes.get("tee") else None
        green = unary_union(classes["green"]) if classes.get("green") else None
        distance = None
        elev_change = None
        if tee is not None and green is not None and not tee.is_empty and not green.is_empty:
            distance = float(tee.centroid.distance(green.centroid))
            tee_h = sample_height_or_none(elevation, valid, grid, tee.centroid.x, tee.centroid.y)
            green_h = sample_height_or_none(elevation, valid, grid, green.centroid.x, green.centroid.y)
            if tee_h is not None and green_h is not None:
                elev_change = green_h - tee_h
        holes.append(
            {
                "hole": hole,
                "tee_to_green_m": distance,
                "elevation_change_m": elev_change,
                "bunker_count": len(classes.get("bunker") or []),
                "water": bool(classes.get("water")),
            }
        )
    return {
        "verified": False,
        "note": "Distances and counts from the playing polygons and the analysis grid. No invented yardage.",
        "holes": holes,
    }


def next_tee_after_green(rest_class: str, hole: int | None, tee_by_hole: dict[int, dict[str, float]]) -> dict[str, Any] | None:
    """Offer the next tee only when the rest is on the green."""
    if rest_class != "green" or hole is None:
        return None
    nxt = hole + 1
    if nxt > 18:
        return {"hole": None, "note": "Round complete. No next tee."}
    tee = tee_by_hole.get(nxt)
    if tee is None:
        return {
            "hole": nxt,
            "tee": None,
            "note": f"Hole {nxt} has no tee polygon. Click a start.",
        }
    return {"hole": nxt, "tee": tee, "note": "Next hole tee from the playing map. Not a surveyed tee."}


def round_path(root: Path, course_id: str) -> Path:
    return root / "data" / "processed" / course_id / "round.json"


def empty_round(course_id: str) -> dict[str, Any]:
    return {"course_id": course_id, "assumptions": True, "verified": False, "shots": []}


def load_round(root: Path, course_id: str) -> dict[str, Any]:
    path = round_path(root, course_id)
    if not path.is_file():
        return empty_round(course_id)
    return json.loads(path.read_text())


def append_round_shot(root: Path, course_id: str, shot: dict[str, Any]) -> dict[str, Any]:
    payload = load_round(root, course_id)
    payload["assumptions"] = True
    payload["verified"] = False
    payload.setdefault("shots", []).append(shot)
    path = round_path(root, course_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload))
    return payload


def clear_round_hole(root: Path, course_id: str, hole: int) -> dict[str, Any]:
    payload = load_round(root, course_id)
    payload["shots"] = [shot for shot in payload.get("shots") or [] if shot.get("hole") != hole]
    payload["verified"] = False
    round_path(root, course_id).write_text(json.dumps(payload))
    return payload


def vacuum_carry_m(speed_m_s: float, launch_angle_deg: float) -> float:
    """Flat vacuum range. A terrain carry that differs is reported, not rewritten."""
    angle = math.radians(launch_angle_deg)
    return speed_m_s * speed_m_s * math.sin(2.0 * angle) / GRAVITY_M_S2
