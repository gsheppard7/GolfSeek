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
