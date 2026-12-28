"""Estimated landing zones in projected meters, independent of render geometry.

Flat finish samples use the planner's spread assumptions. Frequencies are per
club and aim, never pooled across alternatives. Terrain gates coverage only.
Water and unmapped rests have no defensible continuation value.
"""

import json
import math
from collections import Counter, defaultdict
from copy import copy
from functools import lru_cache
from statistics import median

import numpy as np
from shapely import LineString, Point, box, prepare, union_all
from shapely.geometry import mapping

from golfseek.ballistics import YARD_M
from golfseek.features_holes import _numbered_surface_union, numbered_fairway_union
from golfseek.hole_strategy import HoleStrategy
from golfseek.lie import lie_spec
from golfseek.position_value import _geometry, score_positions
from golfseek.shot_api import _pin_xy, scorecard_document
from golfseek.strategy import WATER_SURFACES

DRAWS = 512
AVOID_PER_KIND = 3
PROFILE_ASSUMPTION = (
    "Assumption: scale all club carries, totals and standard deviations "
    "by the driver total ratio. Keep bias and mishit rates unchanged."
)


def _profile(strategy, total_m):
    driver = next((c for c in strategy.clubs if c["id"] == "driver"), None)
    if not driver or not driver.get("typical_total_yd"):
        return None
    ratio = total_m / (driver["typical_total_yd"] * YARD_M)
    other = copy(strategy)
    other.clubs = []
    for club in strategy.clubs:
        scaled = club.copy()
        for key in (
            "typical_carry_yd",
            "typical_total_yd",
            "max_carry_yd",
            "max_total_yd",
            "carry_std_yd",
            "lateral_std_yd",
        ):
            if club.get(key) is not None:
                scaled[key] *= ratio
        other.clubs.append(scaled)
    return other


def _finishes(strategy, start, lie, step, stage):
    """Bin common seeded draws on a pin-anchored lattice. Ignore isolated tails."""
    lines = strategy.lines(start, lie, preview=True)
    distance = math.dist(start, strategy.pin)
    spec = lie_spec(lie)
    rng = np.random.default_rng(271828)
    u, a, b = rng.random(DRAWS), rng.normal(size=(DRAWS,)), rng.normal(size=(DRAWS,))
    hits = defaultdict(Counter)
    for i, line in enumerate(lines):
        club = line.club
        roll = max(0, club["typical_total_yd"] - club["typical_carry_yd"]) * YARD_M
        center = line.length_m + roll + strategy.miss["distance_bias_yd"] * YARD_M
        scale = spec["speed_scale"] ** 2
        if stage in ("approach", "par3_tee") and abs(center * scale - distance) > max(
            25, 2 * club["carry_std_yd"] * YARD_M
        ):
            continue
        miss = u < club["mishit_probability"]
        along = (
            np.maximum(0, center + a * club["carry_std_yd"] * YARD_M)
            * scale
            * np.where(miss, 0.73, 1)
        )
        across = (
            b
            * club["lateral_std_yd"]
            * spec["lateral_scale"]
            * np.where(miss, 1.8, 1.2)
            + strategy.miss["lateral_bias_yd"]
        ) * YARD_M
        angle = math.radians(line.azimuth)
        c, s = math.cos(angle), math.sin(angle)
        x = start[0] + c * along - s * across + strategy.wind[0] * line.length_m / 100
        y = start[1] - s * along - c * across - strategy.wind[2] * line.length_m / 100
        bins = np.floor((np.column_stack((x, y)) - strategy.pin) / step + 0.5).astype(
            int
        )
        for key, count in Counter(map(tuple, bins.tolist())).items():
            hits[key][i] = count
    return lines, {
        k: v
        for k, v in hits.items()
        if max(v.values()) >= min(3, max(1, round(step / 2)))
    }


def _terrain(rt, cell):
    """Require every analysis pixel needed to interpolate the square."""
    x, y, X, Y = cell.bounds
    c, r = rt.grid.column_row(x, Y)
    C, R = rt.grid.column_row(X, y)
    if min(c, r) < 0 or C > rt.grid.width - 1 or R > rt.grid.height - 1:
        return False
    area = np.s_[math.floor(r) : math.ceil(R) + 1, math.floor(c) : math.ceil(C) + 1]
    return rt.valid[area].all() and np.isfinite(rt.elevation[area]).all()


def _components(keys):
    remaining = set(keys)
    for key in sorted(keys):
        if key not in remaining:
            continue
        remaining.remove(key)
        group = [key]
        for x, y in group:
            for near in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if near in remaining:
                    remaining.remove(near)
                    group.append(near)
        yield group


