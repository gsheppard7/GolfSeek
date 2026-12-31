"""Monte Carlo resting clouds on the analysis grid (Gate E).

Calls the deterministic ``simulate_shot_to_rest`` step with declared Gaussian
noise on launch inputs. Search regions are per-mode disks calibrated to contain
50% and 90% of points in each cluster; multimodal clouds are not merged into a
single circle.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import numpy as np

from golfseek.grid import GridSpec
from golfseek.projectile import simulate_shot_to_rest

# Suggested production band per PROJECT_SPEC; benchmark before locking a default.
DEFAULT_TRAJECTORY_COUNT = 2000
"""Default draw count after a local timing check (see module docstring band 1_000–5_000)."""


@dataclass(frozen=True)
class LaunchNoiseSpec:
    """Declared 1σ Gaussian noise on launch inputs (test assumptions, not calibrated)."""

    speed_std_m_s: float = 0.0
    launch_angle_std_rad: float = 0.0
    launch_x_std_m: float = 0.0
    launch_z_std_m: float = 0.0


@dataclass(frozen=True)
class ContainmentDisk:
    """Circle in the local XZ plane (meters east / south)."""

    center_x_m: float
    center_z_m: float
    radius_m: float


@dataclass(frozen=True)
class RestingModeRegions:
    """One mode in a resting cloud with calibrated containment disks."""

    mode_index: int
    point_count: int
    fraction_of_total: float
    center_x_m: float
    center_z_m: float
    disk_containing_50: ContainmentDisk
    disk_containing_90: ContainmentDisk


@dataclass(frozen=True)
class MonteCarloRestingCloud:
    """Resting positions plus per-mode 50% and 90% regions."""

    resting_x_m: np.ndarray
    resting_z_m: np.ndarray
    modes: tuple[RestingModeRegions, ...]
    trajectory_count_requested: int
    trajectory_count_completed: int
    seed: int
    noise: LaunchNoiseSpec
    elapsed_s: float


def _kmeans_two(xy: np.ndarray, *, max_iter: int = 50) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Simple k=2 Lloyd on N×2 points; returns centroids and labels 0/1."""
    n = xy.shape[0]
    if n < 2:
        c = xy[0] if n == 1 else np.zeros(2)
        return c.copy(), c.copy(), np.zeros(n, dtype=np.intp)
    i0, i1 = 0, n // 2
    if n > 2:
        dists = np.sum((xy - xy[i0]) ** 2, axis=1)
        i1 = int(np.argmax(dists))
    c0, c1 = xy[i0].copy(), xy[i1].copy()
    labels = np.zeros(n, dtype=np.intp)
    for _ in range(max_iter):
        d0 = np.sum((xy - c0) ** 2, axis=1)
        d1 = np.sum((xy - c1) ** 2, axis=1)
        new_labels = (d1 < d0).astype(np.intp)
        if np.array_equal(new_labels, labels):
            break
        labels = new_labels
        for k, c in enumerate((c0, c1)):
            mask = labels == k
            if np.any(mask):
                c[:] = np.mean(xy[mask], axis=0)
    return c0, c1, labels


def _containment_disk(xy: np.ndarray, fraction: float) -> ContainmentDisk:
    """Smallest disk about the centroid that contains ``fraction`` of the points."""
    if xy.shape[0] == 0:
        return ContainmentDisk(0.0, 0.0, 0.0)
    center = np.mean(xy, axis=0)
    dists = np.linalg.norm(xy - center, axis=1)
    dists_sorted = np.sort(dists)
    idx = min(len(dists_sorted) - 1, max(0, int(math.ceil(fraction * len(dists_sorted)) - 1)))
    radius = float(dists_sorted[idx])
    return ContainmentDisk(float(center[0]), float(center[1]), radius)


def _single_disk_containing_fraction(xy: np.ndarray, fraction: float) -> ContainmentDisk:
    """One global disk for ``fraction`` of all points (can obscure multimodal structure)."""
    return _containment_disk(xy, fraction)


