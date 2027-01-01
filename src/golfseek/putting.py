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


def _hole_number(body):
    hole = body.get("hole")
    if type(hole) is not int or not 1 <= hole <= 18:
        raise ValueError("Expected hole number 1–18.")
    return hole


def putt_cloud(runtime, body):
    hole = _hole_number(body)
    start = float(body["easting"]), float(body["northing"])
    pin = _pin_xy(runtime, hole)
    x, z = _local(runtime, *start)
    if not pin or runtime.resolve(x, z) != "green" or math.dist(start, pin) > 100:
        raise ValueError("Choose a start on the green near this pin.")
    count = min(100, max(1, int(body.get("count", 64))))
    seed = int(body["seed"])
    rows = []
    # Preserve seeded planner replays unless a caller explicitly selects speed.
    if "stimp_ft" in body:
        from golfseek.green_analysis import Green

        green = Green(runtime, hole)
        read = green_request(
            runtime,
            dict(
                body,
                hole=hole,
                ball=dict(easting=start[0], northing=start[1]),
                cup=dict(easting=pin[0], northing=pin[1]),
            ),
            green=green,
        )
        if not read["supported"]:
            raise ValueError(read["reason"])
        for i in range(count):
            rng = Random(seed + i)
            angle = math.radians(read["aim_deg_from_east"] + rng.gauss(0, 1.5))
            speed = read["speed_m_s"] * math.sqrt(max(0.01, rng.gauss(1, 0.1)))
            run = simulate(
                green,
                read["ball_m"],
                read["cup_m"],
                angle,
                speed,
                resistance(read["stimp_ft"]),
            )
            if run["outcome"] in {"holed", "stopped"}:
                u, v = run["trajectory"][-1][:2]
                rows.append(
                    dict(
                        rest_x=u,
                        rest_z=v,
                        surface="holed" if run["outcome"] == "holed" else "green",
                    )
                )
    else:
        rows = _legacy_rows(runtime, start, pin, hole, seed, count)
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


def _legacy_rows(runtime, start, pin, hole, seed, count):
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
    return rows


# Small-grade rolling sphere approximation. Stimp is a distance, converted
# once at the boundary. The assumed ramp exit speed sets effective drag.
ROLL_G = GRAVITY_M_S2 * 5 / 7


def resistance(stimp_ft):
    return 1.83**2 / (2 * stimp_ft * 0.3048)


def simulate(green, ball, cup, angle, speed, drag, dt=0.025, capture=True):
    """Replay until capture, rest or loss of support. Track closest segment."""
    x, z = ball
    px, pz = cup
    vx, vz = speed * math.cos(angle), speed * math.sin(angle)
    node = green.sample(x, z)
    path = []
    best = math.inf
    closest = None
    outcome = "time_limit"
    elapsed = 0.0
    for _ in range(min(4000, math.ceil(20 / dt))):
        velocity = math.hypot(vx, vz)
        path.append([x, z, float(node[0]), elapsed, velocity])
        if velocity < 0.005:
            outcome = "stopped"
            break
        ax, az = -ROLL_G * float(node[1]), -ROLL_G * float(node[2])
        decel = drag - (ax * vx + az * vz) / velocity
        step = min(dt, velocity / decel if decel > 0 else dt)
        wx = vx + (ax - drag * vx / velocity) * step
        wz = vz + (az - drag * vz / velocity) * step
        dx, dz = (vx + wx) * step / 2, (vz + wz) * step / 2
        t = max(
            0.0,
            min(1.0, ((px - x) * dx + (pz - z) * dz) / max(1e-18, dx * dx + dz * dz)),
        )
        u, v = x + t * dx, z + t * dz
        miss = math.hypot(u - px, v - pz)
        crossing = math.hypot(vx + t * (wx - vx), vz + t * (wz - vz))
        made = capture and miss <= CAPTURE_M and crossing <= MAX_CAPTURE_SPEED
        end = (u, v) if made else (x + dx, z + dz)
        if not green.segment(x, z, *end) or (made and not green.segment(u, v, px, pz)):
            outcome = green.failure(*end)
            break
        if miss < best:
            best = miss
            closest = (u, v, crossing, elapsed + t * step)
        if made:
            path.append(
                [px, pz, float(green.sample(px, pz)[0]), elapsed + t * step, 0.0]
            )
            outcome = "holed"
            break
        x, z = end
        vx, vz = wx, wz
        node = green.sample(x, z)
        elapsed += step
    return dict(outcome=outcome, trajectory=path, closest=closest)


