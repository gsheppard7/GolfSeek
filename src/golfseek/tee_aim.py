"""Club-specific tee lines, chosen before playing any scored trials."""

import math
import numpy as np
from shapely import distance, intersects_xy, points

from golfseek.features_holes import numbered_fairway_union
from golfseek.strategy import PENALTY_SURFACES

# Reuse the same disturbances for all candidate lines. Scored hole trials use
# independent seeds. The selected tee's map shows this same planning sample.
AIM_SEED = 314159
AIM_COUNT = 64


def footprint(rows):
    return np.array(
        [[r["landing_x"], r["landing_z"], r["rest_x"], r["rest_z"]] for r in rows]
    ).reshape(-1, 2, 2)


def rank_lines(runtime, hole, fairway, pin, footprints, driver):
    """Score first contacts and rests, with a preference for room on both sides."""
    east = runtime.grid.origin_center_x + footprints[..., 0]
    north = runtime.grid.origin_center_y - footprints[..., 1]
    labels = runtime.lookup.classify_many(east, north)
    green = runtime.greens[hole]
    on_green = (labels == "green") & intersects_xy(green, east, north)
    on_short_grass = (labels == "fairway") & intersects_xy(fairway, east, north)
    # Unitless preferences. Hazards dominate the distance tie-breaker.
    risk = np.select(
        [
            on_green,
            on_short_grass,
            np.isin(labels, list(PENALTY_SURFACES)),
            labels == "bunker",
            labels == "deep_rough",
        ],
        [-0.3, 0.0, 4.0, 2.0, 1.5],
        default=1.0,
    )
    remaining = np.hypot(east[:, :, -1] - pin[0], north[:, :, -1] - pin[1]).mean(axis=1)
    cost = (risk[:, :, 0] * 0.25 + risk[:, :, 1] * 0.75).mean(axis=1) + remaining / (
        125 if driver else 350
    )

    # A single lucky shot shouldn't define the target. Use the median finish
    # and reward clearance from both edges of this hole's fairway.
    cx, cy = np.median(east[:, :, -1], axis=1), np.median(north[:, :, -1], axis=1)
    mid = runtime.lookup.classify_many(cx, cy)
    centered = (mid == "fairway") & intersects_xy(fairway, cx, cy)
    putting = (mid == "green") & intersects_xy(green, cx, cy)
    clearance = np.minimum(18, distance(points(cx, cy), fairway.boundary))
    cost -= np.where(centered, 0.5 + clearance * (0.015 if driver else 0.023), 0)
    cost -= np.where(putting, 1.0, 0)
    return cost


def best_shift(runtime, hole, fairway, pin, start, rows, driver):
    """Rotate the sampled footprint to screen directions at 0.5 degree spacing."""
    offsets = np.arange(-45.0, 45.01, 0.5)
    a = np.radians(offsets)
    c, s = np.cos(a), np.sin(a)
    matrices = np.stack([c, s, -s, c], axis=1).reshape(-1, 2, 2)
    origin = np.array(runtime.grid.local_xz(*start))
    relative = footprint(rows) - origin
    projected = (relative.reshape(-1, 2) @ matrices).reshape(len(a), -1, 2, 2) + origin
    scores = rank_lines(runtime, hole, fairway, pin, projected, driver)
    return float(offsets[np.argmin(scores + np.abs(offsets) * 0.001)])


def choose_tee_line(
    runtime,
    hole,
    start,
    pin,
    club_id,
    mode,
    offset,
    sample,
    *,
    count=AIM_COUNT,
    seed=AIM_SEED,
):
    """Confirm promising directions with actual terrain, wind, bounce and roll."""
    if mode not in {"fairway", "pin"}:
        raise ValueError("Select fairway or pin aim.")
    base = math.degrees(math.atan2(start[1] - pin[1], pin[0] - start[0]))
    fairway = numbered_fairway_union(
        runtime.features, hole, horizontal_crs=runtime.grid.crs
    )
    driver = club_id == "driver"
    draws = {}

    def simulate(shift):
        if shift not in draws:
            draws[shift] = sample(base + shift)
        return draws[shift]

    shift = 0.0
    if mode == "fairway" and fairway is not None and not fairway.is_empty:
        rows = simulate(0.0)
        if rows:
            # Recheck the new footprint once. Terrain and wind don't rotate
            # with the shot, so a projected winner can require a correction.
            candidate = 0.0
            costs = {}
            for iteration in range(3):
                values = rank_lines(
                    runtime, hole, fairway, pin, footprint(rows)[None, ...], driver
                )
                costs[candidate] = (
                    float(values[0])
                    + 4 * (1 - len(rows) / count)
                    + abs(candidate) * 0.001
                )
                if iteration == 2:
                    break
                change = best_shift(runtime, hole, fairway, pin, start, rows, driver)
                candidate = max(-45.0, min(45.0, candidate + change))
                if candidate in costs:
                    break
                rows = simulate(candidate)
                if not rows:
                    break
            shift = min(costs, key=costs.get)
    shift += offset
    rows = simulate(shift)
    target = None
    if rows:
        x, z = np.median(footprint(rows)[:, 1], axis=0)
        target = dict(x=float(x), z=float(z), surface=runtime.resolve(x, z))
    return dict(
        mode=mode,
        offset_deg=shift,
        aim_azimuth_deg=base + shift,
        target=target,
        seed=seed,
        count=count,
    )
