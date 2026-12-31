"""Read-only Sand Ridge simulator comparison. Run with python -m golfseek.evaluate_positions."""

import argparse
import hashlib
import json
import math
import statistics as stats
from collections import defaultdict
from time import perf_counter

from shapely import Point

from golfseek.ballistics import YARD_M
from golfseek.config import find_root
from golfseek.hole_strategy import HoleStrategy
from golfseek.planner import _setup, play_trial
from golfseek.play_server import CourseRuntime
from golfseek.position_value import CANOPY_COST_STROKES, score_positions
from golfseek.strategy_zones import _profile

MODES = ("preview", "position_value")


def seeds(base, count):
    # Reserve eight consecutive swing seeds plus padding per full hole.
    if count < 1 or base < 1_000_000 or base + 10 * count > 10**9:
        raise ValueError(
            "Use positive trials and execution seeds within 1000000..999999999"
        )
    return range(base, base + 10 * count, 10)


def paired_estimate(differences):
    """Independent replicate differences for one fixed scenario."""
    values = [x for x in differences if x is not None]
    return dict(
        complete=len(values),
        excluded=len(differences) - len(values),
        mean=stats.mean(values) if values else None,
        se=stats.stdev(values) / math.sqrt(len(values)) if len(values) > 1 else None,
    )


def summary(pairs):
    result = {"attempts": len(pairs)}
    for mode in MODES:
        rows = [pair[mode] for pair in pairs]
        scores = [r["score"] for r in rows if r["score"] is not None]
        result[mode] = dict(
            mean_strokes=stats.mean(scores) if scores else None,
            unfinished=len(rows) - len(scores),
            penalties=sum(r["penalties"] for r in rows),
            seconds_per_hole=stats.mean(r["seconds"] for r in rows),
        )
    diffs = [
        p["position_value"]["score"] - p["preview"]["score"]
        for p in pairs
        if all(p[m]["score"] is not None for m in MODES)
    ]
    result.update(
        complete_pairs=len(diffs),
        position_minus_preview=stats.mean(diffs) if diffs else None,
        paired_se=stats.stdev(diffs) / math.sqrt(len(diffs))
        if len(diffs) > 1
        else None,
    )
    return result


def agreement(rows):
    valid = [r for r in rows if r["played"] is not None]

    def ranks(key):
        groups = defaultdict(list)
        for i, r in enumerate(sorted(valid, key=lambda r: r[key])):
            groups[r[key]].append(i)
        means = {k: stats.mean(v) for k, v in groups.items()}
        return [means[r[key]] for r in valid]

    result = {
        "positions": len(rows),
        "usable": len(valid),
        "unfinished": sum(r["unfinished"] for r in rows),
    }
    for key in ("off", "canopy_025"):
        x, y = ranks(key), ranks("played")
        result[key] = dict(
            spearman=stats.correlation(x, y)
            if min(len(set(x)), len(set(y))) > 1
            else None,
            bias=stats.mean(r[key] - r["played"] for r in valid) if valid else None,
        )
    return result