def _side(start, pin, point):
    x, y = np.subtract(pin, start)
    u, v = np.subtract(point, pin)
    forward, left = x * u + y * v, x * v - y * u
    if abs(left) > abs(forward):
        return "left" if left > 0 else "right"
    return "long" if forward > 0 else "short"


def _rank(data, greenside=False):
    start, pin, lines, hits, points, cells, rows, clear, uncertain = data
    keys = [k for k in rows if not greenside or rows[k]["distance_to_pin_m"] <= 40]
    scores = [
        rows[k]["expected_strokes"]
        for k in keys
        if rows[k]["expected_strokes"] is not None
    ]
    typical = median(scores) if scores else None
    low, high = np.quantile(scores, [0.25, 0.75]) if scores else (None, None)
    buckets = defaultdict(list)
    for k in keys:
        row = rows[k]
        value, surface = row["expected_strokes"], row["surface"]
        side = _side(start, pin, points[k]) if greenside else None
        if surface in WATER_SURFACES:
            kind = "water"
        elif not row["playable"]:
            kind = "unmapped"
        elif value is None:
            continue
        elif greenside and surface != "green":
            kind = "bunker" if surface == "bunker" else "miss"
        elif clear[k] and value <= low and (not greenside or surface == "green"):
            kind, side = "best", None
        elif surface == "bunker" or (value >= high and value > typical):
            kind = "bunker" if surface == "bunker" else "costly"
        else:
            continue
        buckets[kind, side].append(k)

    best, avoid = [], []
    for (kind, side), members in buckets.items():
        for group in _components(members):
            counts = Counter()
            for k in group:
                counts.update(hits[k])
            index, count = counts.most_common(1)[0]
            line = lines[index]
            poly = union_all([cells[k] for k in group])
            center = poly.centroid.coords[0]
            key = min(
                (k for k in group if index in hits[k]),
                key=lambda k: math.dist(points[k], center),
            )
            row = rows[key]
            value = row["expected_strokes"]
            reasons = [f"{side.capitalize()} of the pin."] if side else []
            reasons.append(
                {
                    "water": "Water carries a penalty.",
                    "unmapped": "Playing surface is uncertain.",
                    "bunker": "Bunker recovery required.",
                }.get(kind, f"Likely lie: {row['surface'].replace('_', ' ')}.")
            )
            if value is not None:
                reasons.append(
                    f"Estimated {abs(value - typical):.2f} strokes {'above' if value > typical else 'below'} the stage median."
                )
            shares = row["factors"]["shares"]
            if shares:
                for hazard in ("water", "bunker", "unmapped"):
                    if shares[hazard]:
                        reasons.append(
                            f"Next shot preview: {shares[hazard]:.0%} {hazard}."
                        )
                if shares["green"]:
                    reasons.append(
                        f"Next shot preview: {shares['green']:.0%} on the green."
                    )
            if row["factors"]["possible_canopy_obstruction"]:
                reasons.append("Trees may block the next shot. Height unknown.")
            if uncertain:
                reasons.append("Bunker coverage is uncertain.")
            zone = {
                "kind": kind,
                "side": side,
                "polygon": mapping(poly),
                "point_m": points[key],
                "distance_from_start_m": math.dist(start, points[key]),
                "distance_to_pin_m": row["distance_to_pin_m"],
                "expected_strokes": value,
                "delta_strokes": None if value is None else value - typical,
                "finish_probability": count / DRAWS,
                "club_id": line.club["id"],
                "aim_azimuth_deg": line.azimuth,
                "confidence": "uncertain"
                if uncertain or kind == "unmapped" or (shares and shares["unmapped"])
                else "estimated",
                "factors": row["factors"],
                "reasons": reasons,
            }
            (best if kind == "best" else avoid).append(zone)
    best.sort(key=lambda z: (z["expected_strokes"], -z["finish_probability"]))
    avoid.sort(
        key=lambda z: (
            ["water", "bunker", "unmapped", "miss", "costly"].index(z["kind"]),
            -(z["expected_strokes"] or 0),
            -z["finish_probability"],
        )
    )
    # One miss per side of the green. Elsewhere keep separate hazards of a kind,
    # such as water on both sides of a fairway.
    group_by, limit = ("side", 1) if greenside else ("kind", AVOID_PER_KIND)
    selected, seen = [], Counter()
    for zone in avoid:
        seen[zone[group_by]] += 1
        if seen[zone[group_by]] <= limit:
            selected.append(zone)
    return {"typical_strokes": typical, "best": best[:3], "avoid": selected}


