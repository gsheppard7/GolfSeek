"""Common disturbances and decision metrics for terrain-resolved finalists."""

import hashlib
import json
import math

import numpy as np

from golfseek.strategy import WATER_SURFACES

VERSION = "caddie.v1"


def identity(*inputs):
    data = json.dumps([VERSION, *inputs], sort_keys=True, default=str, allow_nan=False)
    return hashlib.sha256(data.encode()).hexdigest()


def revision(runtime):
    # Prepared arrays are immutable for the lifetime of CourseRuntime.
    if not hasattr(runtime, "_caddie_revision"):
        digest = hashlib.sha256()
        for key in ("elevation", "valid"):
            if hasattr(runtime, key):
                digest.update(
                    np.ascontiguousarray(getattr(runtime, key)).view(np.uint8)
                )
        runtime._caddie_revision = identity(
            getattr(runtime, "course_id", None),
            getattr(runtime, "manifest", None),
            getattr(runtime, "features", None),
            runtime.grid,
            digest.hexdigest(),
        )
    return (runtime._caddie_revision, getattr(runtime, "data_revision", None))


def with_history(club):
    """Optional local, club-specific summary of measured full swings only."""
    history = club.get("skill_history")
    if not isinstance(history, dict) or history.get("source") != "measured":
        return club
    count = history.get("count")
    if type(count) is not int or count < 2:
        return club
    updated = club.copy()
    for key, low, high in (
        ("carry_std_m", 0, 100),
        ("lateral_std_m", 0, 100),
        ("carry_lateral_correlation", -1, 1),
        ("mishit_probability", 0, 1),
    ):
        value = history.get(key)
        if type(value) in (float, int) and low <= value <= high:
            if key.endswith("_m"):
                updated[key[:-2] + "_yd"] = value / 0.9144
            else:
                updated[key] = value
    return updated


def disturbances(seed, count, rho):
    """Fixed streams even when clubs have different mishit rates."""
    if np.any(np.abs(rho) > 1) or not np.isfinite(rho).all():
        raise ValueError("Carry/lateral correlation must be between -1 and 1.")
    # A larger budget must extend the same strikes, directions and gusts.
    u = np.random.default_rng(seed).random(count)
    along, side, gust = (
        np.random.default_rng([seed, stream]).normal(size=count)
        for stream in (1, 2, 3)
    )
    return (
        u,
        along,
        rho * along + np.sqrt(1 - rho**2) * side,
        np.clip(1 + 0.12 * gust, 0.5, 1.5),
    )


def risk_cost(mean, downside, preference):
    return (
        mean
        + {"conservative": 0.5, "aggressive": 0, "expected": 0}.get(preference, 0.15)
        * downside
    )


