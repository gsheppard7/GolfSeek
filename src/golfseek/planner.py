"""Paired, seeded hole trials with the existing terrain and player model."""

from __future__ import annotations

import math
import random
import statistics
from collections import Counter

from shapely import Point

from golfseek.ballistics import YARD_M
from golfseek.candidate_evaluation import VERSION, evaluate
from golfseek.hole_strategy import PLAN_SEED, HoleStrategy, position_model
from golfseek.lie import lie_spec
from golfseek.putting import roll
from golfseek.sample import sample_height
from golfseek.shot_api import (
    _local,
    _pin_xy,
    _player,
    _public_shot,
    _sample_cloud,
    flight_club,
    playable_drop,
    scorecard_document,
)
from golfseek.strategy import WATER_SURFACES, WEDGE_IDS, assumed_putts, lob_for_distance
from golfseek.tee_aim import AIM_COUNT, AIM_SEED, choose_tee_line


def _percentile(sorted_values: list[int | float], frac: float) -> int | float | None:
    if not sorted_values:
        return None
    idx = max(0, min(len(sorted_values) - 1, math.ceil(frac * len(sorted_values)) - 1))
    return sorted_values[idx]


def summarize(trials, par):
    scores = sorted(t["score"] for t in trials if t["score"] is not None)
    n = len(scores)
    return {
        "finished": n,
        "unfinished": len(trials) - n,
        "best": scores[0] if n else None,
        "p25": _percentile(scores, 0.25),   # 75th best-case (good round: beats 75% of trials)
        "mean": statistics.mean(scores) if n else None,
        "p75": _percentile(scores, 0.75),   # 25th worst-case (rough round: top 25% highest strokes)
        "p90": _percentile(scores, 0.90),
        "worst": scores[-1] if n else None,
        "penalty_holes": sum(t["penalties"] > 0 for t in trials),
        "over_par": sum(s > par for s in scores) if par else None,
        "scores": dict(Counter(scores)),
        "tee_surfaces": dict(
            Counter(
                t["shots"][0]["shot"]["rest"]["surface_class"]
                for t in trials
                if t["shots"]
            )
        ),
    }


def paired_gain(a, b):
    differences = [
        y["score"] - x["score"]
        for x, y in zip(a, b, strict=True)
        if x["score"] is not None and y["score"] is not None
    ]
    n = len(differences)
    return dict(
        pairs=n,
        gained=statistics.mean(differences) if n else None,
        standard_error=statistics.stdev(differences) / math.sqrt(n) if n > 1 else None,
        a_wins=sum(d > 0 for d in differences),
        b_wins=sum(d < 0 for d in differences),
    )


def approach(clubs, distance, surface):
    # Same continuation policy for both plans. Compensate approximately for lie
    # and group partial swings to 5 yd to share flat-reference speed solves.
    target = distance / YARD_M / lie_spec(surface)["speed_scale"]
    lob = lob_for_distance(clubs, target)
    if lob is not None:
        return lob["id"], min(float(lob["max_carry_yd"]), max(5, round(target / 5) * 5))
    wedges = [c for c in clubs if c["id"] in WEDGE_IDS and c["max_carry_yd"] >= target]
    if wedges:
        club = min(wedges, key=lambda c: abs(c["typical_carry_yd"] - target))
        return club["id"], min(club["max_carry_yd"], max(5, round(target / 5) * 5))
    options = [c for c in clubs if c["id"] != "driver" and c.get("typical_carry_yd")]
    club = min(options, key=lambda c: abs(c["typical_carry_yd"] - target))
    return club["id"], None


