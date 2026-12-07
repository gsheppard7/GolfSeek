"""Local shot server for the viewer. Not a public service.

    python -m golfseek.play_server --course sand-ridge

The Vite dev server proxies ``/api`` to port 8765.
"""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from golfseek.assumed_shot import load_prepared_package
from golfseek.config import find_root, load_course
from golfseek.lie import lie_at
from golfseek.playing import course_features_path
from golfseek.round_shot import (
    aim_deg_from_east,
    append_round_shot,
    clear_round_hole,
    cloud_for_shot,
    club_launch,
    fire_shot,
    green_drop_m,
    hole_book,
    horizontal_distance_m,
    load_bag,
    load_round,
    next_tee_after_green,
    rank_aims,
)
from golfseek.surface_lookup import SurfacePolygonLookup

HOST = "127.0.0.1"
PORT = 8765


class CourseRuntime:
    def __init__(self, root: Path, course_id: str) -> None:
        self.root = root
        self.course_id = course_id
        self.config = load_course(root, course_id)
        processed = root / "data" / "processed" / course_id
        self.grid, self.elevation, self.valid, self.base, self.manifest = load_prepared_package(processed)
        features_path = course_features_path(root, course_id)
        self.features = json.loads(features_path.read_text())
        self.lookup = SurfacePolygonLookup.from_geojson_path(
            features_path,
            horizontal_crs=self.config.get("horizontal_crs") or "EPSG:26917",
            geometry_crs="EPSG:4326",
        )
        self.bag = load_bag(root / "courses" / course_id / "bag.json")

    def resolve(self, x_east: float, z_south: float) -> str:
        easting = self.grid.origin_center_x + x_east
        northing = self.grid.origin_center_y - z_south
        return self.lookup.surface_class_at(easting, northing)

    def tee_points(self) -> dict[int, dict[str, float]]:
        from shapely.geometry import shape
        from shapely.ops import unary_union

        from golfseek.crsutil import transform_xy

        grouped: dict[int, list] = {}
        crs = self.config.get("horizontal_crs") or "EPSG:26917"
        for feature in self.features.get("features") or []:
            props = feature.get("properties") or {}
            if props.get("class") != "tee" or props.get("hole") is None:
                continue
            geom = shape(feature["geometry"])

            def _project(x, y, z=None):
                return transform_xy("EPSG:4326", crs, float(x), float(y))

            from shapely.ops import transform as shp_transform

            projected = shp_transform(_project, geom)
            grouped.setdefault(int(props["hole"]), []).append(projected)
        points = {}
        for hole, geoms in grouped.items():
            centroid = unary_union(geoms).centroid
            points[hole] = {"easting": float(centroid.x), "northing": float(centroid.y)}
        return points


