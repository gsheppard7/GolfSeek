"""Point-mass golf ball with quadratic drag and Magnus lift.

Integration is semi-implicit Euler. A single displayed shot uses ``dt`` of
0.002 s. Monte Carlo draws may use a coarser ``dt`` (default 0.008 s) and say
so on the result. Coefficients are literature defaults, not a personal fit:

- drag coefficient Cd = 0.13
- lift coefficient Cl = min(0.34, 0.40 * S), S = radius * |spin| / airspeed
- Cd and Cl are constant values in the published range for a dimpled ball, picked so a calm driver near 80 m/s can approach a 310-yard carry. They are not a personal calibration.
- spin decays as exp(-dt / 20 s)
- ball mass 0.04593 kg, radius 0.021335 m
- dry-air density from the ideal gas law at the given temperature and pressure

The course frame is X east, Y up, Z south. Backspin for a shot aimed east is
angular velocity about +Z. A positive spin-axis tilt leans that axis toward +Y
and curves the ball toward north (−Z) when the aim is east. The opposite tilt
curves the opposite way.

Vertical exaggeration is not an input. Terrain height comes from the analysis
grid. Nodata aborts the shot. Water and wetland contacts stop the ball and
record a penalty event; they do not roll.
"""

from __future__ import annotations

import math
from typing import Any, Callable

import numpy as np

from golfseek.grid import GridSpec
from golfseek.projectile import (
    GRAVITY_M_S2,
    SurfaceContactCoeffs,
    apply_impact_bounce,
    ground_height_local,
    launch_velocity_east_up,
    simulate_roll_to_stop,
    terrain_normal_local,
)

# Fraction of tangential speed kept after impact. This stands in for backspin
# check-up, which this point-mass model does not resolve at the surface.
# Gate D tests keep ASSUMED_SURFACE_COEFFS and do not use this table.
TANGENTIAL_KEEP: dict[str, float] = {
    "fairway": 0.42,
    "tee": 0.42,
    "green": 0.28,
    "rough": 0.18,
    "deep_rough": 0.10,
    "bunker": 0.04,
    "cart_path": 0.72,
    "tree_canopy": 0.16,
    "unknown": 0.24,
}
BALLISTIC_CONTACT: dict[str, SurfaceContactCoeffs] = {
    "fairway": SurfaceContactCoeffs(0.22, 0.55, 0.42),
    "tee": SurfaceContactCoeffs(0.24, 0.50, 0.40),
    "green": SurfaceContactCoeffs(0.28, 0.48, 0.36),
    "rough": SurfaceContactCoeffs(0.16, 0.70, 0.62),
    "deep_rough": SurfaceContactCoeffs(0.12, 0.80, 0.75),
    "bunker": SurfaceContactCoeffs(0.08, 0.85, 0.90),
    "cart_path": SurfaceContactCoeffs(0.35, 0.40, 0.28),
    "tree_canopy": SurfaceContactCoeffs(0.15, 0.70, 0.60),
    "unknown": SurfaceContactCoeffs(0.16, 0.70, 0.60),
}

MODEL_VERSION = "ballistic-1"
BALL_MASS_KG = 0.04593
BALL_RADIUS_M = 0.021335
# Constant coefficients in the published range for a dimpled ball, chosen so a
# calm driver near 80 m/s can approach the stated 310-yard carry. Not a personal fit.
CD = 0.13
CL_PER_SPIN = 0.40
CL_MAX = 0.34
SPIN_DECAY_S = 20.0
GAS_R = 287.05
YARD_M = 0.9144
PENALTY_SURFACES = frozenset({"water", "wetland", "wetlands"})
REFERENCE_DT_S = 0.008


def air_density_kg_m3(temperature_c: float, pressure_pa: float) -> float:
    if pressure_pa <= 0:
        raise ValueError("pressure_pa must be positive")
    kelvin = float(temperature_c) + 273.15
    if kelvin <= 0:
        raise ValueError("temperature_c is below absolute zero")
    return float(pressure_pa) / (GAS_R * kelvin)


def _unit(vector: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vector))
    if norm < 1e-12:
        raise ValueError("spin axis is zero")
    return vector / norm


def spin_vector_rad_s(aim_azimuth_rad: float, spin_rpm: float, spin_axis_tilt_rad: float) -> np.ndarray:
    """Backspin axis plus a tilt toward up. See the module docstring for the sign."""
    aim_h = np.array([math.cos(aim_azimuth_rad), 0.0, math.sin(aim_azimuth_rad)], dtype=np.float64)
    up = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    backspin_axis = np.cross(aim_h, up)
    axis = math.cos(spin_axis_tilt_rad) * backspin_axis + math.sin(spin_axis_tilt_rad) * up
    omega = spin_rpm * 2.0 * math.pi / 60.0
    return _unit(axis) * omega


