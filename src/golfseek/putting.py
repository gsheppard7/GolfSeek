"""Optional practice putts. Coarse terrain and assumed pace, no surveyed green read."""

from collections import Counter
import math
from random import Random

from golfseek.areas import search_areas
from golfseek.projectile import (
    ASSUMED_SURFACE_COEFFS,
    GRAVITY_M_S2,
    ground_height_local,
    terrain_normal_local,
)
from golfseek.shot_api import _local, _ground, _pin_xy

# Scenario parameters only. Capture requires a slow pass close to the pin.
CAPTURE_M = 0.05
MAX_CAPTURE_SPEED = 1.1
STEP_S = 0.05


def roll(runtime, start, pin, hole, seed):
    x, z = _local(runtime, *start)
    px, pz = _local(runtime, *pin)
    terrain = runtime.elevation, runtime.valid, runtime.grid, runtime.base
    rng = Random(seed)
    distance = math.hypot(px - x, pz - z)
    aim = math.atan2(pz - z, px - x) + math.radians(rng.gauss(0, 1.5))
    y = ground_height_local(*terrain, x, z)
    target_y = ground_height_local(*terrain, px, pz)
    if y is None or target_y is None:
        return None
    # Set initial kinetic energy for a pace just beyond the pin, accounting
    # for net elevation. Integrate horizontal motion over the local slopes.
    pace = max(0.05, distance * rng.gauss(1, 0.1) + min(0.25, distance * 0.2))
    friction = ASSUMED_SURFACE_COEFFS["green"].rolling_friction
    speed = math.sqrt(2 * GRAVITY_M_S2 * max(0.005, friction * pace + target_y - y))
    vx, vz = speed * math.cos(aim), speed * math.sin(aim)
    path = [dict(x=x, y=y, z=z)]
    surface = "green"
    made = False
    for i in range(300):
        velocity = math.hypot(vx, vz)
        if velocity < 0.04 or surface in {"water", "wetlands", "wetland"}:
            break
        try:
            nx, ny, nz = terrain_normal_local(*terrain, x, z)
        except ValueError:
            return None
        resistance = ASSUMED_SURFACE_COEFFS.get(
            surface, ASSUMED_SURFACE_COEFFS["unknown"]
        ).rolling_friction
        scale = GRAVITY_M_S2 * ny * STEP_S
        drag = max(0, 1 - resistance * scale / velocity)
        vx, vz = vx * drag + nx * scale, vz * drag + nz * scale
        dx, dz = vx * STEP_S, vz * STEP_S
        # Test the segment, so a cup between time steps cannot be skipped.
        t = max(
            0, min(1, ((px - x) * dx + (pz - z) * dz) / max(dx * dx + dz * dz, 1e-12))
        )
        made = (
            velocity <= MAX_CAPTURE_SPEED
            and math.hypot(px - x - t * dx, pz - z - t * dz) <= CAPTURE_M
        )
        x, z = (px, pz) if made else (x + dx, z + dz)
        y = ground_height_local(*terrain, x, z)
        if y is None:
            return None
        path.append(dict(x=float(x), y=y, z=float(z)))
        surface = "holed" if made else runtime.resolve(x, z)
        if made:
            break
    else:
        return None

    def point(p, label):
        e, n = _ground(runtime, p["x"], p["z"])
        return dict(
            local_x_m=p["x"],
            local_z_m=p["z"],
            easting=e,
            northing=n,
            surface_class=label,
        )

    origin = point(path[0], "green")
    return dict(
        hole=hole,
        model="practice_putt",
        club_id="putter",
        start=origin,
        first_contact=origin,
        rest=point(path[-1], surface),
        trajectory=path,
        carry_m=0,
        total_m=math.hypot(x - path[0]["x"], z - path[0]["z"]),
        launch_assumptions=dict(
            speed_m_s=speed,
            launch_angle_deg=0,
            aim_azimuth_deg_from_east=math.degrees(aim),
        ),
        distance_remaining_m=math.hypot(px - x, pz - z),
        note="Practice roll on coarse terrain. Assumed pace and friction.",
        verified=False,
        assumptions=True,
        water=surface in {"water", "wetland", "wetlands"},
    )


def putt_cloud(runtime, body):
    hole = int(body["hole"])
    start = float(body["easting"]), float(body["northing"])
    pin = _pin_xy(runtime, hole)
    x, z = _local(runtime, *start)
    if not pin or runtime.resolve(x, z) != "green" or math.dist(start, pin) > 100:
        raise ValueError("Choose a start on the green near this pin.")
    count = min(100, max(1, int(body.get("count", 64))))
    seed = int(body["seed"])
    rows = []
    for i in range(count):
        result = roll(runtime, start, pin, hole, seed + i)
        if result:
            rest = result["rest"]
            rows.append(
                dict(
                    rest_x=rest["local_x_m"],
                    rest_z=rest["local_z_m"],
                    surface=rest["surface_class"],
                )
            )
    if not rows:
        raise ValueError("No putts finished on valid terrain.")
    return dict(
        model="practice_putt",
        verified=False,
        assumptions=True,
        note="Assumed practice rolls",
        hole=hole,
        seed=seed,
        trajectory_count_completed=len(rows),
        trajectory_count_requested=count,
        resting_local_x_m=[r["rest_x"] for r in rows],
        resting_local_z_m=[r["rest_z"] for r in rows],
        areas=search_areas(rows, x, z, float(body["aim_azimuth_deg"]), padding_m=0.025),
        modes=[],
        surface_mix=dict(counts=dict(Counter(r["surface"] for r in rows))),
    )