def make_handler(runtime: CourseRuntime):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _read(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                return {}
            return json.loads(self.rfile.read(length))

        def _send(self, code: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if self.path.startswith("/api/round"):
                self._send(200, load_round(runtime.root, runtime.course_id))
                return
            if self.path.startswith("/api/hole-book"):
                crs = runtime.config.get("horizontal_crs") or "EPSG:26917"
                self._send(
                    200,
                    hole_book(
                        runtime.features,
                        runtime.elevation,
                        runtime.valid,
                        runtime.grid,
                        geometry_crs="EPSG:4326",
                        horizontal_crs=crs,
                    ),
                )
                return
            if self.path.startswith("/api/bag"):
                self._send(200, runtime.bag or {"clubs": [], "assumptions": True, "verified": False, "note": "No bag file. Using the shared assumed launch."})
                return
            self._send(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            try:
                body = self._read()
                if self.path == "/api/lie":
                    self._send(200, _lie(runtime, body))
                elif self.path == "/api/drop":
                    self._send(200, _drop(runtime, body))
                elif self.path == "/api/shot":
                    shot = _shot(runtime, body)
                    if body.get("record"):
                        shot["origin"] = body.get("origin") or "aimed"
                        append_round_shot(runtime.root, runtime.course_id, shot)
                    self._send(200, shot)
                elif self.path == "/api/cloud":
                    self._send(200, _cloud(runtime, body))
                elif self.path == "/api/guide":
                    self._send(200, _guide(runtime, body))
                elif self.path == "/api/green-read":
                    self._send(200, _green(runtime, body))
                elif self.path == "/api/round/clear":
                    self._send(200, clear_round_hole(runtime.root, runtime.course_id, int(body["hole"])))
                elif self.path == "/api/aim":
                    self._send(200, _aim(body))
                else:
                    self._send(404, {"error": "not found"})
            except Exception as exc:  # noqa: BLE001 — surface the message to the local panel
                self._send(400, {"error": str(exc)})

    return Handler


def _aim(body: dict[str, Any]) -> dict[str, Any]:
    return {
        "distance_m": horizontal_distance_m(body["start_easting"], body["start_northing"], body["aim_easting"], body["aim_northing"]),
        "aim_azimuth_deg_from_east": aim_deg_from_east(
            body["start_easting"], body["start_northing"], body["aim_easting"], body["aim_northing"]
        ),
    }


def _lie(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    easting = float(body["easting"])
    northing = float(body["northing"])
    return lie_at(
        runtime.elevation,
        runtime.valid,
        runtime.grid,
        easting,
        northing,
        vertical_datum=str(runtime.manifest.get("vertical_datum") or "unspecified"),
        surface_class=runtime.lookup.surface_class_at(easting, northing),
    )


def _launch(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    launch = club_launch(runtime.bag, body.get("club_id"))
    if body.get("speed_m_s") is not None:
        launch["speed_m_s"] = float(body["speed_m_s"])
    if body.get("launch_angle_deg") is not None:
        launch["launch_angle_deg"] = float(body["launch_angle_deg"])
    surface = runtime.lookup.surface_class_at(float(body["easting"]), float(body["northing"]))
    return apply_lie(launch, surface, runtime.bag)


def apply_lie(launch, surface, bag):
    from golfseek.round_shot import apply_lie_adjustment

    return apply_lie_adjustment(launch, surface, bag)


def _drop(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    easting = float(body["easting"])
    northing = float(body["northing"])
    x0, z0 = runtime.grid.local_xz(easting, northing)
    lie = lie_at(
        runtime.elevation,
        runtime.valid,
        runtime.grid,
        easting,
        northing,
        vertical_datum=str(runtime.manifest.get("vertical_datum") or "unspecified"),
        surface_class=runtime.lookup.surface_class_at(easting, northing),
    )
    shot = {
        "assumptions": True,
        "verified": False,
        "hole": body.get("hole"),
        "origin": "drop",
        "note": "The ball was moved by hand. Not a flight.",
        "launch_assumptions": {
            "speed_m_s": 0.0,
            "launch_angle_deg": 0.0,
            "aim_azimuth_deg_from_east": float(body.get("aim_azimuth_deg") or 0.0),
        },
        "start": {"easting": easting, "northing": northing, "local_x_m": x0, "local_z_m": z0},
        "first_contact": {"local_x_m": x0, "local_z_m": z0, "easting": easting, "northing": northing},
        "rest": {
            "easting": easting,
            "northing": northing,
            "local_x_m": x0,
            "local_z_m": z0,
            "surface_class": lie["surface_class"],
            "elevation_m": lie["elevation_m"],
            "slope": lie["slope"],
        },
        "carry_m": 0.0,
        "water": lie["surface_class"] == "water",
    }
    append_round_shot(runtime.root, runtime.course_id, shot)
    return shot


def _shot(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    launch = _launch(runtime, body)
    shot = fire_shot(
        easting=float(body["easting"]),
        northing=float(body["northing"]),
        aim_azimuth_deg=float(body["aim_azimuth_deg"]),
        speed_m_s=float(launch["speed_m_s"]),
        launch_angle_deg=float(launch["launch_angle_deg"]),
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
        base_elevation_m=runtime.base,
        hole=body.get("hole"),
        surface_class_resolver=runtime.resolve,
        vertical_datum=str(runtime.manifest.get("vertical_datum") or "unspecified"),
        club_id=launch.get("club_id"),
        assumption=True,
        flight_dt_s=0.02,
    )
    shot["origin"] = body.get("origin") or "aimed"
    shot["next_tee"] = next_tee_after_green(shot["rest"]["surface_class"], shot.get("hole"), runtime.tee_points())
    return shot


def _cloud(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    launch = _launch(runtime, body)
    count = min(2000, max(1, int(body.get("count") or 80)))
    cloud = cloud_for_shot(
        easting=float(body["easting"]),
        northing=float(body["northing"]),
        aim_azimuth_deg=float(body["aim_azimuth_deg"]),
        speed_m_s=float(launch["speed_m_s"]),
        launch_angle_deg=float(launch["launch_angle_deg"]),
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
        base_elevation_m=runtime.base,
        noise=launch["noise"],
        count=count,
        surface_class_resolver=runtime.resolve,
    )
    classes = [
        runtime.resolve(x_m, z_m)
        for x_m, z_m in zip(cloud["resting_local_x_m"], cloud["resting_local_z_m"], strict=False)
    ]
    from golfseek.round_shot import surface_mix

    cloud["surface_mix"] = surface_mix(classes)
    cloud["hole"] = body.get("hole")
    return cloud


def _guide(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    launch = _launch(runtime, body)
    center = float(body["aim_azimuth_deg"])
    aims = [center + offset for offset in (-8, -4, 0, 4, 8)]
    return rank_aims(
        easting=float(body["easting"]),
        northing=float(body["northing"]),
        aim_azimuths_deg=aims,
        speed_m_s=float(launch["speed_m_s"]),
        launch_angle_deg=float(launch["launch_angle_deg"]),
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
        base_elevation_m=runtime.base,
        noise=launch["noise"],
        count=min(40, int(body.get("count") or 12)),
        surface_class_resolver=runtime.resolve,
    )


def _green(runtime: CourseRuntime, body: dict[str, Any]) -> dict[str, Any]:
    from shapely.geometry import Point

    easting = float(body["easting"])
    northing = float(body["northing"])
    lie = lie_at(
        runtime.elevation,
        runtime.valid,
        runtime.grid,
        easting,
        northing,
        vertical_datum=str(runtime.manifest.get("vertical_datum") or "unspecified"),
        surface_class=runtime.lookup.surface_class_at(easting, northing),
    )
    if lie["surface_class"] != "green" or not lie["slope"]:
        return {"note": "Point is not on a green polygon.", "drop_m": None}
    # Polygons are WGS84; the walk uses projected coordinates. Approximate the
    # green as a disk is wrong. Project the containing polygon.
    from golfseek.crsutil import transform_xy
    from shapely.geometry import shape
    from shapely.ops import transform as shp_transform

    crs = runtime.config.get("horizontal_crs") or "EPSG:26917"
    hit = None
    for feature in runtime.features.get("features") or []:
        props = feature.get("properties") or {}
        if props.get("class") != "green":
            continue
        geom = shape(feature["geometry"])

        def _project(x, y, z=None, _crs=crs):
            return transform_xy("EPSG:4326", _crs, float(x), float(y))

        projected = shp_transform(_project, geom)
        if projected.covers(Point(easting, northing)):
            hit = projected
            break
    if hit is None:
        return {"note": "Point is not on a green polygon.", "drop_m": None}
    return green_drop_m(
        easting=easting,
        northing=northing,
        downhill_azimuth_deg_from_north=lie["slope"]["downhill_azimuth_deg_from_north"],
        polygon=hit,
        elevation=runtime.elevation,
        valid=runtime.valid,
        grid=runtime.grid,
    )


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Local GolfSeek shot server for the viewer.")
    parser.add_argument("--course", default="sand-ridge")
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args(argv)
    root = find_root()
    runtime = CourseRuntime(root, args.course)
    server = ThreadingHTTPServer((HOST, args.port), make_handler(runtime))
    print(f"play server http://{HOST}:{args.port} course {args.course}")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