def assign_resting_modes(
    resting_x_m: np.ndarray,
    resting_z_m: np.ndarray,
    *,
    min_mode_fraction: float = 0.12,
    min_centroid_separation_m: float = 15.0,
) -> tuple[tuple[RestingModeRegions, ...], int]:
    """Label modes and build 50%/90% disks per mode without merging clusters."""
    x = np.asarray(resting_x_m, dtype=np.float64)
    z = np.asarray(resting_z_m, dtype=np.float64)
    n = x.shape[0]
    if n == 0:
        return (), 0
    xy = np.column_stack([x, z])
    if n < 20:
        disk50 = _containment_disk(xy, 0.5)
        disk90 = _containment_disk(xy, 0.9)
        cx, cz = disk50.center_x_m, disk50.center_z_m
        mode = RestingModeRegions(
            mode_index=0,
            point_count=n,
            fraction_of_total=1.0,
            center_x_m=cx,
            center_z_m=cz,
            disk_containing_50=disk50,
            disk_containing_90=disk90,
        )
        return (mode,), 1

    c0, c1, labels = _kmeans_two(xy)
    sep = float(np.linalg.norm(c0 - c1))
    n0 = int(np.sum(labels == 0))
    n1 = int(np.sum(labels == 1))
    use_two = (
        n0 >= min_mode_fraction * n
        and n1 >= min_mode_fraction * n
        and sep >= min_centroid_separation_m
    )
    if not use_two:
        disk50 = _containment_disk(xy, 0.5)
        disk90 = _containment_disk(xy, 0.9)
        mode = RestingModeRegions(
            mode_index=0,
            point_count=n,
            fraction_of_total=1.0,
            center_x_m=disk50.center_x_m,
            center_z_m=disk50.center_z_m,
            disk_containing_50=disk50,
            disk_containing_90=disk90,
        )
        return (mode,), 1

    modes: list[RestingModeRegions] = []
    for k in (0, 1):
        mask = labels == k
        cluster = xy[mask]
        count = cluster.shape[0]
        disk50 = _containment_disk(cluster, 0.5)
        disk90 = _containment_disk(cluster, 0.9)
        modes.append(
            RestingModeRegions(
                mode_index=k,
                point_count=count,
                fraction_of_total=count / n,
                center_x_m=disk50.center_x_m,
                center_z_m=disk50.center_z_m,
                disk_containing_50=disk50,
                disk_containing_90=disk90,
            )
        )
    return tuple(modes), 2


def merged_single_disk_would_obscure_bimodality(
    resting_x_m: np.ndarray,
    resting_z_m: np.ndarray,
    modes: tuple[RestingModeRegions, ...],
) -> bool:
    """True when one global 90% disk is much wider than both per-mode 90% disks."""
    if len(modes) < 2:
        return False
    x = np.asarray(resting_x_m, dtype=np.float64)
    z = np.asarray(resting_z_m, dtype=np.float64)
    xy = np.column_stack([x, z])
    global90 = _single_disk_containing_fraction(xy, 0.9)
    per_mode_radii = [m.disk_containing_90.radius_m for m in modes]
    max_per = max(per_mode_radii)
    separation = math.hypot(
        modes[0].center_x_m - modes[1].center_x_m,
        modes[0].center_z_m - modes[1].center_z_m,
    )
    return global90.radius_m > max_per * 1.35 and separation > max_per


def monte_carlo_cloud_to_json(cloud: MonteCarloRestingCloud, *, extra: dict | None = None) -> dict:
    """Serialize a resting cloud for the browser viewer."""
    payload: dict = {
        "note": (
            "Resting positions come from Monte Carlo draws with declared launch noise. "
            "Launch speed, angle, and aim match the assumed shot; these are assumptions, "
            "not calibrated ball flight."
        ),
        "trajectory_count_requested": cloud.trajectory_count_requested,
        "trajectory_count_completed": cloud.trajectory_count_completed,
        "seed": cloud.seed,
        "noise": {
            "speed_std_m_s": cloud.noise.speed_std_m_s,
            "launch_angle_std_deg": math.degrees(cloud.noise.launch_angle_std_rad),
            "launch_x_std_m": cloud.noise.launch_x_std_m,
            "launch_z_std_m": cloud.noise.launch_z_std_m,
            "note": "1σ Gaussian perturbations on launch inputs; test assumptions only.",
        },
        "resting_local_x_m": [round(float(x), 3) for x in cloud.resting_x_m],
        "resting_local_z_m": [round(float(z), 3) for z in cloud.resting_z_m],
        "modes": [
            {
                "mode_index": mode.mode_index,
                "point_count": mode.point_count,
                "fraction_of_total": round(mode.fraction_of_total, 4),
                "center_local_x_m": round(mode.center_x_m, 3),
                "center_local_z_m": round(mode.center_z_m, 3),
                "disk_containing_50": {
                    "center_local_x_m": round(mode.disk_containing_50.center_x_m, 3),
                    "center_local_z_m": round(mode.disk_containing_50.center_z_m, 3),
                    "radius_m": round(mode.disk_containing_50.radius_m, 3),
                },
                "disk_containing_90": {
                    "center_local_x_m": round(mode.disk_containing_90.center_x_m, 3),
                    "center_local_z_m": round(mode.disk_containing_90.center_z_m, 3),
                    "radius_m": round(mode.disk_containing_90.radius_m, 3),
                },
            }
            for mode in cloud.modes
        ],
    }
    if extra:
        payload.update(extra)
    return payload


