"""Flat-screen position estimates for one configured HoleStrategy, in meters."""

import math

import numpy as np
from shapely import LineString, Point, STRtree, make_valid, union_all

from golfseek.ballistics import YARD_M
from golfseek.hole_strategy import POSITION_OFFSETS, HoleStrategy
from golfseek.strategy import WATER_SURFACES, assumed_putts

# Optional sensitivity assumption in strokes per obstructed sight line.
# Without tree heights there is no evidence for a clearance penalty.
CANOPY_COST_STROKES = 0.0
OPEN = {"green", "fairway", "tee", "rough", "deep_rough"}


def _geometry(lookup, pin, radius):
    """Use projected polygons directly so overlapping turf cannot hide canopy."""
    turf, trouble, trees = [], [], []
    region = Point(pin).buffer(radius).envelope
    for geom, label in zip(lookup._geometries, lookup._classes, strict=True):
        if label == "tree_canopy":
            trees.append(geom)
        elif region.intersects(geom):
            if not geom.is_valid:
                geom = make_valid(geom)
            if label in OPEN:
                turf.append(geom.intersection(region))
            elif label in WATER_SURFACES or label == "bunker":
                trouble.append(geom.intersection(region))
    return union_all(turf).difference(union_all(trouble)), STRtree(trees)


def _room(pin, forward, safe, radius):
    """First sand, water or mapping gap, capped at radius. Rough counts as room."""
    x, y = forward
    directions = {"left": (-y, x), "right": (y, -x), "short": (-x, -y), "long": (x, y)}
    room = {}
    for name, (dx, dy) in directions.items():
        end = (pin[0] + dx * radius, pin[1] + dy * radius)
        outside = LineString([pin, end]).difference(safe)
        room[name] = radius if outside.is_empty else Point(pin).distance(outside)
    return room


def score_positions(
    strategy: HoleStrategy,
    points,
    *,
    room_limit_m=50.0,
    canopy_cost_strokes=CANOPY_COST_STROKES,
):
    """Score projected (easting, northing) pairs in input order.

    Aim uses HoleStrategy's degrees clockwise from east. Shares describe
    projected finishes on the best line. The planner's preview screen scores
    more aims here, so a safe line between its coarse aims lowers the estimate.
    Only the optional canopy assumption is added to that score. Miss room is
    explanatory. Null shares mean no flight was screened.
    At the pin there is no approach direction or next stroke.
    """
    if not math.isfinite(room_limit_m) or room_limit_m <= 0:
        raise ValueError("room_limit_m must be positive and finite")
    if not math.isfinite(canopy_cost_strokes) or canopy_cost_strokes < 0:
        raise ValueError("canopy_cost_strokes must be nonnegative and finite")
    points = [tuple(map(float, p)) for p in points]
    if not points:
        return []
    coords = np.asarray(points)
    if coords.shape != (len(points), 2) or not np.isfinite(coords).all():
        raise ValueError("Expected finite easting/northing pairs")
    lookup, pin = strategy.runtime.lookup, strategy.pin
    safe, trees = _geometry(lookup, pin, room_limit_m)
    labels = lookup.classify_many(*coords.T)
    results, rests, pending = [], [], []
    for point, surface in zip(points, labels):
        distance = math.dist(point, pin)
        playable = surface in OPEN or surface == "bunker"
        factors = {
            "shares": None,
            "room_m": None,
            "room_limit_m": room_limit_m,
            "possible_canopy_obstruction": False,
            "canopy_height_m": None,
            "canopy_cost_strokes": 0.0,
        }
        row = {
            "surface": surface,
            "distance_to_pin_m": distance,
            "playable": playable,
            "expected_strokes": None,
            "club_id": None,
            "aim_azimuth_deg": None,
            "factors": factors,
        }
        results.append(row)
        if not playable:
            continue
        if distance:
            forward = tuple((b - a) / distance for a, b in zip(point, pin))
            factors["room_m"] = _room(pin, forward, safe, room_limit_m)
            sight = LineString([point, pin])
            factors["possible_canopy_obstruction"] = bool(
                trees.query(sight, predicate="intersects").size
            )
        if surface == "green" and strategy.green.covers(Point(point)):
            row["expected_strokes"] = (
                assumed_putts(distance / YARD_M) if distance else 0
            )
            if distance:
                row.update(
                    club_id="putter",
                    aim_azimuth_deg=math.degrees(
                        math.atan2(point[1] - pin[1], pin[0] - point[0])
                    ),
                )
        else:
            rests.append((point, surface))
            pending.append(row)

    choices = strategy.continuation(rests, explain=True, offsets=POSITION_OFFSETS)
    for row, choice in zip(pending, choices, strict=True):
        if choice is None:
            row["reason"] = "no_eligible_club"
            continue
        cost, line, shares = choice
        factors = row["factors"]
        factors["shares"] = shares
        if factors["possible_canopy_obstruction"]:
            factors["canopy_cost_strokes"] = canopy_cost_strokes
        row.update(
            expected_strokes=cost + factors["canopy_cost_strokes"],
            club_id=line.club["id"],
            aim_azimuth_deg=line.azimuth,
        )
    return results