def generate_zones(strategy, start, *, step_m=6.0, driver_totals_yd=(250, 275, 300)):
    """Plan from the tee. Later starts follow the golfer's leading target.

    Greenside compares the final shot's same draws within 40 m of the pin.
    A stage with no viable start or finishes returns a reason.
    """
    if not math.isfinite(step_m) or step_m <= 0:
        raise ValueError("step_m must be positive and finite")
    rt, hole, pin = strategy.runtime, strategy.hole, strategy.pin
    par = next(
        (h["par"] for h in scorecard_document(rt)["holes"] if h["hole"] == hole), None
    )
    result = {
        "hole": hole,
        "par": par,
        "step_m": step_m,
        "estimated": True,
        "flat_draws_per_line": DRAWS,
        "profile_assumption": PROFILE_ASSUMPTION,
        "stages": [],
    }
    if par not in (3, 4, 5):
        return dict(result, reason="Missing or unsupported par")
    if start is None or strategy.green is None or strategy.green.is_empty:
        return dict(result, reason="Missing tee or green")
    start = tuple(map(float, start))
    crs = rt.grid.crs
    fairway = numbered_fairway_union(rt.features, hole, horizontal_crs=crs)
    corridor = union_all([LineString([start, pin]), fairway, strategy.green]).buffer(50)
    prepare(corridor)
    uncertain = _numbered_surface_union(
        rt.features, hole, "bunker", horizontal_crs=crs
    ) is None or (rt.course_id == "sand-ridge" and hole in (2, 4, 8, 17))
    result["confidence"] = "uncertain" if uncertain else "estimated"
    safe, _ = _geometry(rt.lookup, pin, math.dist(start, pin) + 100)
    prepare(safe)

    def stage(name, origin, model, profile="own"):
        entry = {
            "stage": name,
            "profile": profile,
            "start_m": origin,
            "best": [],
            "avoid": [],
        }
        result["stages"].append(entry)
        if model is None or origin is None:
            entry["reason"] = (
                "Missing driver total" if model is None else "No preceding target"
            )
            return None
        lie = "tee" if name.endswith("tee") else rt.lookup.surface_class_at(*origin)
        lines, hits = _finishes(model, origin, lie, step_m, name)
        points, cells, clear = {}, {}, {}

        def coord(i, j):
            return (pin[0] + i * step_m, pin[1] + j * step_m)

        for i, j in sorted(hits):
            cell = box(*coord(i - 0.5, j - 0.5), *coord(i + 0.5, j + 0.5))
            if corridor.covers(cell) and _terrain(rt, cell):
                points[i, j] = coord(i, j)
                cells[i, j] = cell
                clear[i, j] = safe.covers(cell)
        rows = dict(zip(points, score_positions(model, points.values()), strict=True))
        data = origin, pin, lines, hits, points, cells, rows, clear, uncertain
        entry.update(_rank(data))
        if not entry["best"]:
            entry["reason"] = "No reachable mapped target with a scored continuation"
        return data

    tee = "par3_tee" if par == 3 else "tee"
    data = stage(tee, start, strategy)
    own = result["stages"][0]
    for yards in driver_totals_yd:
        if not math.isfinite(yards) or yards <= 0:
            raise ValueError("Invalid driver total")
        stage(tee, start, _profile(strategy, yards * YARD_M), f"{yards:g} yd")
    for name in {3: [], 4: ["approach"], 5: ["second_or_layup", "approach"]}[par]:
        target = own["best"][0] if own["best"] else None
        if target and strategy.green.covers(Point(target["point_m"])):
            break
        data = stage(name, target["point_m"] if target else None, strategy)
        own = result["stages"][-1]
    misses = {
        "stage": "greenside",
        "profile": "own",
        "start_m": own["start_m"],
        "best": [],
        "avoid": [],
    }
    if data:
        misses.update(_rank(data, True))
    if not misses["best"] and not misses["avoid"]:
        misses["reason"] = "No reachable greenside samples"
    result["stages"].append(misses)
    return result


def course_zones(runtime, player, hole, *, start=None, pin=None, env=None, **options):
    """Use the configured course tee and pin unless projected overrides are given."""
    if start is None:
        tee = runtime.tee_points().get(hole)
        if not tee:
            return {"hole": hole, "reason": "Missing mapped tee", "stages": []}
        start = (tee["easting"], tee["northing"])
    green = runtime.greens.get(hole)
    if green is None or green.is_empty:
        return {"hole": hole, "reason": "Missing mapped green", "stages": []}
    if pin is None:
        pin = _pin_xy(runtime, hole)
    if pin is None:
        return {"hole": hole, "reason": "Missing pin", "stages": []}
    weather = env or {"wind_speed_m_s": 0, "wind_from_deg": 0}
    model = HoleStrategy(runtime, player, hole, pin, weather, {})
    return generate_zones(model, start, **options)