def simulate_monte_carlo_resting_cloud(
    speed_m_s: float,
    launch_angle_rad: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    *,
    noise: LaunchNoiseSpec | None = None,
    trajectory_count: int = 300,
    seed: int = 0,
    launch_x_m: float = 0.0,
    launch_z_m: float = 0.0,
    aim_azimuth_rad: float = 0.0,
    surface_class_grid: np.ndarray | None = None,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    default_surface_without_grid: str = "fairway",
    max_roll_distance_m: float | None = None,
) -> MonteCarloRestingCloud:
    """Draw noisy launches and record resting positions on the analysis grid."""
    if trajectory_count <= 0:
        raise ValueError("trajectory_count must be positive")
    if noise is None:
        noise = LaunchNoiseSpec()
    rng = np.random.default_rng(seed)
    xs: list[float] = []
    zs: list[float] = []
    t0 = time.perf_counter()
    for _ in range(trajectory_count):
        spd = speed_m_s + rng.normal(0.0, noise.speed_std_m_s)
        ang = launch_angle_rad + rng.normal(0.0, noise.launch_angle_std_rad)
        lx = launch_x_m + rng.normal(0.0, noise.launch_x_std_m)
        lz = launch_z_m + rng.normal(0.0, noise.launch_z_std_m)
        if spd <= 0.0 or ang <= 0.0:
            continue
        try:
            rest = simulate_shot_to_rest(
                spd,
                ang,
                elevation,
                valid,
                grid,
                base_elevation_m,
                launch_x_m=lx,
                launch_z_m=lz,
                aim_azimuth_rad=aim_azimuth_rad,
                surface_class_grid=surface_class_grid,
                surface_class_resolver=surface_class_resolver,
                default_surface_without_grid=default_surface_without_grid,
                max_roll_distance_m=max_roll_distance_m,
            )
        except (ValueError, RuntimeError):
            continue
        xs.append(float(rest.position_m[0]))
        zs.append(float(rest.position_m[2]))
    elapsed = time.perf_counter() - t0
    rest_x = np.array(xs, dtype=np.float64)
    rest_z = np.array(zs, dtype=np.float64)
    modes, _ = assign_resting_modes(rest_x, rest_z)
    return MonteCarloRestingCloud(
        resting_x_m=rest_x,
        resting_z_m=rest_z,
        modes=modes,
        trajectory_count_requested=trajectory_count,
        trajectory_count_completed=rest_x.shape[0],
        seed=seed,
        noise=noise,
        elapsed_s=elapsed,
    )


def _orthonormal_aim(aim_azimuth_deg: float) -> tuple[np.ndarray, np.ndarray]:
    aim = math.radians(aim_azimuth_deg)
    along = np.array([math.cos(aim), math.sin(aim)], dtype=np.float64)
    across = np.array([-math.sin(aim), math.cos(aim)], dtype=np.float64)
    return along, across


_YARD_M = 0.9144


def _distance_groups(distance: np.ndarray, *, gap_m: float) -> list[np.ndarray]:
    """Split a cloud when a gap along distance separates a short shot from a full one."""
    order = np.argsort(distance)
    groups = [np.arange(distance.size)]
    if distance.size < 20:
        return groups
    gaps = np.diff(distance[order])
    middle = gaps[int(0.1 * len(gaps)) : int(0.9 * len(gaps))]
    if middle.size == 0:
        return groups
    local = int(np.argmax(middle)) + int(0.1 * len(gaps))
    if float(gaps[local]) < gap_m:
        return groups
    left = order[: local + 1]
    right = order[local + 1 :]
    if left.size < 0.12 * distance.size or right.size < 0.12 * distance.size:
        return groups
    return [left, right]