def play_trial(
    runtime,
    player,
    hole,
    pin,
    start,
    plan,
    env,
    seed,
    *,
    strategy=None,
    shot_number=None,
):
    execution = random.Random(seed)
    last_start = decision = None
    east, north = start
    penalties = 0
    shots = []
    putts = None
    green = runtime.greens[hole]
    swing = rolls = 0
    practice = plan.get("practice_putts", False)
    while shot_number is None or not shots:
        lie = runtime.resolve(*_local(runtime, east, north))
        distance = math.dist((east, north), pin)
        aim = math.degrees(math.atan2(north - pin[1], pin[0] - east))
        if practice and swing and lie == "green" and green.covers(Point(east, north)):
            if rolls >= 5:
                break
            putt_seed = 10**10 + seed + rolls
            shot = roll(runtime, (east, north), pin, hole, putt_seed)
            if not shot:
                break
            rolls += 1
            request = dict(
                hole=hole,
                easting=east,
                northing=north,
                seed=putt_seed,
                model="practice_putt",
                aim_azimuth_deg=aim,
            )
            shots.append(
                dict(shot=shot, request=request, club="Putter", lie=lie, phase="Putt")
            )
            if shot["rest"]["surface_class"] == "holed":
                putts = rolls
                break
        else:
            if swing >= 8:
                break
            # Compare fixes the opening club and line, including water replays.
            fixed_tee = bool(
                strategy and plan.get("club_id") and (east, north) == start
            )
            if strategy and not fixed_tee:
                # A water replay returns to exactly the same decision.
                if last_start != (east, north):
                    last_start = (east, north)
                    decision = strategy.choose(last_start, lie)
                if not decision:
                    break
                # Keep the round simulator's execution convention. Draw from
                # a fresh cloud, independent of all candidate comparisons.
                count = 9 if execution.random() < strategy.miss["execution_rate"] else 1
                request = dict(decision["request"], seed=seed + swing, count=count)
            else:
                decision = None
                if not swing or fixed_tee:
                    club_id, carry = plan["club_id"], None
                    aim += plan["offset"]
                else:
                    club_id, carry = approach(player["clubs"], distance, lie)
                request = dict(
                    **env,
                    hole=hole,
                    easting=east,
                    northing=north,
                    club_id=club_id,
                    carry_target_yd=carry,
                    aim_azimuth_deg=aim,
                    seed=seed + swing,
                    model="ballistic",
                    candidate_model=VERSION, profile_spread=True,
                    miss=plan.get("miss", player.get("miss") or {}),
                    count=1,
                )
                if not swing or fixed_tee:
                    request["club_ranges"] = plan["ranges"]
            cloud, club, _ = _sample_cloud(runtime, request, player=player)
            raw = cloud.get("highlight_raw")
            if not raw:
                break
            shot = _public_shot(runtime, raw, request, club=club, pin=pin)
            tee_shot = lie == "tee" if shot_number is not None else not swing
            shots.append(
                dict(
                    shot=shot,
                    request=request,
                    club=club["name"],
                    lie=lie,
                    phase=(
                        "Tee" if tee_shot else "Chip" if distance < 35 else "Approach"
                    ),
                )
            )
            if decision:
                shots[-1]["decision"] = decision
            swing += 1
        rest = shot["rest"]
        if rest["surface_class"] in WATER_SURFACES:
            penalties += 1
            continue
        if rest["surface_class"] == "unknown":
            penalties += 1
            shot["drop"] = playable_drop(runtime, rest["easting"], rest["northing"])
            if shot["drop"] is None:
                break
            rest = shot["drop"]
        point = (rest["easting"], rest["northing"])
        east, north = point
        if (
            not practice
            and rest["surface_class"] == "green"
            and green.covers(Point(point))
        ):
            putts = assumed_putts(math.dist(point, pin) / YARD_M)
            break
    prior = shot_number - 1 if shot_number is not None else 0
    return dict(
        shots=shots,
        penalties=penalties,
        putts=putts,
        score=None if putts is None else prior + swing + penalties + putts,
    )


def _conditions(runtime, body, hole):
    pin = _pin_xy(runtime, hole)
    if not pin:
        raise ValueError("This hole needs a mapped green and pin.")
    player = _player(runtime, body)
    card = scorecard_document(runtime)
    par = next((h["par"] for h in card["holes"] if h["hole"] == hole), None)
    env = {key: float(body.get(key, 0)) for key in ("wind_speed_m_s", "wind_from_deg")}
    if (
        not all(map(math.isfinite, env.values()))
        or not 0 <= env["wind_speed_m_s"] <= 40
    ):
        raise ValueError("Check wind direction and speed.")
    return player, pin, par, env


