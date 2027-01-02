"""Write the course pack the iPhone app reads, and reference shots from the Python engine.

    .venv/bin/python ios/scripts/export_course.py --course sand-ridge

Output goes to ios/CoursePacks/<id>/ and ios/Reference/<id>-shots.json. Both are generated.
Polygons are projected here, so the app needs no map-projection library for lookups.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import shutil
import struct
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

from golfseek import caddie_live, hole_planner, shot_browser  # noqa: E402
from golfseek.ballistics import simulate_ballistic_shot  # noqa: E402
from golfseek.green_analysis import Green  # noqa: E402
from golfseek.features_holes import _geometry_in_crs, numbered_fairway_union, parse_hole_number  # noqa: E402
from golfseek.play_server import CourseRuntime  # noqa: E402
from golfseek.pins import default_pin  # noqa: E402
from golfseek.putting import green_request  # noqa: E402
from golfseek.projectile import normalize_surface_class  # noqa: E402
from golfseek.shot_api import find_response  # noqa: E402
from golfseek.surface_lookup import _class_from_properties  # noqa: E402

REFERENCE_DT_S = 0.01  # Same step the caddie uses for its draws.
REFERENCE_SEED = 20270101


def surface_areas(runtime: CourseRuntime) -> list[dict]:
    """One entry per polygon, in local meters, using the same filters as SurfacePolygonLookup."""
    grid = runtime.grid
    areas = []
    for feature in runtime.features.get("features") or []:
        props = feature.get("properties") or {}
        raw = _class_from_properties(props)
        if raw is None or not feature.get("geometry"):
            continue
        shape = _geometry_in_crs(feature["geometry"], "EPSG:4326", grid.crs)
        hole = parse_hole_number(props.get("hole"))
        for part in getattr(shape, "geoms", [shape]):
            if part.is_empty or part.geom_type != "Polygon":
                continue
            areas.append({
                "surface": normalize_surface_class(raw),
                "hole": hole,
                "rings": local_rings(part, grid),
            })
    return areas


def local_rings(polygon, grid) -> list[list[float]]:
    rings = []
    for ring in (polygon.exterior, *polygon.interiors):
        flat = []
        for easting, northing in list(ring.coords)[:-1]:
            x, z = grid.local_xz(easting, northing)
            flat += [round(x, 4), round(z, 4)]
        rings.append(flat)
    return rings


def polygon_rings(shape, grid) -> list[list[list[float]]]:
    return [local_rings(p, grid) for p in getattr(shape, "geoms", [shape])
            if p.geom_type == "Polygon" and not p.is_empty]


def hole_points(runtime: CourseRuntime) -> list[dict]:
    """Tee starts and default green markers. The pins are not a club pin sheet."""
    grid, tees, out = runtime.grid, runtime.tee_points(), []
    for hole in range(1, 19):
        tee = tees.get(hole)
        pin = default_pin(runtime.features, hole, grid.crs, runtime.greens)
        out.append({
            "hole": hole,
            "tee": list(grid.local_xz(tee["easting"], tee["northing"])) if tee else None,
            "pin": list(grid.local_xz(*pin)) if pin else None,
        })
    return out


def green_grids(runtime: CourseRuntime) -> list[dict]:
    """Checked slope grids. The app interpolates these instead of redoing the noise filter."""
    out = []
    for hole in range(1, 19):
        g = Green(runtime, hole)
        row = {"hole": hole, "reason": g.reason, "x0": 0, "z0": 0, "dx": 1, "dz": 1,
               "rows": 0, "columns": 0, "nodes": [], "mask": []}
        if g.reason is None:
            nodes = g.nodes[:, :, :3].astype(float)
            row.update(x0=g.x0, z0=g.z0, dx=g.dx, dz=g.dz, rows=nodes.shape[0], columns=nodes.shape[1],
                       nodes=[v if np.isfinite(v) else None for v in nodes.ravel().tolist()],
                       mask=g.mask.ravel().tolist())
        out.append(row)
    return out


def putt_cases(runtime: CourseRuntime) -> dict:
    """Reads from seeded spots on every green, including some just off it."""
    rng = random.Random(REFERENCE_SEED + 2)
    grid, cases, seconds = runtime.grid, [], []
    for hole in range(1, 19):
        green = Green(runtime, hole)
        pin = default_pin(runtime.features, hole, grid.crs, runtime.greens)
        if green.poly is None or not pin:
            continue
        west, south, east, north = green.poly.bounds
        for i in range(12):
            ball = rng.uniform(west, east), rng.uniform(south, north)
            cup = pin if i % 2 else (rng.uniform(west, east), rng.uniform(south, north))
            stimp = rng.choice([8.0, 10.0, 12.0, 13.0])
            started = time.perf_counter()
            r = green_request(runtime, {
                "hole": hole, "stimp_ft": stimp,
                "ball": {"easting": ball[0], "northing": ball[1]},
                "cup": {"easting": cup[0], "northing": cup[1]},
            }, green=green)
            seconds.append(time.perf_counter() - started)
            case = {"hole": hole, "ball": list(grid.local_xz(*ball)), "cup": list(grid.local_xz(*cup)),
                    "stimp": stimp, "reason": r["reason"]}
            if r["supported"]:
                case.update(aim_deg=r["aim_deg_from_east"], offset_m=r["aim_offset_m"], speed=r["speed_m_s"],
                            flat_roll_m=r["flat_roll_m"], breaks=r["break_direction"],
                            outcomes=[s["outcome"] for s in r["sensitivity"]],
                            remaining=[s["remaining_m"] for s in r["sensitivity"]])
            cases.append(case)
    return {"pythonMedianSeconds": float(np.median(seconds)), "cases": cases}


def ziggurat_tables() -> dict:
    """NumPy's normal-distribution tables, read from its installed library. The app's generator needs the same ones."""
    data = (Path(np.__file__).parent / "random" / "lib" / "libnpyrandom.a").read_bytes()
    at = data.index(struct.pack("<Q", 0x000EF33D8025EF6A))
    ki, wi, fi = (struct.unpack_from(f"<256{kind}", data, at + shift)
                  for kind, shift in (("Q", 0), ("d", -2048), ("d", 2048)))
    if fi[0] != 1.0 or abs(wi[255] * 2**52 - 3.6541528853610088) > 1e-12:
        raise RuntimeError("NumPy's table layout changed. Check ziggurat_tables().")
    return {"ki": ki, "wi": wi, "fi": fi}


def plan_cases(runtime: CourseRuntime) -> dict:
    """Hole plans, one 18-hole projection and ball searches from unmodified Python."""
    rng, grid = random.Random(REFERENCE_SEED + 3), runtime.grid
    clubs = [c for c in json.loads((ROOT / "players" / "default.json").read_text())["clubs"] if c.get("flight") != "not_modeled"]
    ids = [c["id"] for c in clubs]
    compares = []
    for i, hole in enumerate([1, 2, 3, 5, 7, 8, 10, 12, 14, 16, 17, 18]):
        body = dict(hole=hole, count=12, seed=rng.randint(1, 10**6), preference=rng.choice(["balanced", "conservative", "aggressive"]),
                    wind_speed_m_s=0.0 if i % 2 else round(rng.uniform(1, 8), 2), wind_from_deg=round(rng.uniform(0, 360), 1))
        if i % 3 == 2:
            body["plan_a"] = dict(shot_clubs=[rng.choice(ids[:6]), rng.choice(ids)], aim_mode="pin")
            body["plan_b"] = dict(shot_clubs=[rng.choice(ids[:8])], aim_mode="fairway")
        started = time.perf_counter()
        r = hole_planner.plan_hole(runtime, body)
        seconds = time.perf_counter() - started

        def row(plan, key):
            return dict(clubs=plan["shot_clubs"], aim=plan["aim_mode"], scores=[t["score"] for t in plan["trials"]],
                        first=[[t["shots"][0]["shot"]["rest"][k] for k in ("local_x_m", "local_z_m")] for t in plan["trials"]],
                        tee_offset=plan["trials"][0]["shots"][0]["offset_deg"], cost=plan["decision_cost"],
                        default_clubs=r["default_clubs"][key])

        compares.append(dict(hole=hole, par=r["par"], seed=body["seed"], count=12, wind=body["wind_speed_m_s"],
                             wind_from=body["wind_from_deg"], preference=body["preference"], a=row(r["plans"][0], "plan_a"),
                             b=row(r["plans"][1], "plan_b"), best=r["recommended"]["key"], seconds=seconds))

    started = time.perf_counter()
    r = hole_planner.round_projection(runtime, dict(count=8, seed=7, preference="balanced"))
    projection = dict(count=8, seed=7, seconds=time.perf_counter() - started,
                      pars={str(h["hole"]): h["par"] for h in r["holes"] if h["par"]},
                      holes=[dict(hole=h["hole"], club=h["best_club_id"], offset=h["best_offset_deg"],
                                  mean=h["optimal_expected_strokes"], alternatives=[a["club_id"] for a in h["alternatives"]])
                             for h in r["holes"]])

    finds, tees = [], runtime.tee_points()
    for _ in range(20):
        hole = rng.randint(1, 18)
        start = tees[hole]["easting"], tees[hole]["northing"]
        pin = default_pin(runtime.features, hole, grid.crs, runtime.greens)
        if rng.random() < 0.5:
            f = rng.uniform(0.2, 0.7)
            start = start[0] + f * (pin[0] - start[0]), start[1] + f * (pin[1] - start[1])
        (x, z), (u, v) = grid.local_xz(*start), grid.local_xz(*pin)
        body = dict(club_id=rng.choice(ids), easting=start[0], northing=start[1],
                    aim_azimuth_deg=math.degrees(math.atan2(v - z, u - x)), count=200, seed=rng.randint(1, 10**6),
                    observed_start=rng.choice(["left", "straight", "right", None]), observed_curve=rng.choice(["left", "straight", "right", None]),
                    strike=rng.choice(["good", "average", "mishit", None]), confidence=rng.choice(["low", "medium", "high"]),
                    wind_speed_m_s=rng.choice([0.0, 4.0]), wind_from_deg=round(rng.uniform(0, 360), 1))
        if rng.random() < 0.4:
            body.update(carry_min_yd=rng.randint(90, 150), carry_max_yd=rng.randint(160, 260))
        started = time.perf_counter()
        r = find_response(runtime, body)
        finds.append(dict(club=body["club_id"], **{"from": [x, z]}, toward=[u, v], start=body["observed_start"],
                          curve=body["observed_curve"], strike=body["strike"], confidence=body["confidence"],
                          carry_min=body.get("carry_min_yd"), carry_max=body.get("carry_max_yd"), wind=body["wind_speed_m_s"],
                          wind_from=body["wind_from_deg"], draws=200, seed=body["seed"], seconds=time.perf_counter() - started,
                          areas=[[a["center"]["x"], a["center"]["z"], a["share"], a["near_m"], a["far_m"]] for a in r["areas"]]))
    return dict(compares=compares, projection=projection, finds=finds)


def caddie_cases(runtime: CourseRuntime) -> dict:
    """Full caddie answers from every tee and from seeded spots around each hole.

    Zones are switched off because the app doesn't show them.
    """
    rng = random.Random(REFERENCE_SEED + 1)
    grid = runtime.grid
    shot_browser.optimal_shot_zone = lambda *a, **kw: None

    bodies = []
    for hole in range(1, 19):
        tee = runtime.tee_points().get(hole)
        pin = default_pin(runtime.features, hole, grid.crs, runtime.greens)
        if not tee or not pin:
            continue
        bodies.append(dict(hole=hole, location_mode="tee", preference="balanced"))
        for lie in ("fairway", "rough", "bunker"):
            bodies.append(dict(hole=hole, location_mode="distance", distance_yd=rng.randint(60, 230), lie=lie,
                               preference="balanced"))
        for _ in range(4):
            f = rng.uniform(0.15, 0.97)
            bodies.append(dict(
                hole=hole, location_mode="map",
                easting=tee["easting"] + f * (pin[0] - tee["easting"]) + rng.uniform(-25, 25),
                northing=tee["northing"] + f * (pin[1] - tee["northing"]) + rng.uniform(-25, 25),
                lie=rng.choice(["", "", "fairway", "rough", "deep_rough", "bunker"]),
                preference=rng.choice(["balanced", "conservative", "aggressive"]),
                wind_speed_m_s=rng.choice([0.0, round(rng.uniform(1, 9), 2)]),
                wind_from_deg=round(rng.uniform(0, 360), 1),
                green_stimp_ft=round(rng.uniform(8, 12), 1),
                miss=dict(lateral_bias_yd=rng.choice([0, 0, 6, -8]), distance_bias_yd=rng.choice([0, 0, -5]),
                          execution_rate=0.7),
            ))

    keep = ("club_id", "carry_target_yd", "offset_deg", "expected_strokes", "decision_cost", "median_carry_m",
            "median_total_m", "median_remaining_m", "green_rate", "fairway_rate", "rough_rate", "bunker_rate",
            "water_rate", "physics_scored")
    clubs_seen = {}
    browse = caddie_live.browse_clubs

    def spy(rt, body):
        out = browse(rt, body)
        clubs_seen["start"] = [out["start"]["x"], out["start"]["z"]]
        clubs_seen["clubs"] = [{k: c.get(k) for k in keep} for c in out["clubs"]]
        return out

    caddie_live.browse_clubs = spy
    cases, seconds = [], []
    for body in bodies:
        x, z = (None, None) if body["location_mode"] != "map" else grid.local_xz(body["easting"], body["northing"])
        started = time.perf_counter()
        try:
            a = caddie_live.advise_shot(runtime, body)
        except ValueError as exc:
            cases.append({"request": {**body, "x": x, "z": z}, "error": str(exc)})
            continue
        seconds.append(time.perf_counter() - started)
        b = a["plan_b"]
        cases.append({
            "request": {**body, "x": x, "z": z}, "error": None,
            "clubs": clubs_seen["clubs"], "start": clubs_seen["start"],
            "headline": a["headline"], "aim_text": a["aim_text"], "why": a["why"], "avoid": a["avoid"],
            "best_case": a["best_case"], "next_shot_preview": a["next_shot_preview"],
            "distance_yd": a["distance_yd"], "elevation_note": a["elevation_note"], "lie": a["lie"],
            "ideal_rest": [a["optimal"]["ideal_shot"]["rest"]["local_x_m"],
                           a["optimal"]["ideal_shot"]["rest"]["local_z_m"]],
            "plan_b": None if b is None else {k: b[k] for k in (
                "club_id", "aim_text", "why", "avoid", "best_case", "next_shot_preview")},
        })
    return {"pythonMedianSeconds": float(np.median(seconds)), "cases": cases}


def reference_shots(runtime: CourseRuntime, count: int) -> dict:
    """Varied launches from real tees and mapped points. A null carry means Python refused the shot."""
    rng = random.Random(REFERENCE_SEED)
    grid = runtime.grid
    tees = [grid.local_xz(p["easting"], p["northing"]) for p in runtime.tee_points().values()]
    shots = []
    elapsed = 0.0
    for i in range(count):
        x, z = rng.choice(tees)
        if i % 3:
            x += rng.uniform(-250, 250)
            z += rng.uniform(-250, 250)
        speed = rng.uniform(22, 80)
        launch = {
            "ballSpeed": speed,
            "launchAngleDeg": rng.uniform(9, 16) if speed > 62 else rng.uniform(14, 38),
            "aimDeg": rng.uniform(0, 360),
            "spinRPM": rng.uniform(2200, 4500) if speed > 62 else rng.uniform(4500, 10500),
            "spinAxisTiltDeg": rng.uniform(-10, 10),
        }
        conditions = {
            "windSpeed": rng.choice([0.0, rng.uniform(0, 10)]),
            "windFromDeg": rng.uniform(0, 360),
            "temperatureC": rng.uniform(2, 34),
            "pressurePa": rng.uniform(97000, 102500),
            "stimpFt": rng.uniform(7, 13),
        }
        shot = {"x": x, "z": z, "launch": launch, "conditions": conditions}
        started = time.perf_counter()
        try:
            result = simulate_ballistic_shot(
                ball_speed_m_s=speed,
                launch_angle_deg=launch["launchAngleDeg"],
                aim_azimuth_deg=launch["aimDeg"],
                spin_rpm=launch["spinRPM"],
                spin_axis_tilt_deg=launch["spinAxisTiltDeg"],
                elevation=runtime.elevation, valid=runtime.valid, grid=grid, base_elevation_m=runtime.base,
                launch_x_m=x, launch_z_m=z,
                wind_speed_m_s=conditions["windSpeed"], wind_from_deg=conditions["windFromDeg"],
                temperature_c=conditions["temperatureC"], pressure_pa=conditions["pressurePa"],
                green_stimp_ft=conditions["stimpFt"],
                surface_class_resolver=runtime.resolve,
                dt_s=REFERENCE_DT_S, record_path=False, max_time_s=12.0,
            )
        except (ValueError, RuntimeError):
            shots.append({**shot, "carry": None, "total": None, "restX": None, "restZ": None,
                          "landingSurface": None, "restSurface": None})
            continue
        elapsed += time.perf_counter() - started
        shots.append({
            **shot,
            "carry": result["carry_m"], "total": result["total_m"],
            "restX": result["rest"]["x"], "restZ": result["rest"]["z"],
            "landingSurface": result["first_contact"]["surface"], "restSurface": result["rest"]["surface"],
        })
    landed = sum(s["carry"] is not None for s in shots)
    return {"dt": REFERENCE_DT_S, "pythonSecondsPerShot": elapsed / max(landed, 1), "shots": shots}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--course", default="sand-ridge")
    parser.add_argument("--shots", type=int, default=1500)
    args = parser.parse_args()

    runtime = CourseRuntime(ROOT, args.course)
    grid = runtime.grid
    pack = ROOT / "ios" / "CoursePacks" / args.course
    pack.mkdir(parents=True, exist_ok=True)
    np.asarray(runtime.elevation, dtype="<f4").tofile(pack / "elevation.bin")
    np.asarray(runtime.valid, dtype=np.uint8).tofile(pack / "valid-mask.bin")
    areas = surface_areas(runtime)
    fairways = {}
    for hole in range(1, 19):
        shape = numbered_fairway_union(runtime.features, hole, horizontal_crs=grid.crs)
        if shape is not None and not shape.is_empty:
            fairways[str(hole)] = polygon_rings(shape, grid)
    (pack / "course.json").write_text(json.dumps({
        "courseId": args.course,
        "courseName": runtime.config.get("name") or args.course,
        "verified": bool(runtime.config.get("verified", False)),
        "width": grid.width, "height": grid.height, "spacing": grid.spacing,
        "originEasting": grid.origin_center_x, "originNorthing": grid.origin_center_y,
        "baseElevation": float(runtime.base),
        "areas": areas,
        "holes": hole_points(runtime),
        "dropArea": polygon_rings(runtime.lookup._drop_area, grid),
        "fairways": fairways,
        "dropInterior": polygon_rings(runtime.lookup._drop_interior, grid),
    }))
    (pack / "greens.json").write_text(json.dumps(green_grids(runtime)))
    putts = putt_cases(runtime)
    reference_dir = ROOT / "ios" / "Reference"
    reference_dir.mkdir(parents=True, exist_ok=True)
    (reference_dir / f"{args.course}-putts.json").write_text(json.dumps(putts))
    print(f"{len(putts['cases'])} putt cases, {sum(c['reason'] is None for c in putts['cases'])} solved")
    (reference_dir / f"{args.course}-plans.json").write_text(json.dumps(plan_cases(runtime)))
    shutil.copyfile(ROOT / "viewer" / "public" / "courses" / args.course / "texture.png", pack / "texture.png")
    shutil.copyfile(ROOT / "viewer" / "public" / "scorecards" / f"{args.course}.json", pack / "scorecard.json")
    shutil.copyfile(ROOT / "players" / "default.json", pack.parent / "default-player.json")
    resources = ROOT / "ios" / "GolfSeekCore" / "Sources" / "GolfSeekCore" / "Resources"
    resources.mkdir(parents=True, exist_ok=True)
    (resources / "ziggurat.json").write_text(json.dumps(ziggurat_tables()))

    reference = reference_shots(runtime, args.shots)
    out = ROOT / "ios" / "Reference" / f"{args.course}-shots.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(reference))
    landed = sum(s["carry"] is not None for s in reference["shots"])
    caddie = caddie_cases(runtime)
    (out.parent / f"{args.course}-caddie.json").write_text(json.dumps(caddie))
    print(f"{len(caddie['cases'])} caddie cases, Python median {caddie['pythonMedianSeconds']:.2f} s")
    print(f"{len(areas)} areas -> {pack}")
    print(f"{landed} landed, {args.shots - landed} refused -> {out}")


if __name__ == "__main__":
    main()