def _arc_band(
    distance: np.ndarray,
    bearing: np.ndarray,
    *,
    launch_x: float,
    launch_z: float,
    fraction: float,
    surfaces: list[str] | None,
    group_share: float,
    split: bool,
) -> dict[str, Any]:
    """Closed ring between the inner and outer distance arcs for one percentile band."""
    tail = (1.0 - fraction) / 2.0
    inner, outer = np.quantile(distance, [tail, 1.0 - tail])
    inner = max(0.0, float(inner))
    outer = max(inner, float(outer))
    reference = math.atan2(float(np.sin(bearing).mean()), float(np.cos(bearing).mean()))
    center = reference + float(np.median((bearing - reference + np.pi) % (2*np.pi) - np.pi))
    delta = (bearing - center + np.pi) % (2.0 * np.pi) - np.pi
    left, right = np.quantile(delta, [tail, 1.0 - tail])
    bearing0 = center + float(left)
    bearing1 = center + float(right)
    steps = 12
    points: list[dict[str, float]] = []
    for index in range(steps + 1):
        angle = bearing0 + (bearing1 - bearing0) * (index / steps)
        points.append(
            {
                "x": round(launch_x + outer * math.cos(angle), 3),
                "z": round(launch_z + outer * math.sin(angle), 3),
            }
        )
    for index in range(steps + 1):
        angle = bearing1 + (bearing0 - bearing1) * (index / steps)
        points.append(
            {
                "x": round(launch_x + inner * math.cos(angle), 3),
                "z": round(launch_z + inner * math.sin(angle), 3),
            }
        )
    mid = (bearing0 + bearing1) / 2.0
    near_yd = int(round(inner / _YARD_M))
    far_yd = int(round(outer / _YARD_M))
    label = f"{int(round(fraction * 100))}% · {near_yd}–{far_yd} yd"
    if split:
        label = f"{label} · {int(round(group_share * 100))}% of shots"
    inside = (distance >= inner) & (distance <= outer) & (delta >= left) & (delta <= right)
    if surfaces and int(np.count_nonzero(inside)):
        counts: dict[str, int] = {}
        for name, keep in zip(surfaces, inside, strict=False):
            if not keep:
                continue
            counts[name] = counts.get(name, 0) + 1
        if counts:
            top = max(counts, key=counts.get)
            label = f"{label} · {top} {int(round(100 * counts[top] / sum(counts.values())))}%"
    return {
        "fraction": fraction,
        "kind": "distance_arc",
        "points": points,
        "inner_radius_m": round(inner, 3),
        "outer_radius_m": round(outer, 3),
        "label": label,
        "label_x": round(launch_x + outer * math.cos(mid), 3),
        "label_z": round(launch_z + outer * math.sin(mid), 3),
    }


def percentile_regions(
    xs: np.ndarray,
    zs: np.ndarray,
    aim_azimuth_deg: float,
    *,
    launch_x: float = 0.0,
    launch_z: float = 0.0,
    surfaces: list[str] | None = None,
    fractions: tuple[float, ...] = (0.5, 0.8, 0.95),
    gap_m: float = 18.0,
) -> list[dict[str, Any]]:
    """Distance arcs around the launch. A large gap in distance splits a short shot from a full one."""
    del aim_azimuth_deg  # arcs are measured from the ball, not as rectangles along the aim
    x = np.asarray(xs, dtype=np.float64)
    z = np.asarray(zs, dtype=np.float64)
    if x.size == 0:
        return []
    dx = x - float(launch_x)
    dz = z - float(launch_z)
    distance = np.hypot(dx, dz)
    bearing = np.arctan2(dz, dx)
    groups = _distance_groups(distance, gap_m=gap_m)
    split = len(groups) > 1
    regions: list[dict[str, Any]] = []
    for group_index, indexes in enumerate(groups):
        group_surfaces = None if surfaces is None else [surfaces[int(index)] for index in indexes]
        share = float(indexes.size) / float(x.size)
        for fraction in fractions:
            region = _arc_band(
                distance[indexes],
                bearing[indexes],
                launch_x=float(launch_x),
                launch_z=float(launch_z),
                fraction=fraction,
                surfaces=group_surfaces,
                group_share=share,
                split=split,
            )
            region["group"] = group_index
            regions.append(region)
    return regions