def solve(green, ball, cup, drag):
    """Bounded shooting with lateral and kinetic energy corrections."""
    x, z = ball
    px, pz = cup
    distance = math.dist(ball, cup)
    direct = math.atan2(pz - z, px - x)
    angle = direct
    finish = 0.45
    rise = float(green.sample(px, pz)[0] - green.sample(x, z)[0])
    energy = drag * distance + ROLL_G * rise + finish**2 / 2
    if energy <= 0:
        return None, "no_solution"
    for _ in range(20):
        if not 0 < energy <= 18 or abs(angle - direct) > 1.25:
            break
        speed = math.sqrt(2 * energy)
        trial = simulate(green, ball, cup, angle, speed, drag, capture=False)
        if trial["closest"] is None:
            return None, trial["outcome"]
        u, v, s, t = trial["closest"]
        if math.hypot(px - u, pz - v) < 0.012 and abs(s - finish) < 0.08:
            replay = simulate(green, ball, cup, angle, speed, drag)
            if replay["outcome"] == "holed":
                return (angle, speed, replay), None
        if (
            trial["outcome"] in {"unsafe_gap_or_edge", "off_green"}
            and math.dist((u, v), cup) > 0.1
            and t >= trial["trajectory"][-1][3] - 0.001
        ):
            return None, trial["outcome"]
        lateral = (pz - v) * math.cos(angle) - (px - u) * math.sin(angle)
        angle += max(-0.3, min(0.3, 0.85 * lateral / max(distance, speed * t * 0.65)))
        short = max(0, (px - u) * math.cos(direct) + (pz - v) * math.sin(direct))
        energy += 0.8 * (
            (finish**2 - s**2) / 2 + (drag + ROLL_G * rise / distance) * short
        )
    return None, "no_solution"


def green_request(runtime, body, *, coverage=False, green=None):
    from golfseek.green_analysis import Green

    hole = _hole_number(body)
    green = green or Green(runtime, hole)
    if coverage or green.reason:
        return green.coverage()
    stimp = float(body.get("stimp_ft", 10))
    if not 5 <= stimp <= 15:
        raise ValueError("Expected Stimp distance 5–15 ft.")

    def point(key):
        p = body[key]
        xy = _local(runtime, p["easting"], p["northing"])
        if not all(map(math.isfinite, xy)):
            raise ValueError("Expected finite projected coordinates.")
        return xy

    ball, cup = point("ball"), point("cup")
    result = dict(green.info, ball_m=ball, cup_m=cup, stimp_ft=stimp, supported=False)
    for p in (ball, cup):
        if green.sample(*p) is None:
            return dict(result, reason=green.failure(*p))
    d = math.dist(ball, cup)
    if d <= CAPTURE_M:
        return dict(result, reason="already_at_cup")
    drag = resistance(stimp)
    solution, reason = solve(green, ball, cup, drag)
    if not solution:
        return dict(result, reason=reason)
    angle, speed, replay = solution
    direct = math.atan2(cup[1] - ball[1], cup[0] - ball[0])
    offset = d * math.tan(angle - direct)
    sensitivity = []
    for name, a, k, f in (
        ("slower_green", 0, 1, 0.9),
        ("faster_green", 0, 1, 1.1),
        ("left", -1.5, 1, 1),
        ("right", 1.5, 1, 1),
        ("soft", 0, 0.95, 1),
        ("firm", 0, 1.05, 1),
    ):
        run = simulate(green, ball, cup, angle + math.radians(a), speed * k, drag / f)
        end = run["trajectory"][-1][:2]
        sensitivity.append(
            dict(
                case=name,
                outcome=run["outcome"],
                end_m=end,
                remaining_m=(
                    math.dist(end, cup)
                    if run["outcome"] in {"holed", "stopped"}
                    else None
                ),
            )
        )
    return dict(
        result,
        supported=True,
        reason=None,
        aim_deg_from_east=math.degrees(angle) % 360,
        aim_offset_m=offset,
        aim_m=[cup[0] - offset * math.sin(direct), cup[1] + offset * math.cos(direct)],
        break_m=abs(offset),
        break_direction=(
            "straight" if abs(offset) < 0.005 else ("left" if offset > 0 else "right")
        ),
        speed_m_s=speed,
        flat_roll_m=speed**2 / (2 * drag),
        replay=replay,
        sensitivity=sensitivity,
    )
