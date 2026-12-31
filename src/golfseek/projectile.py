"""Vacuum projectile on flat or sampled terrain (no aerodynamics).

Course-local frame: X east, Y up, Z south. Gravity acts on −Y only.
Ground height for collision comes from the 1 m analysis grid via
``sample_height``, not the viewer render mesh. Flight, bounce, and roll
coefficients are labeled assumptions for Gate D tests, not calibrated
golf-ball physics.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from golfseek.grid import GridSpec
from golfseek.sample import sample_height

# Standard gravity (m/s²); not fitted to measured shots.
GRAVITY_M_S2 = 9.80665


@dataclass(frozen=True)
class FlatLanding:
    """Ballistic landing on a flat plane y = ground_height_m."""

    range_m: float
    """Horizontal distance traveled in the launch plane (along +X when Z is fixed)."""

    time_of_flight_s: float
    position_m: np.ndarray
    velocity_m_s: np.ndarray


def _validate_launch(speed_m_s: float, launch_angle_rad: float) -> None:
    if speed_m_s <= 0.0:
        raise ValueError("speed_m_s must be positive")
    if launch_angle_rad <= 0.0:
        raise ValueError(
            "launch_angle_rad must be above horizontal; zero angle has no ballistic "
            "arc on flat ground without loft or aerodynamics"
        )


def launch_velocity_east_up(
    speed_m_s: float,
    launch_angle_rad: float,
    *,
    aim_azimuth_rad: float = 0.0,
) -> np.ndarray:
    """Initial velocity: horizontal aim in the local XZ plane (0 rad = east, +Z = south)."""
    _validate_launch(speed_m_s, launch_angle_rad)
    v_horiz = speed_m_s * math.cos(launch_angle_rad)
    v_up = speed_m_s * math.sin(launch_angle_rad)
    return np.array(
        [
            v_horiz * math.cos(aim_azimuth_rad),
            v_up,
            v_horiz * math.sin(aim_azimuth_rad),
        ],
        dtype=np.float64,
    )


def analytical_flat_landing(
    speed_m_s: float,
    launch_angle_rad: float,
    *,
    launch_height_m: float = 0.0,
    ground_height_m: float = 0.0,
    gravity_m_s2: float = GRAVITY_M_S2,
) -> FlatLanding:
    """Closed-form range and time for constant gravity on a flat horizontal plane."""
    _validate_launch(speed_m_s, launch_angle_rad)
    if gravity_m_s2 <= 0.0:
        raise ValueError("gravity_m_s2 must be positive")

    vy0 = speed_m_s * math.sin(launch_angle_rad)
    vx0 = speed_m_s * math.cos(launch_angle_rad)
    delta_h = launch_height_m - ground_height_m
    discriminant = vy0 * vy0 + 2.0 * gravity_m_s2 * delta_h
    if discriminant < 0.0:
        raise ValueError("launch conditions do not intersect the ground plane")

    time_of_flight_s = (vy0 + math.sqrt(discriminant)) / gravity_m_s2
    range_m = vx0 * time_of_flight_s
    position = np.array([range_m, ground_height_m, 0.0], dtype=np.float64)
    velocity = np.array([vx0, -vy0, 0.0], dtype=np.float64)
    return FlatLanding(
        range_m=range_m,
        time_of_flight_s=time_of_flight_s,
        position_m=position,
        velocity_m_s=velocity,
    )


def step_gravity_only(
    position_m: np.ndarray,
    velocity_m_s: np.ndarray,
    dt_s: float,
    *,
    gravity_m_s2: float = GRAVITY_M_S2,
) -> tuple[np.ndarray, np.ndarray]:
    """One symplectic Euler step with constant downward gravity on Y."""
    if dt_s <= 0.0:
        raise ValueError("dt_s must be positive")
    v = np.asarray(velocity_m_s, dtype=np.float64).copy()
    p = np.asarray(position_m, dtype=np.float64).copy()
    v[1] -= gravity_m_s2 * dt_s
    p += v * dt_s
    return p, v


def simulate_flat_projectile(
    speed_m_s: float,
    launch_angle_rad: float,
    *,
    launch_height_m: float = 0.0,
    ground_height_m: float = 0.0,
    gravity_m_s2: float = GRAVITY_M_S2,
    dt_s: float = 0.002,
    max_time_s: float = 600.0,
) -> FlatLanding:
    """Integrate vacuum flight until the trajectory hits a flat ground plane."""
    _validate_launch(speed_m_s, launch_angle_rad)
    v = launch_velocity_east_up(speed_m_s, launch_angle_rad)
    p = np.array([0.0, launch_height_m, 0.0], dtype=np.float64)
    t = 0.0
    while t < max_time_s:
        p_next, v_next = step_gravity_only(p, v, dt_s, gravity_m_s2=gravity_m_s2)
        crossed = (
            p[1] >= ground_height_m - 1e-9
            and p_next[1] <= ground_height_m + 1e-9
            and v_next[1] <= 0.0
        )
        if crossed:
            denom = p[1] - p_next[1]
            frac = (p[1] - ground_height_m) / denom if denom > 1e-12 else 1.0
            frac = min(max(frac, 0.0), 1.0)
            t_land = t + frac * dt_s
            p_land = p + frac * (p_next - p)
            p_land[1] = ground_height_m
            v_land = v + frac * (v_next - v)
            return FlatLanding(
                range_m=float(p_land[0]),
                time_of_flight_s=t_land,
                position_m=p_land,
                velocity_m_s=v_land,
            )
        p, v = p_next, v_next
        t += dt_s
    raise RuntimeError("flat projectile simulation exceeded max_time_s without landing")


@dataclass(frozen=True)
class TerrainLanding:
    """First ground contact on terrain sampled from the analysis grid."""

    range_m: float
    """Horizontal distance in the local XZ plane at contact."""

    time_of_flight_s: float
    position_m: np.ndarray
    velocity_m_s: np.ndarray


def _local_to_ground_easting_northing(
    grid: GridSpec, x_east: float, z_south: float
) -> tuple[float, float]:
    easting = grid.origin_center_x + x_east
    northing = grid.origin_center_y - z_south
    return easting, northing


def ground_height_local(
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    x_east: float,
    z_south: float,
) -> float | None:
    """Terrain height in local Y (up from base) at a course-local X/Z point."""
    easting, northing = _local_to_ground_easting_northing(grid, x_east, z_south)
    absolute = sample_height(elevation, valid, grid, easting, northing)
    if absolute is None:
        return None
    return float(absolute) - base_elevation_m


def analytical_slope_along_x_landing(
    speed_m_s: float,
    launch_angle_rad: float,
    *,
    slope_dy_per_dx: float,
    launch_height_local_m: float = 0.0,
    gravity_m_s2: float = GRAVITY_M_S2,
) -> TerrainLanding:
    """Closed-form contact when ground is y = slope_dy_per_dx * x + launch_height at x=0.

    Launch is in the east–up plane (Z fixed). ``slope_dy_per_dx`` is the change
    in local ground Y per meter east along the path. Uphill east uses a positive
    slope.
    """
    _validate_launch(speed_m_s, launch_angle_rad)
    vx0 = speed_m_s * math.cos(launch_angle_rad)
    vy0 = speed_m_s * math.sin(launch_angle_rad)
    m = slope_dy_per_dx
    # y_ball(t) = launch_height + vy0*t - 0.5*g*t^2, x(t) = vx0*t, y_ground(t) = launch_height + m*vx0*t
    a = -0.5 * gravity_m_s2
    b = vy0 - m * vx0
    c = 0.0
    if abs(a) < 1e-15:
        raise ValueError("degenerate slope/gravity combination")
    discriminant = b * b - 4.0 * a * c
    if discriminant < 0.0:
        raise ValueError("launch does not intersect the sloped ground along +X")
    sqrt_d = math.sqrt(discriminant)
    t_candidates = [(-b + sqrt_d) / (2.0 * a), (-b - sqrt_d) / (2.0 * a)]
    positive = [t for t in t_candidates if t > 1e-9]
    if not positive:
        raise ValueError("launch does not intersect the sloped ground along +X")
    time_of_flight_s = min(positive)
    x_land = vx0 * time_of_flight_s
    y_land = launch_height_local_m + m * x_land
    position = np.array([x_land, y_land, 0.0], dtype=np.float64)
    velocity = np.array([vx0, vy0 - gravity_m_s2 * time_of_flight_s, 0.0], dtype=np.float64)
    return TerrainLanding(
        range_m=float(x_land),
        time_of_flight_s=time_of_flight_s,
        position_m=position,
        velocity_m_s=velocity,
    )


def simulate_terrain_projectile(
    speed_m_s: float,
    launch_angle_rad: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    *,
    launch_x_m: float = 0.0,
    launch_z_m: float = 0.0,
    launch_height_local_m: float | None = None,
    aim_azimuth_rad: float = 0.0,
    gravity_m_s2: float = GRAVITY_M_S2,
    dt_s: float = 0.002,
    max_time_s: float = 600.0,
) -> TerrainLanding:
    """Integrate vacuum flight until the trajectory hits the sampled terrain."""
    _validate_launch(speed_m_s, launch_angle_rad)
    if launch_height_local_m is None:
        ground_at_launch = ground_height_local(
            elevation, valid, grid, base_elevation_m, launch_x_m, launch_z_m
        )
        if ground_at_launch is None:
            raise ValueError("launch point has no valid terrain sample")
        launch_height_local_m = ground_at_launch

    v = launch_velocity_east_up(
        speed_m_s, launch_angle_rad, aim_azimuth_rad=aim_azimuth_rad
    )
    p = np.array([launch_x_m, launch_height_local_m, launch_z_m], dtype=np.float64)
    t = 0.0
    while t < max_time_s:
        p_next, v_next = step_gravity_only(p, v, dt_s, gravity_m_s2=gravity_m_s2)
        g0 = ground_height_local(
            elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2])
        )
        g1 = ground_height_local(
            elevation, valid, grid, base_elevation_m, float(p_next[0]), float(p_next[2])
        )
        if g0 is None or g1 is None:
            raise ValueError("trajectory left valid terrain samples")
        h0 = p[1] - g0
        h1 = p_next[1] - g1
        if h0 >= -1e-9 and h1 <= 1e-9 and (h0 - h1) > 1e-12:
            frac = h0 / (h0 - h1)
            frac = min(max(frac, 0.0), 1.0)
            t_land = t + frac * dt_s
            p_land = p + frac * (p_next - p)
            g_land = ground_height_local(
                elevation,
                valid,
                grid,
                base_elevation_m,
                float(p_land[0]),
                float(p_land[2]),
            )
            if g_land is None:
                raise ValueError("landing point has no valid terrain sample")
            p_land[1] = g_land
            v_land = v + frac * (v_next - v)
            horiz = math.hypot(float(p_land[0] - launch_x_m), float(p_land[2] - launch_z_m))
            return TerrainLanding(
                range_m=horiz,
                time_of_flight_s=t_land,
                position_m=p_land,
                velocity_m_s=v_land,
            )
        p, v = p_next, v_next
        t += dt_s
    raise RuntimeError("terrain projectile simulation exceeded max_time_s without landing")


# --- Bounce and roll (Gate D step two). Coefficients are assumptions, not calibration. ---

CANONICAL_SURFACE_CLASSES = (
    "tee",
    "green",
    "fairway",
    "rough",
    "deep_rough",
    "bunker",
    "water",
    "tree_canopy",
    "cart_path",
    "unknown",
)


@dataclass(frozen=True)
class SurfaceContactCoeffs:
    """Restitution and friction assumptions for contact and roll; not ball-specific fits."""

    restitution: float
    """Normal rebound factor in (0, 1] at impact."""

    impact_friction: float
    """Coulomb friction uses incoming normal speed magnitude at impact."""

    rolling_friction: float
    """Kinetic rolling resistance scales with |g·n| along the tangent plane."""


# Labeled defaults when no surface grid is present (fairway assumption).
ASSUMED_SURFACE_COEFFS: dict[str, SurfaceContactCoeffs] = {
    "fairway": SurfaceContactCoeffs(restitution=0.35, impact_friction=0.25, rolling_friction=0.12),
    "tee": SurfaceContactCoeffs(restitution=0.38, impact_friction=0.22, rolling_friction=0.11),
    "green": SurfaceContactCoeffs(restitution=0.40, impact_friction=0.20, rolling_friction=0.10),
    "rough": SurfaceContactCoeffs(restitution=0.28, impact_friction=0.32, rolling_friction=0.16),
    "deep_rough": SurfaceContactCoeffs(restitution=0.22, impact_friction=0.38, rolling_friction=0.22),
    "bunker": SurfaceContactCoeffs(restitution=0.15, impact_friction=0.45, rolling_friction=0.28),
    "water": SurfaceContactCoeffs(restitution=0.05, impact_friction=0.50, rolling_friction=0.35),
    "tree_canopy": SurfaceContactCoeffs(restitution=0.20, impact_friction=0.40, rolling_friction=0.20),
    "cart_path": SurfaceContactCoeffs(restitution=0.32, impact_friction=0.28, rolling_friction=0.14),
    # Unknown is intentionally different from fairway so mis-labeled areas do not inherit fairway values.
    "unknown": SurfaceContactCoeffs(restitution=0.22, impact_friction=0.38, rolling_friction=0.20),
}


def normalize_surface_class(label: str | None) -> str:
    """Map a grid or GeoJSON class label to a canonical id or ``unknown``."""
    if label is None:
        return "unknown"
    key = label.strip().lower().replace(" ", "_")
    aliases = {
        "treecanopy": "tree_canopy",
        "cartpath": "cart_path",
        "deeprough": "deep_rough",
    }
    key = aliases.get(key, key)
    if key in ASSUMED_SURFACE_COEFFS:
        return key
    return "unknown"


def surface_class_at_horizontal(
    x_east: float,
    z_south: float,
    *,
    surface_class_grid: np.ndarray | None = None,
    grid: GridSpec | None = None,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    default_without_grid: str = "fairway",
) -> str:
    """Resolve a canonical surface class at a course-local horizontal point."""
    if surface_class_grid is not None:
        if grid is None:
            raise ValueError("grid is required when surface_class_grid is set")
        if surface_class_grid.shape != (grid.height, grid.width):
            raise ValueError("surface_class_grid must match the analysis grid shape")
        easting, northing = _local_to_ground_easting_northing(grid, x_east, z_south)
        col, row = grid.column_row(easting, northing)
        ci = int(round(col))
        ri = int(round(row))
        if not (0 <= ci < grid.width and 0 <= ri < grid.height):
            return "unknown"
        return normalize_surface_class(str(surface_class_grid[ri, ci]))
    if surface_class_resolver is not None:
        return normalize_surface_class(surface_class_resolver(x_east, z_south))
    return normalize_surface_class(default_without_grid)


def surface_coeffs_at(
    x_east: float,
    z_south: float,
    *,
    surface_class_grid: np.ndarray | None = None,
    grid: GridSpec | None = None,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    default_without_grid: str = "fairway",
) -> SurfaceContactCoeffs:
    """Contact coefficients at a horizontal location; fairway when no class source exists."""
    label = surface_class_at_horizontal(
        x_east,
        z_south,
        surface_class_grid=surface_class_grid,
        grid=grid,
        surface_class_resolver=surface_class_resolver,
        default_without_grid=default_without_grid,
    )
    return ASSUMED_SURFACE_COEFFS[label]


def terrain_normal_local(
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    x_east: float,
    z_south: float,
    *,
    sample_spacing_m: float | None = None,
) -> np.ndarray:
    """Unit outward normal from sampled terrain (Y up) via centered differences."""
    ds = sample_spacing_m if sample_spacing_m is not None else grid.spacing_x
    if ds <= 0.0:
        raise ValueError("sample_spacing_m must be positive")
    easting, northing = _local_to_ground_easting_northing(grid, x_east, z_south)
    col, row = grid.column_row(easting, northing)
    max_ds = min(
        col * grid.spacing_x,
        (grid.width - 1 - col) * grid.spacing_x,
        row * grid.spacing_x,
        (grid.height - 1 - row) * grid.spacing_x,
        ds,
    )
    if max_ds < grid.spacing_x * 0.25:
        return np.array([0.0, 1.0, 0.0], dtype=np.float64)
    ds = max_ds

    def _h(x: float, z: float) -> float:
        gh = ground_height_local(elevation, valid, grid, base_elevation_m, x, z)
        if gh is None:
            raise ValueError("terrain normal requires valid height samples")
        return gh

    dhdx = (_h(x_east + ds, z_south) - _h(x_east - ds, z_south)) / (2.0 * ds)
    dhdz = (_h(x_east, z_south + ds) - _h(x_east, z_south - ds)) / (2.0 * ds)
    normal = np.array([-dhdx, 1.0, -dhdz], dtype=np.float64)
    norm = float(np.linalg.norm(normal))
    if norm < 1e-12:
        return np.array([0.0, 1.0, 0.0], dtype=np.float64)
    return normal / norm


def apply_impact_bounce(
    velocity_m_s: np.ndarray,
    surface_normal: np.ndarray,
    coeffs: SurfaceContactCoeffs,
) -> np.ndarray:
    """One impact: split normal/tangential velocity, apply restitution and Coulomb friction."""
    v = np.asarray(velocity_m_s, dtype=np.float64)
    n = np.asarray(surface_normal, dtype=np.float64)
    n_norm = float(np.linalg.norm(n))
    if n_norm < 1e-12:
        raise ValueError("surface_normal must be non-zero")
    n = n / n_norm
    v_n_scalar = float(np.dot(v, n))
    v_n = v_n_scalar * n
    v_t = v - v_n
    v_n_out_scalar = -coeffs.restitution * v_n_scalar
    t_mag = float(np.linalg.norm(v_t))
    if t_mag > 1e-15:
        t_dir = v_t / t_mag
        t_mag_out = max(0.0, t_mag - coeffs.impact_friction * abs(v_n_scalar))
        v_t_out = t_dir * t_mag_out
    else:
        v_t_out = np.zeros(3, dtype=np.float64)
    return v_n_out_scalar * n + v_t_out


def _snap_to_terrain(
    position_m: np.ndarray,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
) -> np.ndarray:
    p = np.asarray(position_m, dtype=np.float64).copy()
    gh = ground_height_local(
        elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2])
    )
    if gh is None:
        raise ValueError("position has no valid terrain sample")
    p[1] = gh
    return p


def simulate_roll_to_stop(
    position_m: np.ndarray,
    velocity_m_s: np.ndarray,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    coeffs: SurfaceContactCoeffs,
    *,
    gravity_m_s2: float = GRAVITY_M_S2,
    dt_s: float = 0.01,
    max_time_s: float = 600.0,
    stop_speed_m_s: float = 0.08,
    max_distance_m: float | None = None,
    record_samples: list[dict[str, float]] | None = None,
    t0: float = 0.0,
    sample_interval_s: float = 0.08,
) -> tuple[np.ndarray, np.ndarray, float]:
    """Roll on sampled terrain until tangential speed falls below ``stop_speed_m_s``.

    ``max_distance_m`` stops the roll after that horizontal distance from the start.
    A downhill slope can otherwise run for hundreds of meters.
    """
    p = _snap_to_terrain(position_m, elevation, valid, grid, base_elevation_m)
    origin_x, origin_z = float(p[0]), float(p[2])
    v = np.asarray(velocity_m_s, dtype=np.float64).copy()
    t = 0.0
    next_sample = sample_interval_s
    if record_samples is not None:
        record_samples.append({"t": round(float(t0), 4), "x": round(float(p[0]), 3), "y": round(float(p[1]), 3), "z": round(float(p[2]), 3)})
    g_vec = np.array([0.0, -gravity_m_s2, 0.0], dtype=np.float64)
    while t < max_time_s:
        if (
            ground_height_local(
                elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2])
            )
            is None
        ):
            break
        n = terrain_normal_local(elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2]))
        v = v - np.dot(v, n) * n
        speed = float(np.linalg.norm(v))
        if speed < stop_speed_m_s:
            break
        if max_distance_m is not None:
            traveled = float(np.hypot(float(p[0]) - origin_x, float(p[2]) - origin_z))
            if traveled >= max_distance_m:
                break
        g_n = abs(float(np.dot(g_vec, n)))
        a = g_vec - np.dot(g_vec, n) * n
        if speed > 1e-12:
            a = a - (coeffs.rolling_friction * g_n / speed) * v
        v_next = v + a * dt_s
        p_next = p + v_next * dt_s
        if (
            ground_height_local(
                elevation,
                valid,
                grid,
                base_elevation_m,
                float(p_next[0]),
                float(p_next[2]),
            )
            is None
        ):
            break
        p_next = _snap_to_terrain(p_next, elevation, valid, grid, base_elevation_m)
        p, v = p_next, v_next
        t += dt_s
        if record_samples is not None and t >= next_sample:
            record_samples.append({"t": round(float(t0 + t), 4), "x": round(float(p[0]), 3), "y": round(float(p[1]), 3), "z": round(float(p[2]), 3)})
            next_sample += sample_interval_s
    p = _snap_to_terrain(p, elevation, valid, grid, base_elevation_m)
    n = terrain_normal_local(elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2]))
    v = v - np.dot(v, n) * n
    if record_samples is not None:
        record_samples.append({"t": round(float(t0 + max(t, 0.05)), 4), "x": round(float(p[0]), 3), "y": round(float(p[1]), 3), "z": round(float(p[2]), 3)})
    return p, v, t


@dataclass(frozen=True)
class ShotRestState:
    """Ball state after one bounce and roll on the analysis grid."""

    flight: TerrainLanding
    """First ballistic contact."""

    post_bounce_velocity_m_s: np.ndarray
    roll_time_s: float
    position_m: np.ndarray
    velocity_m_s: np.ndarray
    surface_class_used: str


def simulate_shot_to_rest(
    speed_m_s: float,
    launch_angle_rad: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    *,
    launch_x_m: float = 0.0,
    launch_z_m: float = 0.0,
    launch_height_local_m: float | None = None,
    aim_azimuth_rad: float = 0.0,
    surface_class_grid: np.ndarray | None = None,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    default_surface_without_grid: str = "fairway",
    gravity_m_s2: float = GRAVITY_M_S2,
    flight_dt_s: float = 0.002,
    roll_dt_s: float = 0.01,
    max_time_s: float = 600.0,
    max_roll_distance_m: float | None = None,
) -> ShotRestState:
    """Vacuum flight to first contact, one bounce, then roll until stop."""
    flight = simulate_terrain_projectile(
        speed_m_s,
        launch_angle_rad,
        elevation,
        valid,
        grid,
        base_elevation_m,
        launch_x_m=launch_x_m,
        launch_z_m=launch_z_m,
        launch_height_local_m=launch_height_local_m,
        aim_azimuth_rad=aim_azimuth_rad,
        gravity_m_s2=gravity_m_s2,
        dt_s=flight_dt_s,
        max_time_s=max_time_s,
    )
    x_land, z_land = float(flight.position_m[0]), float(flight.position_m[2])
    cls_label = surface_class_at_horizontal(
        x_land,
        z_land,
        surface_class_grid=surface_class_grid,
        grid=grid,
        surface_class_resolver=surface_class_resolver,
        default_without_grid=default_surface_without_grid,
    )
    coeffs = surface_coeffs_at(
        x_land,
        z_land,
        surface_class_grid=surface_class_grid,
        grid=grid,
        surface_class_resolver=surface_class_resolver,
        default_without_grid=default_surface_without_grid,
    )
    normal = terrain_normal_local(elevation, valid, grid, base_elevation_m, x_land, z_land)
    v_bounce = apply_impact_bounce(flight.velocity_m_s, normal, coeffs)
    p_rest, v_rest, roll_t = simulate_roll_to_stop(
        flight.position_m,
        v_bounce,
        elevation,
        valid,
        grid,
        base_elevation_m,
        coeffs,
        gravity_m_s2=gravity_m_s2,
        dt_s=roll_dt_s,
        max_time_s=max_time_s,
        max_distance_m=max_roll_distance_m,
    )
    return ShotRestState(
        flight=flight,
        post_bounce_velocity_m_s=v_bounce,
        roll_time_s=roll_t,
        position_m=p_rest,
        velocity_m_s=v_rest,
        surface_class_used=cls_label,
    )