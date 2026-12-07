"""Deterministic assumed shots on prepared terrain (Gate D / T25).

Launch speed, angle, and aim are labeled assumptions. Bounce and roll use
polygon surface-class lookup when a features GeoJSON is available.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np

from golfseek.config import find_root, load_course
from golfseek.crsutil import transform_xy
from golfseek.features_holes import (
    HOLE_MAX,
    HOLE_MIN,
    all_numbered_fairways_present,
    centroid_to_far_fairway_aim_azimuth_rad,
    fairway_farthest_boundary_point_from_centroid,
    holes_with_tee_fairway_and_green,
    interior_point_in_numbered_fairway,
    numbered_fairway_union,
)
from golfseek.grid import GridSpec, grid_spec_from_manifest, point_in_projected_bounds
from golfseek.monte_carlo import (
    LaunchNoiseSpec,
    monte_carlo_cloud_to_json,
    simulate_monte_carlo_resting_cloud,
)
from golfseek.projectile import GRAVITY_M_S2, simulate_shot_to_rest
from golfseek.surface_lookup import SurfacePolygonLookup

SHOT_NOTE = (
    "Launch speed, angle, and aim are assumptions for terrain physics tests. "
    "They are not calibrated to a golf ball or launch monitor. "
    "The start point lies inside the numbered fairway polygon; it is not a tee location."
)
START_NOTE = "Inside the numbered fairway polygon; not a tee location."
AIM_NOTE = (
    "Aim azimuth from the fairway centroid toward the boundary point farthest from "
    "that centroid. This is a stand-in because tee and green ends are not verified."
)

PLAYING_SHOT_NOTE = (
    "Launch speed along the green aim is a terrain physics assumption. "
    "The start lies on the traced tee polygon and aim is toward the green centroid. "
    "This is not a measured ball flight, launch-monitor result, or search pattern."
)
PLAYING_START_NOTE = "On the numbered tee polygon from the playing map; not a measured lie."
PLAYING_AIM_NOTE = (
    "Aim from the tee toward the green centroid (0° east, positive toward south). "
    "Launch speed is chosen along that line to prefer a fairway or green rest near the green."
)
PLAYING_SHOTS_FILE_NOTE = (
    "Shots start on the tee polygon, aim at the green centroid, and use the "
    "fairway-constrained carry search from golfseek.tee_shot_carry. "
    "This is not a measured ball flight or a search result."
)

# Shared assumed driver-like launch; not fitted to Sand Ridge or any ball.
# 45 m/s only carries about 87 m. A 300-yard driver is the cap, then shortened
# to the fairway so the shot does not fly the whole property.
ASSUMED_LAUNCH_SPEED_M_S = 45.0
ASSUMED_LAUNCH_ANGLE_DEG = 12.0
DRIVER_CARRY_CAP_M = 300 * 0.9144
MAX_ROLL_M = 40 * 0.9144


def vacuum_speed_for_carry_m(carry_m: float, launch_angle_rad: float) -> float:
    """Speed whose flat vacuum range is ``carry_m``. Not a measured ball speed."""
    sine = math.sin(2.0 * launch_angle_rad)
    if sine <= 1e-6:
        raise ValueError("launch angle cannot produce a range")
    return math.sqrt(max(carry_m, 1.0) * GRAVITY_M_S2 / sine)


def carry_cap_for_fairway_m(fairway_length_m: float) -> float:
    """Stay on the corridor: at most a 300-yard driver, and shorter than the fairway."""
    return min(DRIVER_CARRY_CAP_M, max(40.0, 0.72 * fairway_length_m))

# Viewer Monte Carlo (T26): a few hundred draws with declared noise on the same launch.
ASSUMED_VIEWER_CLOUD_COUNT = 300
ASSUMED_VIEWER_CLOUD_SEED = 26
ASSUMED_VIEWER_LAUNCH_NOISE = LaunchNoiseSpec(
    speed_std_m_s=2.0,
    launch_angle_std_rad=math.radians(1.5),
    launch_x_std_m=2.5,
    launch_z_std_m=2.5,
)


def features_doc_for_course(root: Path, course_id: str, processed: Path) -> dict[str, Any]:
    """Playing features when configured, otherwise the prepared or course features file."""
    from golfseek.playing import course_features_path

    config = load_course(root, course_id)
    if config.get("playing_features"):
        return json.loads(course_features_path(root, course_id).read_text(encoding="utf-8"))
    features_path = processed / "features.geojson"
    if not features_path.is_file():
        features_path = root / "courses" / course_id / "features.geojson"
    if not features_path.is_file():
        raise FileNotFoundError("features.geojson not found for surface lookup")
    return json.loads(features_path.read_text(encoding="utf-8"))


def load_prepared_package(processed_dir: Path) -> tuple[GridSpec, np.ndarray, np.ndarray, float, dict]:
    """Load manifest, elevation, and validity mask from a prepared course directory."""
    manifest_path = processed_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"missing {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    grid = grid_spec_from_manifest(manifest)
    elev_path = processed_dir / "elevation.bin"
    mask_path = processed_dir / "valid-mask.bin"
    if not elev_path.is_file() or not mask_path.is_file():
        raise FileNotFoundError("prepared elevation.bin or valid-mask.bin is missing")
    elevation = np.fromfile(elev_path, dtype="<f4").reshape(grid.height, grid.width).astype(
        np.float64
    )
    valid = np.fromfile(mask_path, dtype=np.uint8).reshape(grid.height, grid.width) > 0
    base = float(manifest["base_elevation_m"])
    return grid, elevation, valid, base, manifest


def _resolver_from_lookup(
    lookup: SurfacePolygonLookup,
    grid: GridSpec,
):
    def _resolve(x_east: float, z_south: float) -> str:
        easting = grid.origin_center_x + x_east
        northing = grid.origin_center_y - z_south
        return lookup.surface_class_at(easting, northing)

    return _resolve


def run_assumed_shot_on_prepared(
    *,
    grid: GridSpec,
    elevation: np.ndarray,
    valid: np.ndarray,
    base_elevation_m: float,
    features_doc: dict[str, Any],
    hole: int,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    speed_m_s: float = ASSUMED_LAUNCH_SPEED_M_S,
    launch_angle_rad: float | None = None,
    aim_azimuth_rad: float | None = None,
) -> dict[str, Any]:
    """Simulate one shot and return a JSON-serializable result dict."""
    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)
    merged = numbered_fairway_union(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    if merged is None:
        raise ValueError(f"hole {hole} has no numbered fairway")
    if aim_azimuth_rad is None:
        aim_azimuth_rad = centroid_to_far_fairway_aim_azimuth_rad(merged)
    if speed_m_s == ASSUMED_LAUNCH_SPEED_M_S:
        far = fairway_farthest_boundary_point_from_centroid(merged)
        length_m = 2.0 * math.hypot(far[0] - merged.centroid.x, far[1] - merged.centroid.y)
        speed_m_s = vacuum_speed_for_carry_m(carry_cap_for_fairway_m(length_m), launch_angle_rad)

    start_e, start_n = interior_point_in_numbered_fairway(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    launch_x, launch_z = grid.local_xz(start_e, start_n)
    lookup = SurfacePolygonLookup.from_features_doc(
        features_doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    resolver = _resolver_from_lookup(lookup, grid)
    start_class = lookup.surface_class_at(start_e, start_n)

    rest = simulate_shot_to_rest(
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
        max_roll_distance_m=MAX_ROLL_M,
    )

    return _assumed_shot_result_dict(
        hole=hole,
        horizontal_crs=horizontal_crs,
        start_e=start_e,
        start_n=start_n,
        launch_x=launch_x,
        launch_z=launch_z,
        start_class=start_class,
        aim_azimuth_rad=aim_azimuth_rad,
        speed_m_s=speed_m_s,
        launch_angle_rad=launch_angle_rad,
        rest=rest,
        lookup=lookup,
        grid=grid,
        note=SHOT_NOTE,
        start_note=START_NOTE,
        aim_note=AIM_NOTE,
    )


def _assumed_shot_result_dict(
    *,
    hole: int,
    horizontal_crs: str,
    start_e: float,
    start_n: float,
    launch_x: float,
    launch_z: float,
    start_class: str,
    aim_azimuth_rad: float,
    speed_m_s: float,
    launch_angle_rad: float,
    rest: Any,
    lookup: SurfacePolygonLookup,
    grid: GridSpec,
    note: str,
    start_note: str,
    aim_note: str,
    extra_launch_fields: dict[str, Any] | None = None,
    carry_m: float | None = None,
) -> dict[str, Any]:
    land_x = float(rest.flight.position_m[0])
    land_z = float(rest.flight.position_m[2])
    rest_x = float(rest.position_m[0])
    rest_z = float(rest.position_m[2])
    land_e = grid.origin_center_x + land_x
    land_n = grid.origin_center_y - land_z
    rest_e = grid.origin_center_x + rest_x
    rest_n = grid.origin_center_y - rest_z
    rest_class = lookup.surface_class_at(rest_e, rest_n)
    lon_s, lat_s = transform_xy(horizontal_crs, "EPSG:4326", start_e, start_n)
    lon_r, lat_r = transform_xy(horizontal_crs, "EPSG:4326", rest_e, rest_n)
    launch_assumptions: dict[str, Any] = {
        "speed_m_s": speed_m_s,
        "launch_angle_deg": round(math.degrees(launch_angle_rad), 3),
        "aim_azimuth_deg_from_east": round(math.degrees(aim_azimuth_rad), 3),
        "aim_note": aim_note,
        "coefficients_note": "Bounce and roll use ASSUMED_SURFACE_COEFFS in golfseek.projectile.",
    }
    if extra_launch_fields:
        launch_assumptions.update(extra_launch_fields)
    if carry_m is None:
        carry_m = float(rest.flight.range_m)

    return {
        "note": note,
        "hole": hole,
        "horizontal_crs": horizontal_crs,
        "launch_assumptions": launch_assumptions,
        "start": {
            "note": start_note,
            "easting": round(start_e, 3),
            "northing": round(start_n, 3),
            "local_x_m": round(launch_x, 3),
            "local_z_m": round(launch_z, 3),
            "longitude": round(lon_s, 9),
            "latitude": round(lat_s, 9),
            "surface_class": start_class,
        },
        "carry_m": round(carry_m, 3),
        "first_contact": {
            "local_x_m": round(land_x, 3),
            "local_z_m": round(land_z, 3),
            "easting": round(land_e, 3),
            "northing": round(land_n, 3),
            "surface_class": rest.surface_class_used,
            "time_of_flight_s": round(float(rest.flight.time_of_flight_s), 4),
        },
        "rest": {
            "local_x_m": round(rest_x, 3),
            "local_z_m": round(rest_z, 3),
            "easting": round(rest_e, 3),
            "northing": round(rest_n, 3),
            "longitude": round(lon_r, 9),
            "latitude": round(lat_r, 9),
            "surface_class": rest_class,
            "roll_time_s": round(float(rest.roll_time_s), 4),
        },
    }


def run_tee_assumed_shot_on_prepared(
    *,
    grid: GridSpec,
    elevation: np.ndarray,
    valid: np.ndarray,
    base_elevation_m: float,
    features_doc: dict[str, Any],
    hole: int,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    launch_angle_rad: float | None = None,
    flight_dt_s: float = 0.02,
) -> dict[str, Any] | None:
    """Tee start, green aim, and fairway-constrained carry; None when tee or green is missing."""
    from golfseek.round_shot import horizontal_distance_m
    from golfseek.tee_shot_carry import choose_tee_shot_rest_along_green_aim

    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)

    choice = choose_tee_shot_rest_along_green_aim(
        features_doc=features_doc,
        hole=hole,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base_elevation_m,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
        launch_angle_rad=launch_angle_rad,
        flight_dt_s=flight_dt_s,
    )
    if choice is None:
        return None

    start_e = float(choice["start"]["easting"])
    start_n = float(choice["start"]["northing"])
    launch_x, launch_z = grid.local_xz(start_e, start_n)
    aim_rad = math.radians(choice["launch_assumptions"]["aim_azimuth_deg_from_east"])
    speed_m_s = float(choice["launch_assumptions"]["speed_m_s"])
    lookup = SurfacePolygonLookup.from_features_doc(
        features_doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    resolver = _resolver_from_lookup(lookup, grid)
    start_class = lookup.surface_class_at(start_e, start_n)

    rest = simulate_shot_to_rest(
        speed_m_s,
        launch_angle_rad,
        elevation,
        valid,
        grid,
        base_elevation_m,
        launch_x_m=launch_x,
        launch_z_m=launch_z,
        aim_azimuth_rad=aim_rad,
        surface_class_resolver=resolver,
        default_surface_without_grid="unknown",
        flight_dt_s=flight_dt_s,
        max_roll_distance_m=MAX_ROLL_M,
    )
    land_e = grid.origin_center_x + float(rest.flight.position_m[0])
    land_n = grid.origin_center_y - float(rest.flight.position_m[2])
    carry_m = horizontal_distance_m(start_e, start_n, land_e, land_n)

    return _assumed_shot_result_dict(
        hole=hole,
        horizontal_crs=horizontal_crs,
        start_e=start_e,
        start_n=start_n,
        launch_x=launch_x,
        launch_z=launch_z,
        start_class=start_class,
        aim_azimuth_rad=aim_rad,
        speed_m_s=speed_m_s,
        launch_angle_rad=launch_angle_rad,
        rest=rest,
        lookup=lookup,
        grid=grid,
        note=PLAYING_SHOT_NOTE,
        start_note=PLAYING_START_NOTE,
        aim_note=PLAYING_AIM_NOTE,
        carry_m=carry_m,
    )


def write_hole_shot_result(
    root: Path,
    course_id: str,
    hole: int,
    *,
    speed_m_s: float = ASSUMED_LAUNCH_SPEED_M_S,
    launch_angle_rad: float | None = None,
) -> Path:
    """Run an assumed shot and write ``data/processed/<course>/shot-hole-NN.json``."""
    config = load_course(root, course_id)
    processed = root / "data" / "processed" / course_id
    grid, elevation, valid, base, _manifest = load_prepared_package(processed)
    features_doc = features_doc_for_course(root, course_id, processed)
    from golfseek.playing import course_features_path

    features_path = course_features_path(root, course_id)
    horizontal_crs = config.get("horizontal_crs") or "EPSG:26917"
    result = run_assumed_shot_on_prepared(
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        features_doc=features_doc,
        hole=hole,
        horizontal_crs=horizontal_crs,
        geometry_crs="EPSG:4326",
        speed_m_s=speed_m_s,
        launch_angle_rad=launch_angle_rad,
    )
    result["course_id"] = course_id
    result["features_path"] = str(features_path.relative_to(root))
    out_name = f"shot-hole-{hole:02d}.json"
    out_path = processed / out_name
    out_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return out_path


def write_hole_shot_cloud(
    root: Path,
    course_id: str,
    hole: int,
    *,
    trajectory_count: int = ASSUMED_VIEWER_CLOUD_COUNT,
    seed: int = ASSUMED_VIEWER_CLOUD_SEED,
    noise: LaunchNoiseSpec | None = None,
    speed_m_s: float = ASSUMED_LAUNCH_SPEED_M_S,
    launch_angle_rad: float | None = None,
) -> Path:
    """Run Monte Carlo rests and write ``data/processed/<course>/shot-hole-NN-cloud.json``."""
    if noise is None:
        noise = ASSUMED_VIEWER_LAUNCH_NOISE
    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)

    config = load_course(root, course_id)
    processed = root / "data" / "processed" / course_id
    grid, elevation, valid, base, _manifest = load_prepared_package(processed)
    features_doc = features_doc_for_course(root, course_id, processed)
    horizontal_crs = config.get("horizontal_crs") or "EPSG:26917"
    merged = numbered_fairway_union(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs="EPSG:4326",
    )
    if merged is None:
        raise ValueError(f"hole {hole} has no numbered fairway")
    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)
    if speed_m_s == ASSUMED_LAUNCH_SPEED_M_S:
        far = fairway_farthest_boundary_point_from_centroid(merged)
        length_m = 2.0 * math.hypot(far[0] - merged.centroid.x, far[1] - merged.centroid.y)
        speed_m_s = vacuum_speed_for_carry_m(carry_cap_for_fairway_m(length_m), launch_angle_rad)
    aim_azimuth_rad = centroid_to_far_fairway_aim_azimuth_rad(merged)
    start_e, start_n = interior_point_in_numbered_fairway(
        features_doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs="EPSG:4326",
    )
    launch_x, launch_z = grid.local_xz(start_e, start_n)
    lookup = SurfacePolygonLookup.from_features_doc(
        features_doc,
        horizontal_crs=horizontal_crs,
        geometry_crs="EPSG:4326",
    )
    resolver = _resolver_from_lookup(lookup, grid)

    cloud = simulate_monte_carlo_resting_cloud(
        speed_m_s,
        launch_angle_rad,
        elevation,
        valid,
        grid,
        base,
        noise=noise,
        trajectory_count=trajectory_count,
        seed=seed,
        launch_x_m=launch_x,
        launch_z_m=launch_z,
        aim_azimuth_rad=aim_azimuth_rad,
        surface_class_resolver=resolver,
        default_surface_without_grid="unknown",
        max_roll_distance_m=MAX_ROLL_M,
    )
    payload = monte_carlo_cloud_to_json(
        cloud,
        extra={
            "hole": hole,
            "course_id": course_id,
            "horizontal_crs": horizontal_crs,
            "launch_assumptions": {
                "speed_m_s": speed_m_s,
                "launch_angle_deg": round(math.degrees(launch_angle_rad), 3),
                "aim_azimuth_deg_from_east": round(math.degrees(aim_azimuth_rad), 3),
                "aim_note": AIM_NOTE,
            },
        },
    )
    out_name = f"shot-hole-{hole:02d}-cloud.json"
    out_path = processed / out_name
    out_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return out_path


def write_course_shots_json(
    root: Path,
    course_id: str,
    *,
    first_hole: int = HOLE_MIN,
    last_hole: int = HOLE_MAX,
    speed_m_s: float = ASSUMED_LAUNCH_SPEED_M_S,
    launch_angle_rad: float | None = None,
) -> Path:
    """Run assumed shots for ``first_hole`` through ``last_hole`` and write ``shots.json``."""
    if launch_angle_rad is None:
        launch_angle_rad = math.radians(ASSUMED_LAUNCH_ANGLE_DEG)

    config = load_course(root, course_id)
    processed = root / "data" / "processed" / course_id
    grid, elevation, valid, base, _manifest = load_prepared_package(processed)
    features_doc = features_doc_for_course(root, course_id, processed)
    from golfseek.playing import course_features_path

    features_path = course_features_path(root, course_id)
    horizontal_crs = config.get("horizontal_crs") or "EPSG:26917"

    missing: list[int] = []
    shots: list[dict[str, Any]] = []
    use_playing_tee_pipeline = bool(config.get("playing_features"))

    if use_playing_tee_pipeline:
        playable = set(holes_with_tee_fairway_and_green(features_doc))
        file_note = PLAYING_SHOTS_FILE_NOTE
        shared_launch: dict[str, Any] = {
            "launch_angle_deg": ASSUMED_LAUNCH_ANGLE_DEG,
            "aim_note": PLAYING_AIM_NOTE,
            "coefficients_note": "Bounce and roll use ASSUMED_SURFACE_COEFFS in golfseek.projectile.",
            "carry_search_note": (
                "Per-hole launch speed is chosen along the green aim to prefer a fairway or green rest "
                "near the green (golfseek.tee_shot_carry)."
            ),
        }
        for hole in range(first_hole, last_hole + 1):
            if hole not in playable:
                missing.append(hole)
                continue
            result = run_tee_assumed_shot_on_prepared(
                grid=grid,
                elevation=elevation,
                valid=valid,
                base_elevation_m=base,
                features_doc=features_doc,
                hole=hole,
                horizontal_crs=horizontal_crs,
                geometry_crs="EPSG:4326",
                launch_angle_rad=launch_angle_rad,
            )
            if result is None:
                missing.append(hole)
                continue
            shots.append(result)
    else:
        file_note = SHOT_NOTE
        shared_launch = {
            "speed_m_s": speed_m_s,
            "launch_angle_deg": ASSUMED_LAUNCH_ANGLE_DEG,
            "aim_note": AIM_NOTE,
            "coefficients_note": "Bounce and roll use ASSUMED_SURFACE_COEFFS in golfseek.projectile.",
        }
        for hole in range(first_hole, last_hole + 1):
            merged = numbered_fairway_union(
                features_doc,
                hole,
                horizontal_crs=horizontal_crs,
                geometry_crs="EPSG:4326",
            )
            if merged is None or merged.is_empty:
                missing.append(hole)
                continue
            result = run_assumed_shot_on_prepared(
                grid=grid,
                elevation=elevation,
                valid=valid,
                base_elevation_m=base,
                features_doc=features_doc,
                hole=hole,
                horizontal_crs=horizontal_crs,
                geometry_crs="EPSG:4326",
                speed_m_s=speed_m_s,
                launch_angle_rad=launch_angle_rad,
            )
            shots.append(result)

    payload: dict[str, Any] = {
        "note": file_note,
        "course_id": course_id,
        "horizontal_crs": horizontal_crs,
        "features_path": str(features_path.relative_to(root)),
        "launch_assumptions": shared_launch,
        "missing_holes": missing,
        "shots": shots,
    }
    out_path = processed / "shots.json"
    out_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return out_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run one assumed shot on a prepared course.")
    parser.add_argument("--course", required=True)
    parser.add_argument("--hole", type=int, default=1)
    parser.add_argument(
        "--cloud",
        action="store_true",
        help="Also write shot-hole-NN-cloud.json (Monte Carlo resting cloud for the viewer).",
    )
    parser.add_argument(
        "--shots",
        action="store_true",
        help=(
            "Write data/processed/<course>/shots.json for holes 1–18 "
            "(same launch assumptions; skips holes with no numbered fairway)."
        ),
    )
    args = parser.parse_args(argv)
    root = find_root()
    course_id = args.course
    doc = features_doc_for_course(root, course_id, root / "data" / "processed" / course_id)
    if not all_numbered_fairways_present(doc):
        print(f"{course_id}: fewer than 18 numbered fairways in the playing features")
    if args.shots:
        shots_path = write_course_shots_json(root, course_id)
        payload = json.loads(shots_path.read_text(encoding="utf-8"))
        print(
            f"Wrote {shots_path} ({len(payload['shots'])} shots, "
            f"missing {payload['missing_holes']})"
        )
        return 0
    out = write_hole_shot_result(root, course_id, args.hole)
    print(f"Wrote {out}")
    if args.cloud:
        cloud_path = write_hole_shot_cloud(root, course_id, args.hole)
        print(f"Wrote {cloud_path}")
    payload = json.loads(out.read_text(encoding="utf-8"))
    rest = payload["rest"]
    print(
        f"hole {args.hole}: carry {payload['carry_m']} m, "
        f"rest ({rest['easting']}, {rest['northing']}) class={rest['surface_class']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())