def wind_vector_m_s(wind_speed_m_s: float, wind_from_deg: float) -> np.ndarray:
    """Wind velocity in the local frame. ``wind_from_deg`` is the direction the wind comes from, clockwise from north."""
    speed = float(wind_speed_m_s)
    bearing = math.radians(float(wind_from_deg))
    going_east = -math.sin(bearing) * speed
    going_north = -math.cos(bearing) * speed
    return np.array([going_east, 0.0, -going_north], dtype=np.float64)


def aero_acceleration(velocity_m_s: np.ndarray, omega_rad_s: np.ndarray, wind_m_s: np.ndarray, density: float) -> np.ndarray:
    # Three-component arithmetic avoids allocating multiple small arrays per step.
    x, y, z = map(float, velocity_m_s - wind_m_s)
    i, j, k = map(float, omega_rad_s)
    speed = math.sqrt(x*x + y*y + z*z)
    if speed < 1e-6:
        return np.array([0.0, -GRAVITY_M_S2, 0.0])
    spin = math.sqrt(i*i + j*j + k*k)
    cx, cy, cz = j*z - k*y, k*x - i*z, i*y - j*x
    magnitude = math.sqrt(cx*cx + cy*cy + cz*cz)
    area = math.pi * BALL_RADIUS_M * BALL_RADIUS_M
    drag = -0.5 * density * CD * area * speed
    lift = 0.0
    if spin > 1e-8 and magnitude > 1e-8:
        cl = min(CL_MAX, CL_PER_SPIN * (BALL_RADIUS_M * spin / speed))
        lift = 0.5 * density * cl * area * speed * speed / magnitude
    return np.array([(drag*x + lift*cx) / BALL_MASS_KG,
                     (drag*y + lift*cy) / BALL_MASS_KG - GRAVITY_M_S2,
                     (drag*z + lift*cz) / BALL_MASS_KG])


def _surface_name(
    x_east: float,
    z_south: float,
    *,
    grid: GridSpec | None,
    surface_class_resolver: Callable[[float, float], str] | None,
) -> str:
    if surface_class_resolver is not None:
        label = surface_class_resolver(x_east, z_south)
        return (label or "unknown").strip().lower().replace(" ", "_")
    if grid is None:
        return "fairway"
    return "fairway"


def _is_penalty(label: str) -> bool:
    return label in PENALTY_SURFACES


def _sample_record(time_s: float, position: np.ndarray) -> dict[str, float]:
    return {
        "t": round(float(time_s), 4),
        "x": round(float(position[0]), 3),
        "y": round(float(position[1]), 3),
        "z": round(float(position[2]), 3),
    }


def _thin_records(records: list[dict[str, float]], limit: int) -> list[dict[str, float]]:
    if len(records) <= limit:
        return records
    indexes = np.linspace(0, len(records) - 1, limit)
    chosen = []
    seen: set[int] = set()
    for value in indexes:
        index = int(round(float(value)))
        if index not in seen:
            seen.add(index)
            chosen.append(records[index])
    if chosen[-1] is not records[-1]:
        chosen.append(records[-1])
    return chosen