def sample_dispersion(
    *,
    player_club: dict[str, Any],
    speeds: dict[str, Any],
    aim_azimuth_deg: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    launch_x_m: float,
    launch_z_m: float,
    count: int,
    seed: int,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    wind_speed_m_s: float = 0.0,
    wind_from_deg: float = 0.0,
    temperature_c: float = 20.0,
    pressure_pa: float = 101325.0,
    green_stimp_ft: float = 10.0,
    dt_s: float = 0.01,
    spin_axis_tilt_deg: float = 0.0,
    intended_carry_yd: float | None = None,
    lateral_bias_yd: float = 0.0,
    candidate_model: bool = False,
    profile_spread: bool = False,
    scoring: bool = False,
) -> dict[str, Any]:
    """Draw correlated strike, speed, spin, and aim error. Landing and rest are stored separately."""
    from golfseek.ballistics import simulate_ballistic_shot

    if count <= 0:
        raise ValueError("count must be positive")
    rng = np.random.default_rng(seed)
    typical = float(speeds["typical_ball_speed_m_s"])
    maximum = float(speeds["max_ball_speed_m_s"])
    floor = typical * 0.62
    mishit_p = float(player_club.get("mishit_probability", 0.08))
    launch_angle = float(player_club["launch_angle_deg"])
    spin_rpm = float(player_club["spin_rpm"])
    carry_yd = float(intended_carry_yd if intended_carry_yd is not None else player_club["typical_carry_yd"])
    carry_m = max(carry_yd, 1.0) * 0.9144
    lateral_m = float(player_club.get("lateral_std_yd", 8)) * 0.9144
    sigma_deg = math.degrees(math.atan(lateral_m / max(carry_m, 1.0)))
    bias_deg = math.degrees(math.atan((float(lateral_bias_yd) * 0.9144) / max(carry_m, 1.0)))
    along_hat, across_hat = _orthonormal_aim(aim_azimuth_deg)
    rows: list[dict[str, Any]] = []
    t0 = time.perf_counter()
    if candidate_model:
        from golfseek.candidate_evaluation import disturbances
        strikes, lengths, sides, gusts = disturbances(
            seed, count, float(player_club.get("carry_lateral_correlation", .2)))
        noisy = lateral_m > 0 or player_club["carry_std_yd"] > 0
        # Separate launch variation from the shared strike and gust streams.
        launch_noise = np.random.default_rng([seed, 71]).normal(size=(count, 2))
    for i in range(count):
        mishit = bool((strikes[i] if candidate_model else rng.random()) < mishit_p)
        if candidate_model:
            spread = float(player_club["carry_std_yd"]) / max(carry_yd, 5)
            speed = float(np.clip(typical * (1 + .5 * spread * lengths[i]), floor, maximum))
            angle = launch_angle
            spin = spin_rpm
            if noisy or mishit:
                angle += launch_noise[i, 0] * (2.2 if mishit else .7)
                spin *= float(np.clip(1 + .05 * launch_noise[i, 1], .8, 1.2))
            if mishit:
                speed *= .85
                angle += 1.2
            aim_error = bias_deg + sigma_deg * sides[i] * (1.8 if mishit else 1.2)
        else:
            if mishit:
                quality = float(rng.uniform(0.35, 0.7))
                speed = floor + (typical - floor) * quality * 0.85
                angle = launch_angle + float(rng.normal(1.2, 2.2))
                spin = spin_rpm * float(rng.uniform(0.7, 1.4))
                aim_scale = 1.8
            else:
                center = 0.45
                quality = float(np.clip(rng.normal(center, 0.12), 0.05, 1.0))
                speed = typical + (maximum - typical) * ((quality - center) / max(1.0 - center, 1e-6))
                if profile_spread:
                    # Approximate d(range)/range = 2 d(speed)/speed. Launch
                    # angle, spin, lie and wind still affect realized carry.
                    spread = float(player_club["carry_std_yd"]) / max(carry_yd, 5.0)
                    speed = typical * (1 + 0.5 * spread * (quality - center) / 0.12)
                speed = float(np.clip(speed, floor, maximum))
                angle = launch_angle + float(rng.normal(0.0, 0.7 + (1.0 - quality) * 0.8))
                spin = spin_rpm * float(np.clip(rng.normal(1.0, 0.04 + (1.0 - quality) * 0.05), 0.8, 1.2))
                aim_scale = 1.0 + (1.0 - quality) * 0.4
            aim_error = float(rng.normal(bias_deg, sigma_deg * aim_scale))
        angle = max(4.0, min(42.0, angle))
        try:
            shot = simulate_ballistic_shot(
                ball_speed_m_s=speed,
                record_path=not scoring and len(rows) < 24,
                launch_angle_deg=angle,
                aim_azimuth_deg=aim_azimuth_deg + aim_error,
                spin_rpm=max(200.0, spin),
                spin_axis_tilt_deg=spin_axis_tilt_deg + aim_error * 0.15,
                elevation=elevation,
                valid=valid,
                grid=grid,
                base_elevation_m=base_elevation_m,
                launch_x_m=launch_x_m,
                launch_z_m=launch_z_m,
                wind_speed_m_s=wind_speed_m_s * gusts[i] if candidate_model else wind_speed_m_s,
                wind_from_deg=wind_from_deg,
                temperature_c=temperature_c,
                pressure_pa=pressure_pa,
                green_stimp_ft=green_stimp_ft,
                surface_class_resolver=surface_class_resolver,
                dt_s=dt_s,
                max_time_s=12.0,
            )
        except (ValueError, RuntimeError):
            continue
        land = shot["first_contact"]
        rest = shot["rest"]
        rel_land = np.array([land["x"] - launch_x_m, land["z"] - launch_z_m])
        rel_rest = np.array([rest["x"] - launch_x_m, rest["z"] - launch_z_m])
        early = rel_land * 0.35
        early_lateral = float(early @ across_hat)
        rest_lateral = float(rel_rest @ across_hat)
        rows.append(
            {
                "landing_x": land["x"],
                "landing_z": land["z"],
                "rest_x": rest["x"],
                "rest_z": rest["z"],
                "carry_m": shot["carry_m"],
                "total_m": shot["total_m"],
                "surface": rest["surface"],
                "landing_surface": land["surface"],
                "lateral_m": rest_lateral,
                "early_lateral_m": early_lateral,
                "curve_m": rest_lateral - early_lateral,
                "along_m": float(rel_rest @ along_hat),
                "mishit": mishit,
                "wind_speed_m_s": wind_speed_m_s * gusts[i] if candidate_model else wind_speed_m_s,
                "trajectory": shot["trajectory"] if not scoring and len(rows) < 24 else None,
                "launch": {
                    "ball_speed_m_s": speed,
                    "launch_angle_deg": angle,
                    "aim_azimuth_deg": aim_azimuth_deg + aim_error,
                    "spin_rpm": max(200.0, spin),
                    "spin_axis_tilt_deg": spin_axis_tilt_deg + aim_error * 0.15,
                },
            }
        )
    highlight_raw = None
    highlight_index = None
    if rows and not scoring:
        median = float(np.median([row["carry_m"] for row in rows]))
        highlight_index = min(range(len(rows)), key=lambda i: abs(float(rows[i]["carry_m"]) - median))
        chosen = rows[highlight_index]
        launch = chosen["launch"]
        try:
            # A one-swing trial already recorded the only candidate in full.
            highlight_raw = shot if count == 1 else simulate_ballistic_shot(
                ball_speed_m_s=float(launch["ball_speed_m_s"]),
                launch_angle_deg=float(launch["launch_angle_deg"]),
                aim_azimuth_deg=float(launch["aim_azimuth_deg"]),
                spin_rpm=float(launch["spin_rpm"]),
                spin_axis_tilt_deg=float(launch["spin_axis_tilt_deg"]),
                elevation=elevation,
                valid=valid,
                grid=grid,
                base_elevation_m=base_elevation_m,
                launch_x_m=launch_x_m,
                launch_z_m=launch_z_m,
                wind_speed_m_s=chosen["wind_speed_m_s"],
                wind_from_deg=wind_from_deg,
                temperature_c=temperature_c,
                pressure_pa=pressure_pa,
                green_stimp_ft=green_stimp_ft,
                surface_class_resolver=surface_class_resolver,
                dt_s=dt_s,
                max_time_s=12.0,
            )
            chosen["trajectory"] = highlight_raw["trajectory"]
        except (ValueError, RuntimeError):
            highlight_raw = None
    elapsed = time.perf_counter() - t0
    return {
        "rows": rows,
        "launch_x_m": launch_x_m,
        "launch_z_m": launch_z_m,
        "seed": seed,
        "trajectory_count_requested": count,
        "trajectory_count_completed": len(rows),
        "elapsed_s": elapsed,
        "dt_s": dt_s,
        "highlight_raw": highlight_raw,
        "highlight_index": highlight_index,
        "note": (
            "Sample region from the ballistic model. It is not a calibrated coverage guarantee. "
            "A larger sample stabilizes the estimate; it does not fix a wrong model."
        ),
    }