def _setup(runtime, body, hole):
    tee = runtime.tee_points().get(hole)
    if not tee:
        raise ValueError("This hole needs a mapped tee and green.")
    player, pin, par, env = _conditions(runtime, body, hole)
    return player, pin, (tee["easting"], tee["northing"]), par, env


def simulate_shot(runtime, body):
    """Plan from the picked lie. Prior strokes affect score, never shot choice."""
    mode = position_model(body)

    number = body.get("shot_number")
    if type(number) is not int or number < 1:
        raise ValueError("Enter the shot number as a positive whole number.")
    hole = int(body["hole"])
    seed = int(body.get("seed", 7))
    if not 1 <= seed <= 10**9:
        raise ValueError("Choose a positive seed up to one billion.")
    start = float(body["easting"]), float(body["northing"])
    if (
        not all(map(math.isfinite, start))
        or sample_height(runtime.elevation, runtime.valid, runtime.grid, *start) is None
    ):
        raise ValueError("Pick a ball position on valid terrain.")
    lie = runtime.resolve(*_local(runtime, *start))
    if lie in WATER_SURFACES:
        raise ValueError("Pick your replay or drop position outside the water.")
    if lie == "unknown":
        raise ValueError("Unmapped ground. Pick a mapped lie or drop position.")
    player, pin, par, env = _conditions(runtime, body, hole)
    distance = math.dist(start, pin)
    x, z = _local(runtime, *pin)
    result = dict(
        position_model=mode,
        course_id=runtime.course_id,
        hole=hole,
        par=par,
        seed=seed,
        shot_number=number,
        pin=dict(x=x, z=z),
        distance_m=distance,
        lie=lie,
        assumptions=True,
        verified=False,
    )
    if lie == "green":
        if not runtime.greens[hole].covers(Point(start)):
            raise ValueError("That green belongs to another hole. Pick a playable lie.")
        putts = assumed_putts(distance / YARD_M)
        return dict(
            **result,
            trial=dict(shots=[], penalties=0, putts=putts, score=number - 1 + putts),
            projected_score=number - 1 + putts,
        )
    strategy = HoleStrategy(runtime, player, hole, pin, env, body)
    trial = play_trial(
        runtime,
        player,
        hole,
        pin,
        start,
        {},
        env,
        seed,
        strategy=strategy,
        shot_number=number,
    )
    if not trial["shots"]:
        raise ValueError(
            "No shot could be simulated from this lie with the current bag."
        )
    decision = trial["shots"][0]["decision"]
    return dict(
        **result, trial=trial, projected_score=number - 1 + decision["expected_strokes"]
    )


def simulate_hole(runtime, body):
    mode = position_model(body)

    hole = int(body["hole"])
    seed = int(body.get("seed", 7))
    if not 1 <= seed <= 10**9:
        raise ValueError("Choose a positive seed up to one billion.")
    player, pin, start, par, env = _setup(runtime, body, hole)
    strategy = HoleStrategy(runtime, player, hole, pin, env, body)
    trial = play_trial(
        runtime, player, hole, pin, start, {}, env, seed, strategy=strategy
    )
    if not trial["shots"]:
        raise ValueError("No playable opening shot could be simulated with this bag.")
    x, z = _local(runtime, *pin)
    return dict(
        position_model=mode,
        course_id=runtime.course_id,
        hole=hole,
        par=par,
        seed=seed,
        trial=trial,
        pin=dict(x=x, z=z),
        assumptions=True,
        verified=False,
    )