def _integrate_flight(
    position: np.ndarray,
    velocity: np.ndarray,
    omega: np.ndarray,
    *,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    wind: np.ndarray,
    density: float,
    dt_s: float,
    max_time_s: float,
    samples: list[dict[str, float]] | None,
    t0: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """Fly until the point mass crosses the analysis-grid surface. Raises on nodata."""
    if dt_s <= 0:
        raise ValueError("dt_s must be positive")
    p = np.asarray(position, dtype=np.float64).copy()
    v = np.asarray(velocity, dtype=np.float64).copy()
    w = np.asarray(omega, dtype=np.float64).copy()
    t = float(t0)
    sample_every = max(dt_s, 0.04)
    next_sample = t
    deadline = t0 + max_time_s
    g0 = ground_height_local(elevation, valid, grid, base_elevation_m, float(p[0]), float(p[2]))
    while t < deadline:
        acceleration = aero_acceleration(v, w, wind, density)
        v_next = v + acceleration * dt_s
        p_next = p + v_next * dt_s
        w_next = w * math.exp(-dt_s / SPIN_DECAY_S)
        g1 = ground_height_local(elevation, valid, grid, base_elevation_m, float(p_next[0]), float(p_next[2]))
        if g0 is None or g1 is None:
            raise ValueError("trajectory left valid terrain samples; nodata is not treated as height zero")
        h0 = float(p[1] - g0)
        h1 = float(p_next[1] - g1)
        if h0 >= -1e-6 and h1 <= 1e-6 and (h0 - h1) > 1e-9 and float(v_next[1]) <= 0.2:
            frac = h0 / (h0 - h1) if (h0 - h1) > 1e-12 else 1.0
            frac = min(max(frac, 0.0), 1.0)
            p_land = p + frac * (p_next - p)
            g_land = ground_height_local(elevation, valid, grid, base_elevation_m, float(p_land[0]), float(p_land[2]))
            if g_land is None:
                raise ValueError("landing point has no valid terrain sample; nodata is not treated as height zero")
            p_land[1] = g_land
            v_land = v + frac * (v_next - v)
            t_land = t + frac * dt_s
            if samples is not None:
                samples.append(_sample_record(t_land, p_land))
            return p_land, v_land, w_next, t_land
        p, v, w, g0 = p_next, v_next, w_next, g1
        t += dt_s
        if samples is not None and t + 1e-9 >= next_sample:
            samples.append(_sample_record(t, p))
            next_sample += sample_every
    raise RuntimeError("ballistic flight exceeded max_time_s without landing")


def _landing_angle_deg(velocity: np.ndarray) -> float:
    horizontal = math.hypot(float(velocity[0]), float(velocity[2]))
    return math.degrees(math.atan2(max(0.0, -float(velocity[1])), max(horizontal, 1e-9)))


def simulate_ballistic_shot(
    *,
    ball_speed_m_s: float,
    launch_angle_deg: float,
    aim_azimuth_deg: float,
    spin_rpm: float,
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    base_elevation_m: float,
    launch_x_m: float = 0.0,
    launch_z_m: float = 0.0,
    spin_axis_tilt_deg: float = 0.0,
    wind_speed_m_s: float = 0.0,
    wind_from_deg: float = 0.0,
    temperature_c: float = 20.0,
    pressure_pa: float = 101325.0,
    surface_class_resolver: Callable[[float, float], str] | None = None,
    dt_s: float = 0.002,
    max_bounces: int = 5,
    record_path: bool = True,
    max_roll_distance_m: float | None = 150.0,
    max_time_s: float = 20.0,
) -> dict[str, Any]:
    """Integrate flight, bounces, and roll. The returned path is not clipped to a distance."""
    if ball_speed_m_s <= 0:
        raise ValueError("ball_speed_m_s must be positive")
    if launch_angle_deg <= 0:
        raise ValueError("launch_angle_deg must be above horizontal")
    density = air_density_kg_m3(temperature_c, pressure_pa)
    wind = wind_vector_m_s(wind_speed_m_s, wind_from_deg)
    aim = math.radians(aim_azimuth_deg)
    ground = ground_height_local(elevation, valid, grid, base_elevation_m, launch_x_m, launch_z_m)
    if ground is None:
        raise ValueError("launch point has no valid terrain sample; nodata is not treated as height zero")
    velocity = launch_velocity_east_up(ball_speed_m_s, math.radians(launch_angle_deg), aim_azimuth_rad=aim)
    omega = spin_vector_rad_s(aim, spin_rpm, math.radians(spin_axis_tilt_deg))
    position = np.array([launch_x_m, ground + 0.01, launch_z_m], dtype=np.float64)
    samples: list[dict[str, float]] = [_sample_record(0.0, position)]
    warnings: list[str] = []
    events: list[dict[str, Any]] = []
    bounces: list[dict[str, Any]] = []
    first_contact: dict[str, Any] | None = None
    first_velocity = velocity.copy()
    apex = float(position[1])
    roll_samples: list[dict[str, float]] = []
    rest_position = position
    rest_class = "unknown"
    flight_time = 0.0

    for bounce_index in range(max_bounces + 1):
        position, velocity, omega, flight_time = _integrate_flight(
            position,
            velocity,
            omega,
            elevation=elevation,
            valid=valid,
            grid=grid,
            base_elevation_m=base_elevation_m,
            wind=wind,
            density=density,
            dt_s=dt_s,
            max_time_s=max_time_s,
            samples=samples if record_path else None,
            t0=flight_time,
        )
        apex = max(apex, max(point["y"] for point in samples))
        label = _surface_name(float(position[0]), float(position[2]), grid=grid, surface_class_resolver=surface_class_resolver)
        contact = {
            "t": round(flight_time, 4),
            "x": round(float(position[0]), 3),
            "z": round(float(position[2]), 3),
            "surface": label,
        }
        rest_position = position
        rest_class = label
        if first_contact is None:
            first_contact = contact
            first_velocity = velocity.copy()
        if _is_penalty(label):
            events.append({"type": "penalty", "surface": label, **contact})
            warnings.append(f"Ball stopped in {label}. This is a penalty event, not a lie you play from.")
            break
        if bounce_index >= max_bounces:
            events.append({"type": "bounce_limit", **contact})
            warnings.append("Bounce count reached the model limit. The flight path was not cut to a distance.")
            break
        coeffs = BALLISTIC_CONTACT.get(label, BALLISTIC_CONTACT["unknown"])
        normal = terrain_normal_local(elevation, valid, grid, base_elevation_m, float(position[0]), float(position[2]))
        bounced = apply_impact_bounce(velocity, normal, coeffs)
        keep = TANGENTIAL_KEEP.get(label, TANGENTIAL_KEEP["unknown"])
        normal_part = np.dot(bounced, normal) * normal
        bounced = normal_part + (bounced - normal_part) * keep
        bounces.append({**contact, "bounce_index": bounce_index})
        events.append({"type": "bounce", "bounce_index": bounce_index, **contact})
        normal_speed = abs(float(np.dot(bounced, normal)))
        if normal_speed < 1.5:
            start_roll = position.copy()
            rest_position, _rest_v, _roll_t = simulate_roll_to_stop(
                position,
                bounced,
                elevation,
                valid,
                grid,
                base_elevation_m,
                coeffs,
                dt_s=max(dt_s, 0.01),
                max_time_s=12.0,
                max_distance_m=max_roll_distance_m,
            )
            if max_roll_distance_m is not None:
                traveled = float(np.hypot(rest_position[0] - start_roll[0], rest_position[2] - start_roll[2]))
                if traveled >= max_roll_distance_m - 0.05:
                    warnings.append("Roll stopped at the modeled distance limit. The flight path was not cut short.")
                    events.append({"type": "roll_limit", "distance_m": round(traveled, 2)})
            roll_samples = [
                _sample_record(flight_time, start_roll),
                _sample_record(flight_time + 0.2, rest_position),
            ]
            rest_class = _surface_name(float(rest_position[0]), float(rest_position[2]), grid=grid, surface_class_resolver=surface_class_resolver)
            if _is_penalty(rest_class):
                events.append({"type": "penalty", "surface": rest_class})
                warnings.append(f"Ball stopped in {rest_class}. This is a penalty event, not a lie you play from.")
            break
        position = position.copy()
        position[1] = float(position[1]) + 0.02
        velocity = bounced

    if first_contact is None:
        raise RuntimeError("ballistic shot produced no ground contact")

    carry = float(np.hypot(first_contact["x"] - launch_x_m, first_contact["z"] - launch_z_m))
    total = float(np.hypot(float(rest_position[0]) - launch_x_m, float(rest_position[2]) - launch_z_m))
    trajectory = _thin_records(samples, 90) if record_path else []
    if record_path and roll_samples:
        trajectory = _thin_records(trajectory + roll_samples, 100)
    return {
        "model": MODEL_VERSION,
        "calibration": "literature_default",
        "assumptions": True,
        "verified": False,
        "integration": {"method": "semi_implicit_euler", "dt_s": dt_s, "spin_decay_s": SPIN_DECAY_S},
        "launch": {
            "ball_speed_m_s": float(ball_speed_m_s),
            "launch_angle_deg": float(launch_angle_deg),
            "aim_azimuth_deg_from_east": float(aim_azimuth_deg),
            "spin_rpm": float(spin_rpm),
            "spin_axis_tilt_deg": float(spin_axis_tilt_deg),
        },
        "environment": {
            "wind_speed_m_s": float(wind_speed_m_s),
            "wind_from_deg": float(wind_from_deg),
            "temperature_c": float(temperature_c),
            "pressure_pa": float(pressure_pa),
            "air_density_kg_m3": density,
            "source": "manual",
        },
        "trajectory": trajectory,
        "first_contact": first_contact,
        "bounces": bounces,
        "roll": roll_samples,
        "rest": {
            "x": round(float(rest_position[0]), 3),
            "y": round(float(rest_position[1]), 3),
            "z": round(float(rest_position[2]), 3),
            "surface": rest_class,
        },
        "carry_m": carry,
        "total_m": total,
        "apex_m": float(apex - ground) if record_path else None,
        "flight_time_s": float(flight_time),
        "landing_angle_deg": _landing_angle_deg(first_velocity),
        "events": events,
        "warnings": warnings,
        "limit_exceeded": False,
    }
