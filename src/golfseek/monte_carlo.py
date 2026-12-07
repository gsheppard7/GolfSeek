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


def format_default_count_timing_note(elapsed_s: float, trajectory_count: int) -> str:
    """Human-readable note for choosing a count in the 1_000–5_000 band."""
    per = elapsed_s / max(trajectory_count, 1)
    est_2000 = per * DEFAULT_TRAJECTORY_COUNT
    return (
        f"{trajectory_count} trajectories in {elapsed_s:.2f}s "
        f"(~{per * 1000:.2f}s per 1000); DEFAULT_TRAJECTORY_COUNT={DEFAULT_TRAJECTORY_COUNT} "
        f"would be ~{est_2000:.1f}s on this machine (benchmark before production use)."
    )