def _planner_edits(values):
    """Translate metric edits at the boundary with the viewer's yard-based bag."""
    if not isinstance(values, dict):
        raise TypeError("Expected an object for club ranges or miss settings.")
    edits = {}
    for key, value in values.items():
        if isinstance(value, dict):
            value = _planner_edits(value)
        elif key.endswith("_m"):
            if type(value) not in (int, float) or not math.isfinite(value):
                raise ValueError(f"{key} must be a finite number.")
            key = key[:-2] + "_yd"
            if key in values:
                raise ValueError("Supply only one unit for each golfer setting.")
            value = value / YARD_M
        elif key.endswith("_yd") and type(value) is bool:
            raise ValueError(f"{key} must be a number.")
        edits[key] = value
    return edits


def make_zone_response(runtime):
    """One bounded cache per server. Resolve mutable inputs before lookup."""
    from golfseek.planner import _conditions
    from golfseek.sample import sample_height

    @lru_cache(maxsize=16)
    def compute(course, hole, par, pin, start, golfer, speed, direction, totals, step):
        local = runtime.grid.local_xz
        player, edits = json.loads(golfer)
        env = {"wind_speed_m_s": speed, "wind_from_deg": direction}
        model = HoleStrategy(runtime, player, hole, pin, env, edits)
        result = generate_zones(
            model, start, step_m=step, driver_totals_yd=[m / YARD_M for m in totals]
        )
        result.update(
            course_id=course,
            verified=False,
            units="m",
            crs=str(runtime.grid.crs),
            pin_m=pin,
            pin_xz=local(*pin),
            start_m=start,
            start_xz=local(*start),
            driver_totals_m=totals,
            **env,
            assumptions=[
                PROFILE_ASSUMPTION,
                "Opening shots assume a tee lie, including custom starts.",
                (
                    "Flat finish samples use terrain for coverage only. Probabilities "
                    "are conditional on the listed club and aim."
                ),
                "Later stages follow the leading target for the golfer's own bag.",
                (
                    "Mapped tree areas are flagged with height unknown and add no strokes."
                    if "tree_canopy" in runtime.lookup._classes
                    else "No tree areas are mapped on this course, so trees are not considered."
                ),
            ],
        )
        result.setdefault("confidence", "uncertain")
        profiles = iter(totals)
        for stage in result["stages"]:
            if stage["profile"] != "own":
                stage["driver_total_m"] = next(profiles)
                stage["profile"] = f"{stage['driver_total_m']:g} m"
            origin = stage["start_m"]
            stage["start_xz"] = local(*origin) if origin else None
            for zone in stage["best"] + stage["avoid"]:
                zone["point_xz"] = local(*zone["point_m"])
                zone["polygon_xz"] = [
                    [local(*point) for point in ring]
                    for ring in zone["polygon"]["coordinates"]
                ]
        return json.dumps(result, allow_nan=False)

    def response(body):
        hole = body["hole"]
        if type(hole) is not int or not 1 <= hole <= 18:
            raise ValueError("Choose a hole from 1 to 18.")
        green = runtime.greens.get(hole)
        if green is None or green.is_empty:
            raise ValueError("This hole needs a mapped green.")
        if "easting" in body or "northing" in body:
            origin = body
        else:
            origin = runtime.tee_points().get(hole)
            if not origin:
                raise ValueError("This hole needs a mapped tee.")
        start = float(origin["easting"]), float(origin["northing"])
        player, pin, par, env = _conditions(runtime, body, hole)
        for point in (start, pin):
            if not all(map(math.isfinite, point)):
                raise ValueError("Start and pin must be finite.")
            height = sample_height(
                runtime.elevation, runtime.valid, runtime.grid, *point
            )
            if height is None or not math.isfinite(height):
                raise ValueError("Start and pin must be on valid terrain.")

        totals = body.get("driver_totals_m", [yd * YARD_M for yd in (250, 275, 300)])
        if (
            not isinstance(totals, list)
            or len(totals) > 8
            or any(type(m) not in (int, float) or not 0 < m <= 500 for m in totals)
        ):
            raise ValueError(
                "Choose up to eight driver totals above 0 and up to 500 m."
            )
        step = body.get("step_m", 6)
        if type(step) not in (int, float) or not 1 <= step <= 30:
            raise ValueError("Choose a lattice step from 1 to 30 m.")
        edits = {
            key: _planner_edits(body[key])
            for key in ("club_ranges", "miss")
            if key in body
        }
        golfer = json.dumps([player, edits], sort_keys=True, allow_nan=False)
        return json.loads(
            compute(
                runtime.course_id,
                hole,
                par,
                tuple(pin),
                start,
                golfer,
                env["wind_speed_m_s"],
                env["wind_from_deg"],
                tuple(totals),
                step,
            )
        )

    return response
