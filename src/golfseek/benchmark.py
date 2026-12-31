"""Read-only local shot workload. Run with python -m golfseek.benchmark."""

import argparse
import cProfile
import hashlib
import io
import json
import math
import platform
import pstats
import statistics
import time
from importlib.metadata import version

from golfseek.config import ConfigError, find_root
from golfseek.pins import pins_document
from golfseek.play_server import CourseRuntime
from golfseek.shot_api import ballistic_cloud, find_response, strategy_response


def summary(values):
    return {
        "cold_s": values[0],
        "warm_s": values[1:],
        "median_warm_s": statistics.median(values[1:]),
    }


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:16]


def benchmark(runtime, hole, repeats):
    timings, signatures = {}, {}
    report = {
        "machine": platform.platform(),
        "cpu": platform.processor(),
        "python": platform.python_version(),
        "packages": {p: version(p) for p in ("numpy", "shapely", "pyproj")},
        "hole": hole,
        "seed": 7,
        "warm_repeats": repeats,
        "workloads": {},
    }
    tee = runtime.tee_points()[hole]

    def run(label, fn):
        start = time.perf_counter()
        result = fn()
        timings.setdefault(label, []).append(round(time.perf_counter() - start, 5))
        payload = {k: v for k, v in result.items() if k != "rows"}
        stable = {k: v for k, v in payload.items() if k != "elapsed_s"}
        signature = digest(stable)
        if signatures.setdefault(label, signature) != signature:
            raise RuntimeError(f"{label} changed between repetitions")
        report["workloads"][label] = {
            "bytes": len(json.dumps(payload).encode()),
            "signature": signature,
            "completed": payload.get(
                "completed_draws", payload.get("trajectory_count_completed")
            ),
            "candidates": payload.get("candidates_scored"),
            "count_per_candidate": payload.get("sample_count"),
        }
        return result

    profile = cProfile.Profile()
    for i in range(repeats + 2):
        if i == repeats + 1:
            profile.enable()
        pins = run(
            "pins",
            lambda: pins_document(
                runtime.features,
                root=runtime.root,
                horizontal_crs=runtime.config["horizontal_crs"],
                greens=runtime.greens,
            ),
        )
        pin = next(p for p in pins["pins"] if p["hole"] == hole)
        aim = math.degrees(
            math.atan2(
                tee["northing"] - pin["northing"], pin["easting"] - tee["easting"]
            )
        )
        body = dict(
            **tee, hole=hole, club_id="driver", aim_azimuth_deg=aim, count=200, seed=7
        )
        run("finder", lambda: find_response(runtime, body))
        best = run(
            "strategy", lambda: strategy_response(runtime, {**body, "count": 16})
        )["recommendation"]
        run("winner", lambda: ballistic_cloud(runtime, {**body, **best, "count": 200}))
        approach = {
            **body,
            "easting": pin["easting"] - 19 * 0.9144,
            "northing": pin["northing"],
            "count": 16,
        }
        run("approach", lambda: strategy_response(runtime, approach))
    profile.disable()
    stream = io.StringIO()
    pstats.Stats(profile, stream=stream).strip_dirs().sort_stats(
        "cumulative"
    ).print_stats(18)
    report["profile"] = stream.getvalue().splitlines()
    for key, times in timings.items():
        report["workloads"][key].update(summary(times[:-1]))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--course", default="sand-ridge")
    parser.add_argument("--hole", type=int, default=1)
    parser.add_argument("--repeats", type=int, default=2)
    args = parser.parse_args()
    try:
        runtime = CourseRuntime(find_root(), args.course)
        print(json.dumps(benchmark(runtime, args.hole, max(1, args.repeats)), indent=2))
    except (ConfigError, FileNotFoundError, KeyError) as exc:
        print(
            f"Skipped. Missing prepared course, playing map or tee for {args.course} hole {args.hole} ({exc})."
        )


def compare_choices(runtime, body, *, seed, budget, fast_draws):
    """Select with each production handler and replay both choices under D98."""
    import numpy as np
    from golfseek import shot_api
    from golfseek.candidate_evaluation import evaluate
    from golfseek.hole_strategy import HoleStrategy, Line

    if not 16 <= budget <= 40 or not 64 <= fast_draws <= 65536:
        raise ValueError("Use 16–40 selection and 64–65536 screen draws")
    start = body["easting"], body["northing"]
    lie = runtime.resolve(*shot_api._local(runtime, *start))
    env = {k: body.get(k, 0) for k in ("wind_speed_m_s", "wind_from_deg")}
    pin = shot_api._pin_xy(runtime, body["hole"])
    model = HoleStrategy(
        runtime,
        shot_api._player(runtime, body),
        body["hole"],
        pin,
        env,
        dict(body, position_model="position_value"),
    )
    execution = seed + 100_000_000
    report = dict(seed=seed, execution=execution, lie=lie, paired_delta=None)
    for name, handler in (
        ("prior", shot_api.prior_strategy_response),
        ("new", shot_api.strategy_response),
    ):
        started = time.perf_counter()
        choices = []
        for count in (budget // 2, budget):
            best = handler(runtime, dict(body, seed=seed, count=count))[
                "recommendation"
            ]
            choices.append(
                None
                if not best
                else {
                    k: best[k]
                    for k in ("club_id", "aim_azimuth_deg", "carry_target_yd")
                    if best.get(k) is not None
                }
            )
        choice = choices[-1]
        item = report[name] = dict(
            choice=choice,
            seconds_select=time.perf_counter() - started,
            stable=choices[0] == choice if all(choices) else None,
            strokes=None,
        )
        if not choice:
            continue
        club = next(c for c in model.clubs if c["id"] == choice["club_id"])
        line = Line(club, choice.get("carry_target_yd"), 0, choice["aim_azimuth_deg"])
        t = time.perf_counter()
        east, north = model.project(
            np.array([start]), [line], [lie], fast_draws, seed=execution
        )
        item.update(fast_draws=fast_draws, seconds_fast=time.perf_counter() - t)
        model.cache.clear()
        t = time.perf_counter()
        result = evaluate(
            model,
            dict(body, **choice, seed=execution, count=64),
            shot_api._sample_cloud,
        )
        rows = next(iter(model.cache.values()))
        item.update(
            seconds_detail=time.perf_counter() - t,
            attempts=64,
            unfinished=64 - len(rows),
        )
        if rows:
            rest = np.array(
                [shot_api._ground(runtime, r["rest_x"], r["rest_z"]) for r in rows]
            )
            fast = np.column_stack((east.ravel(), north.ravel()))
            item.update(
                spread_m=float(np.linalg.norm(rest.std(axis=0))),
                center_error_m=math.dist(rest.mean(axis=0), fast.mean(axis=0)),
            )
            if len(rows) == 64:
                errors = np.linalg.norm(rest - fast[:64], axis=1)
                item.update(
                    mae_m=float(errors.mean()), p90_m=float(np.quantile(errors, 0.9))
                )
        if result:
            card = result["caddie"]
            item.update(
                strokes=card["expected_strokes"],
                downside=card["downside_strokes"],
                penalties=card["counts"]["penalty"],
            )
            if len(rows) == 64:
                half = model.score_finishes(rows[:32], 32)["expected_strokes"]
                if math.isfinite(half):
                    item["convergence"] = abs(half - item["strokes"])
    if all(report[k]["strokes"] is not None for k in ("new", "prior")):
        report["paired_delta"] = report["new"]["strokes"] - report["prior"]["strokes"]
    return report