def evaluate(strategy, request, sampler, *, sampled=None):
    """Request-local bounded cache. Value each completed finish exactly once."""
    rt = strategy.runtime
    req = {
        **strategy.env,
        "miss": strategy.miss,
        **request,
        "profile_spread": True,
        "candidate_model": VERSION,
    }
    for field in ("wind_speed_m_s", "wind_from_deg"):
        if req.get(field) is None:
            req[field] = strategy.env.get(field, 0.0)
    req.update(easting=float(req["easting"]), northing=float(req["northing"]))
    n = req["count"]
    if not 1 <= n <= 64:
        raise ValueError("Candidate draw count must be 1–64.")
    key = identity(
        revision(rt),
        strategy.hole,
        strategy.pin,
        strategy.player,
        strategy.clubs,
        strategy.tee,
        strategy.position_model,
        strategy.preference,
        req,
    )
    if key not in strategy.cache:
        if len(strategy.cache) >= 32:
            strategy.cache.pop(next(iter(strategy.cache)))
        if sampled is None:
            sampled = sampler(rt, req, scoring=True, player=strategy.player)[0]["rows"]
        strategy.cache[key] = sampled
    rows = strategy.cache[key]
    summary = strategy.score_finishes(rows, n)
    mean = summary["expected_strokes"]
    if not math.isfinite(mean):
        return None
    origin = rt.grid.local_xz(req["easting"], req["northing"])
    theta = math.radians(req["aim_azimuth_deg"])
    direction = np.array([math.cos(theta), math.sin(theta)])
    rest = np.array([(r["rest_x"], r["rest_z"]) for r in rows])
    landing = np.array(
        [
            (r.get("landing_x", r["rest_x"]), r.get("landing_z", r["rest_z"]))
            for r in rows
        ]
    )
    distance = float(np.median((landing - origin) @ direction))
    aim = origin + direction * distance
    lateral = (rest - origin) @ [-direction[1], direction[0]]
    surfaces = [r["surface"] for r in rows]
    miss = np.array(
        [s in WATER_SURFACES or s in ("unknown", "bunker") for s in surfaces]
    )
    left, right = (int(np.sum(miss & mask)) for mask in (lateral < 0, lateral > 0))
    penalties = summary["water"] + summary["unknown"]
    unfinished = n - len(rows)
    counts = dict(
        penalty=penalties,
        green=summary["green"],
        unfinished=unfinished,
        water=summary["water"],
        unknown=summary["unknown"],
        bunker=surfaces.count("bunker"),
        fairway=surfaces.count("fairway"),
        rough=sum(s in ("rough", "deep_rough") for s in surfaces),
        mishit=sum(bool(r.get("mishit")) for r in rows),
    )
    playable = np.array([s in ("fairway", "green") for s in surfaces])
    counts.update(
        danger_left=left, danger_right=right, fairway_or_green=int(playable.sum())
    )
    # Sample mapped water along the intended ray, not canopy clearance.
    d = np.linspace(0, max(0, distance), 256)
    labels = rt.lookup.classify_many(
        req["easting"] + d * direction[0], req["northing"] - d * direction[1]
    )
    wet = d[np.isin(labels, list(WATER_SURFACES))]
    # A truncated crossing has no known far bank.
    carry = None
    if wet.size and wet[-1] < d[-1]:
        bank = np.searchsorted(d, wet[-1], side="right")
        if labels[bank] != "unknown":
            carry = float(d[bank])
    downside = summary["downside_strokes"]
    club = next((c for c in strategy.clubs if c["id"] == req["club_id"]), {})
    assumptions = dict(
        wind_speed_m_s=req.get("wind_speed_m_s", 0),
        wind_from_deg=req.get("wind_from_deg", 0),
        gust_fraction_sd=0.12,
        carry_lateral_correlation=club.get("carry_lateral_correlation", 0.2),
        calibrated=False,
        tree_heights_known=False,
    )
    card = dict(
        version=VERSION,
        input_id=key,
        units="m",
        estimate=True,
        hole=strategy.hole,
        pin_xz=list(rt.grid.local_xz(*strategy.pin)),
        assumptions=assumptions,
        position_model=strategy.position_model,
        seed=req["seed"],
        draws=n,
        club_id=req["club_id"],
        origin_xz=list(origin),
        aim_xz=aim.tolist(),
        aim_deg=req["aim_azimuth_deg"],
        carry_m=distance,
        landing_window_xz=np.quantile(landing, [0.1, 0.9], axis=0).tolist(),
        rest_xz=np.median(rest, axis=0).tolist(),
        fairway_green_window_xz=(
            np.quantile(landing[playable], [0.1, 0.9], axis=0).tolist()
            if playable.sum() >= 3
            else None
        ),
        water_carry_m=carry,
        water_on_line=bool(wet.size),
        danger_side="left" if left > right else "right" if right > left else None,
        counts=counts,
        probabilities={k: v / n for k, v in counts.items()},
        max_probability_se=0.5 / math.sqrt(n),
        expected_strokes=mean,
        downside_strokes=downside,
        costs={
            p: risk_cost(mean, downside, p)
            for p in ("balanced", "conservative", "aggressive")
        },
    )
    result = dict(
        **summary,
        caddie=card,
        decision_cost=risk_cost(mean, downside, strategy.preference),
    )
    return result