def calibration(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[row["surface"]].append(row)
        groups[row["distance_band_m"]].append(row)
    return {
        "overall": agreement(rows),
        "groups": {k: agreement(v) for k, v in groups.items()},
        "samples": rows,
    }


def play(model, start, seed):
    return play_trial(
        model.runtime,
        model.player,
        model.hole,
        model.pin,
        start,
        {},
        model.env,
        seed,
        strategy=model,
    )


def sample_positions(model, starts, step, limit, execution):
    """Snap observed simulated approach starts to the zone grid, preserving first occurrence."""
    points = list(
        dict.fromkeys(
            tuple(
                p + step * math.floor((x - p) / step + 0.5)
                for x, p in zip(start, model.pin)
            )
            for start in starts
        )
    )
    rows = []
    for point, value in zip(
        points, score_positions(model, points, canopy_cost_strokes=0)
    ):
        if value["expected_strokes"] is None or model.green.covers(Point(point)):
            continue
        scores = [
            play(model, point, s + 10 * len(rows) * len(execution))["score"]
            for s in execution
        ]
        complete = [v for v in scores if v is not None]
        distance = value["distance_to_pin_m"]
        estimate = value["expected_strokes"]
        rows.append(
            dict(
                hole=model.hole,
                point_m=point,
                surface=value["surface"],
                distance_band_m="<50"
                if distance < 50
                else "50-150"
                if distance < 150
                else ">=150",
                off=estimate,
                canopy_025=estimate
                + 0.25 * value["factors"]["possible_canopy_obstruction"],
                played=stats.mean(complete) if complete else None,
                unfinished=len(scores) - len(complete),
            )
        )
        if len(rows) == limit:
            break
    return rows


def evaluate(runtime, base, trials, samples):
    if samples < 1:
        raise ValueError("samples must be positive")
    tees = runtime.tee_points()
    holes = sorted(
        h
        for h in tees
        if runtime.greens.get(h) is not None and not runtime.greens[h].is_empty
    )
    if not holes:
        raise ValueError("No mapped tee and green pairs")
    seeds(base, trials * len(holes) * (4 + samples))
    cursor = base
    report = dict(
        seed=base,
        trials=trials,
        samples_per_hole=samples,
        planner_canopy_cost=CANOPY_COST_STROKES,
        unmapped=sorted(set(range(1, 19)) - set(holes)),
        profiles={},
    )
    checks = {6: [], 9: []}
    for profile in ("own", 250, 275, 300):
        all_pairs = []
        results = {}
        for hole in holes:
            player, pin, start, _, env = _setup(runtime, {}, hole)
            if profile != "own":
                scaled = _profile(
                    HoleStrategy(runtime, player, hole, pin, env, {}), profile * YARD_M
                )
                if scaled is None:
                    raise ValueError("Driver total required for distance profiles")
                player = dict(player, clubs=scaled.clubs)
            models = {
                m: HoleStrategy(runtime, player, hole, pin, env, {"position_model": m})
                for m in MODES
            }
            pairs = []
            starts = []
            for seed in seeds(cursor, trials):
                pair = {"seed": seed}
                for mode, model in models.items():
                    t = perf_counter()
                    trial = play(model, start, seed)
                    pair[mode] = dict(
                        seconds=perf_counter() - t,
                        score=trial["score"],
                        penalties=trial["penalties"],
                    )
                    if mode == "preview":
                        for shot in trial["shots"][1:]:
                            req = shot["request"]
                            starts.append((req["easting"], req["northing"]))
                pairs.append(pair)
            cursor += 10 * trials
            results[hole] = dict(first_seed=pairs[0]["seed"], **summary(pairs))
            all_pairs.extend(pairs)
            if profile == "own":
                for step, rows in checks.items():
                    rows.extend(
                        sample_positions(
                            models["preview"],
                            starts,
                            step,
                            samples,
                            seeds(cursor, trials),
                        )
                    )
                cursor += 10 * trials * samples
        report["profiles"][str(profile)] = dict(
            overall=summary(all_pairs),
            holes=results,
            worse_holes=[
                h for h, r in results.items() if (r["position_minus_preview"] or 0) > 0
            ],
        )
    report["position_checks_by_step_m"] = {k: calibration(v) for k, v in checks.items()}
    return report


def fingerprint(root):
    digest = hashlib.sha256()
    for folder in (
        "courses",
        "players",
        "data/local",
        "data/processed",
        "rounds",
        "finds",
    ):
        for path in sorted((root / folder).rglob("*")):
            if path.is_file():
                digest.update(str(path.relative_to(root)).encode() + b"\0")
                with path.open("rb") as stream:
                    digest.update(hashlib.file_digest(stream, "sha256").digest())
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=50000000)
    parser.add_argument("--trials", type=int, default=10)
    parser.add_argument("--samples", type=int, default=3)
    args = parser.parse_args()
    root = find_root()
    before = fingerprint(root)
    try:
        if not (root / "data/processed/sand-ridge/manifest.json").is_file():
            parser.error(
                "Missing data/processed/sand-ridge/manifest.json. Prepare Sand Ridge locally first."
            )
        if args.samples < 1:
            parser.error("--samples must be positive")
        report = evaluate(
            CourseRuntime(root, "sand-ridge"), args.seed, args.trials, args.samples
        )
    except (ValueError, FileNotFoundError) as exc:
        parser.error(str(exc))
    finally:
        after = fingerprint(root)
        if before != after:
            raise RuntimeError("Local input files changed during evaluation")
    print(
        json.dumps(
            dict(report, before_sha256=before, after_sha256=after),
            indent=2,
            allow_nan=False,
        )
    )


if __name__ == "__main__":
    main()
