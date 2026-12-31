"""Run locally with PYTHONPATH=src python scripts/benchmark_caddie.py."""

import argparse
import json
import math
import platform
import time
from pathlib import Path

from golfseek import shot_api
from golfseek.benchmark import compare_choices
from golfseek.evaluate_positions import paired_estimate
from golfseek.play_server import CourseRuntime
from golfseek.sample import sample_height


def scenarios(rt, excluded):
    tees = rt.tee_points()
    for hole in range(1, 19):
        tee = tees.get(hole)
        if not tee or not shot_api._pin_xy(rt, hole):
            excluded.append([hole, "missing tee or pin"])
            continue
        start = tee["easting"], tee["northing"]
        targets = shot_api._targets(rt, hole, *start)
        if len(targets) == 1:
            excluded.append([hole, "no fairway waypoints"])
        # Scan the mapped corridor for one additional start per trouble lie.
        dx, dy = targets[0]["easting"] - start[0], targets[0]["northing"] - start[1]
        length = math.hypot(dx, dy)
        extra = {}
        if length:
            for station in range(20, int(length), 10):
                for offset in range(-30, 31, 5):
                    x = start[0] + (station * dx - offset * dy) / length
                    y = start[1] + (station * dy + offset * dx) / length
                    surface = rt.resolve(*shot_api._local(rt, x, y))
                    if (
                        surface in ("rough", "deep_rough", "bunker")
                        and surface not in extra
                    ):
                        if (
                            sample_height(rt.elevation, rt.valid, rt.grid, x, y)
                            is not None
                        ):
                            extra[surface] = dict(easting=x, northing=y)
        for index, point in enumerate([tee, *targets[1:], *extra.values()]):
            xy = point["easting"], point["northing"]
            lie = rt.resolve(*shot_api._local(rt, *xy))
            if lie not in ("tee", "rough", "fairway", "deep_rough", "bunker") or (
                sample_height(rt.elevation, rt.valid, rt.grid, *xy) is None
            ):
                excluded.append(
                    [hole, index, lie, "unsupported lie or missing terrain"]
                )
                continue
            for player in sorted((rt.root / "players").glob("*.json")):
                for speed, bearing in ((0, 0), (4, 90), (4, 270), (6, 0)):
                    yield dict(
                        hole=hole,
                        easting=xy[0],
                        northing=xy[1],
                        player_id=player.stem,
                        wind_speed_m_s=speed,
                        wind_from_deg=bearing,
                    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--budget", type=int, default=24)
    parser.add_argument("--fast", type=int, default=8192)
    parser.add_argument("--split", choices=["dev", "held", "both"], default="both")
    args = parser.parse_args()
    if not (
        2 <= args.repeats <= 100
        and 16 <= args.budget <= 40
        and 64 <= args.fast <= 65536
    ):
        parser.error("Use 2–100 repeats, 16–40 budget and 64–65536 fast draws")
    root = Path(__file__).resolve().parents[1]
    started = time.perf_counter()
    totals = dict(scenarios=0, fast=0, detail=0, unfinished=0)
    print(json.dumps(dict(settings=vars(args), python=platform.python_version())))
    for course in ("sand-ridge", "mayfield"):
        excluded = []
        try:
            rt = CourseRuntime(root, course)
        except FileNotFoundError as exc:
            print(json.dumps(dict(course=course, excluded=str(exc))))
            continue
        for body in scenarios(rt, excluded):
            held = body["hole"] % 3 == 0 or course == "mayfield"
            split = "held" if held else "dev"
            if args.split not in ("both", split):
                continue
            base = 5100000 if held else 1100000
            rows = [
                compare_choices(
                    rt, body, seed=base + i, budget=args.budget, fast_draws=args.fast
                )
                for i in range(args.repeats)
            ]
            totals["scenarios"] += 1
            for row in rows:
                for policy in ("prior", "new"):
                    for field, key in (
                        ("fast", "fast_draws"),
                        ("detail", "attempts"),
                        ("unfinished", "unfinished"),
                    ):
                        totals[field] += row[policy].get(key, 0)
            print(
                json.dumps(
                    dict(
                        course=course,
                        split=split,
                        scenario=body,
                        rows=rows,
                        paired=paired_estimate([r["paired_delta"] for r in rows]),
                    ),
                    allow_nan=False,
                ),
                flush=True,
            )
        print(json.dumps(dict(course=course, excluded=excluded)))
    print(json.dumps(dict(**totals, seconds=time.perf_counter() - started)))
    return 0 if totals["scenarios"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