def dispersion_payload(cloud: dict[str, Any], aim_azimuth_deg: float) -> dict[str, Any]:
    rows = cloud["rows"]
    landing_x = [row["landing_x"] for row in rows]
    landing_z = [row["landing_z"] for row in rows]
    rest_x = [row["rest_x"] for row in rows]
    rest_z = [row["rest_z"] for row in rows]
    carries = np.array([row["carry_m"] for row in rows], dtype=np.float64)
    totals = np.array([row["total_m"] for row in rows], dtype=np.float64)

    def _percentiles(values: np.ndarray) -> dict[str, float]:
        if values.size == 0:
            return {"p10": 0.0, "p50": 0.0, "p90": 0.0}
        p10, p50, p90 = np.quantile(values, [0.1, 0.5, 0.9])
        return {"p10": round(float(p10), 2), "p50": round(float(p50), 2), "p90": round(float(p90), 2)}

    def _mix(key: str) -> dict[str, Any]:
        counts: dict[str, int] = {}
        for row in rows:
            name = str(row[key])
            counts[name] = counts.get(name, 0) + 1
        return {"counts": counts, "completed": len(rows)}

    return {
        "model": "ballistic-1",
        "calibration": "literature_default",
        "assumptions": True,
        "verified": False,
        "seed": cloud["seed"],
        "trajectory_count_requested": cloud["trajectory_count_requested"],
        "trajectory_count_completed": cloud["trajectory_count_completed"],
        "elapsed_s": round(float(cloud["elapsed_s"]), 3),
        "integration_dt_s": cloud["dt_s"],
        "landing_local_x_m": [round(float(value), 3) for value in landing_x],
        "landing_local_z_m": [round(float(value), 3) for value in landing_z],
        "resting_local_x_m": [round(float(value), 3) for value in rest_x],
        "resting_local_z_m": [round(float(value), 3) for value in rest_z],
        "resting_surface": [str(row.get("surface") or "unknown") for row in rows],
        "resting_carry_m": [round(float(row["carry_m"]), 2) for row in rows],
        "regions": {
            "landing": percentile_regions(
                np.array(landing_x),
                np.array(landing_z),
                aim_azimuth_deg,
                launch_x=float(cloud.get("launch_x_m") or 0.0),
                launch_z=float(cloud.get("launch_z_m") or 0.0),
            ),
            "rest": percentile_regions(
                np.array(rest_x),
                np.array(rest_z),
                aim_azimuth_deg,
                launch_x=float(cloud.get("launch_x_m") or 0.0),
                launch_z=float(cloud.get("launch_z_m") or 0.0),
                surfaces=[str(row.get("surface") or "unknown") for row in rows],
            ),
        },
        "carry_m": _percentiles(carries),
        "total_m": _percentiles(totals),
        "surface_mix": _mix("surface"),
        "landing_surface_mix": _mix("landing_surface"),
        "sample_trajectories": [row["trajectory"] for row in rows if row.get("trajectory")],
        "modes": [],
        "note": cloud["note"],
        "search_region": "distance arcs around the ball; split when a gap along distance is at least 18 m",
    }


def format_default_count_timing_note(elapsed_s: float, trajectory_count: int) -> str:
    """Human-readable note for choosing a count in the 1_000–5_000 band."""
    per = elapsed_s / max(trajectory_count, 1)
    est_2000 = per * DEFAULT_TRAJECTORY_COUNT
    return (
        f"{trajectory_count} trajectories in {elapsed_s:.2f}s "
        f"(~{per * 1000:.2f}s per 1000); DEFAULT_TRAJECTORY_COUNT={DEFAULT_TRAJECTORY_COUNT} "
        f"would be ~{est_2000:.1f}s on this machine (benchmark before production use)."
    )