def compare(runtime, body):
    mode = position_model(body)
    hole = int(body["hole"])
    count = int(body.get("count", 24))
    seed = int(body.get("seed", 7))
    if not 2 <= count <= 100 or not 1 <= seed <= 10**9:
        raise ValueError("Choose 2–100 trials and a positive seed up to one billion.")
    plans = body["plans"]
    if not isinstance(plans, list) or len(plans) != 2:
        raise ValueError("Choose two plans.")
    player, pin, start, par, env = _setup(runtime, body, hole)
    strategy = (
        HoleStrategy(runtime, player, hole, pin, env, body)
        if mode == "position_value"
        else None
    )
    model = strategy or HoleStrategy(runtime, player, hole, pin, env, body)
    probe_seed = PLAN_SEED if strategy else AIM_SEED

    def opening_line(plan, club, ranges, offset):
        samples = {}
        requests = {}

        def probe(aim):
            if aim in samples:
                return samples[aim]
            request = dict(
                **env,
                hole=hole,
                easting=start[0],
                northing=start[1],
                club_id=club["id"],
                club_ranges=ranges,
                count=AIM_COUNT,
                seed=probe_seed, candidate_model=VERSION, profile_spread=True, miss=model.miss,
                aim_azimuth_deg=aim,
            )
            requests[aim] = request
            samples[aim] = _sample_cloud(runtime, request, scoring=True, player=player)[
                0
            ]["rows"]

            return samples[aim]

        def tee_line(aim_mode):
            candidate = choose_tee_line(
                runtime,
                hole,
                start,
                pin,
                club["id"],
                aim_mode,
                offset,
                probe,
                seed=probe_seed,
            )
            aim = candidate["aim_azimuth_deg"]
            rows = probe(aim)
            summary = evaluate(model, requests[aim], _sample_cloud, sampled=rows)
            candidate.update(summary or dict(expected_strokes=None, caddie=None))
            return candidate

        line = tee_line(plan.get("aim_mode", "fairway"))
        if strategy and line["mode"] == "fairway" and line["offset_deg"] != offset:
            # Keep the requested manual offset on both candidate bearings.
            direct = tee_line("pin")
            if (direct.get("decision_cost") or math.inf) < (
                line.get("decision_cost") or math.inf
            ):
                line = direct
        return line

    results = []
    for plan in plans:
        club = flight_club(player, plan["club_id"])
        if not club or not club.get("typical_carry_yd"):
            raise ValueError("Choose a flight club.")
        offset = float(plan.get("offset", 0))
        lateral = float(plan.get("lateral", club["lateral_std_yd"]))
        carry = float(plan.get("carry", club["typical_carry_yd"]))
        mishit = float(plan.get("mishit", club["mishit_probability"]))
        if not (
            -90 <= offset <= 90
            and 0 <= lateral <= 100
            and 5 <= carry <= club["max_carry_yd"]
            and 0 <= mishit <= 1
        ):
            raise ValueError("Check aim, carry, lateral spread and mishit rate.")
        ranges = dict(
            club_id=club["id"],
            lateral_std_yd=lateral,
            typical_carry_yd=carry,
            mishit_probability=mishit,
            max_carry_yd=club["max_carry_yd"],
            max_total_yd=club["max_total_yd"],
        )

        line = opening_line(plan, club, ranges, offset)
        chosen = dict(
            club_id=club["id"],
            ranges=ranges, miss=model.miss,
            offset=line["offset_deg"],
            practice_putts=body.get("practice_putts") is True,
        )
        trials = [
            play_trial(
                runtime,
                player,
                hole,
                pin,
                start,
                chosen,
                env,
                seed + i * 10,
                strategy=strategy,
            )
            for i in range(count)
        ]
        stats = summarize(trials, par)
        # Default replay is a real trial closest to the mean, never an averaged path.
        index = min(
            range(count),
            key=lambda i: (
                abs(trials[i]["score"] - stats["mean"])
                if trials[i]["score"] is not None
                else math.inf
            ),
        )
        results.append(
            dict(
                name=club["name"],
                tee_aim=line,
                stats=stats,
                trials=trials,
                selected=index,
            )
        )
    x, z = _local(runtime, *pin)
    return dict(
        position_model=mode,
        course_id=runtime.course_id,
        hole=hole,
        par=par,
        seed=seed,
        count=count,
        pin=dict(x=x, z=z),
        green_m2=runtime.greens[hole].area,
        plans=results,
        assumptions=True,
        verified=False,
        **paired_gain(results[0]["trials"], results[1]["trials"]),
    )
