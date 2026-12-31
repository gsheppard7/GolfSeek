"""Local shot server for the viewer. Not a public service.

    python -m golfseek.play_server --course sand-ridge

The Vite dev server proxies ``/api`` to port 8765.
"""

from __future__ import annotations

import json
import logging
import traceback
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
from golfseek.shot_api import (
    ballistic_cloud,
    ballistic_shot,
    confirm_response,
    find_response,
    scorecard_document,
    strategy_response,
    yardage_document,
)
from golfseek.surface_lookup import SurfacePolygonLookup

HOST = "127.0.0.1"
PORT = 8765
LOG = logging.getLogger("golfseek.play")
MODEL_VACUUM = "vacuum"
MODEL_BALLISTIC = "ballistic"


def error_payload(code: str, message: str) -> dict[str, Any]:
    """JSON error body. ``error`` stays for older clients; ``code`` and ``message`` are the contract."""
    return {"error": message, "code": code, "message": message}


def health_payload(runtime: CourseRuntime) -> dict[str, Any]:
    return {
        "ok": True,
        "course_id": runtime.course_id,
        "grid": {
            "width": int(runtime.grid.width),
            "height": int(runtime.grid.height),
            "spacing_m": float(runtime.grid.spacing_x),
        },
        "model": MODEL_BALLISTIC,
        "models": [MODEL_BALLISTIC, MODEL_VACUUM],
        "verified": False,
    }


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
        from golfseek.features_holes import numbered_green_union

        self.greens = {
            h: numbered_green_union(self.features, h, horizontal_crs=self.grid.crs)
            for h in range(1, 19)
        }
        self.bag = load_bag(root / "courses" / course_id / "bag.json")

    def resolve(self, x_east: float, z_south: float) -> str:
        easting = self.grid.origin_center_x + x_east
        northing = self.grid.origin_center_y - z_south
        return self.lookup.surface_class_at(easting, northing)

    def tee_points(self) -> dict[int, dict[str, float]]:
        from golfseek.features_holes import tee_first_shot_start

        crs = self.config.get("horizontal_crs") or "EPSG:26917"
        points: dict[int, dict[str, float]] = {}
        for hole in range(1, 19):
            start = tee_first_shot_start(
                self.features,
                hole,
                horizontal_crs=crs,
                geometry_crs="EPSG:4326",
                lookup=self.lookup,
            )
            if start is not None:
                easting, northing = start
                points[hole] = {"easting": float(easting), "northing": float(northing)}
        return points


def make_handler(runtime: CourseRuntime):
    from golfseek.strategy_zones import make_zone_response

    zone_response = make_zone_response(runtime)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            LOG.info("%s - %s", self.address_string(), fmt % args)

        def _read(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"invalid_json:{exc.msg}") from exc
            if not isinstance(payload, dict):
                raise ValueError("invalid_json:body must be a JSON object")
            return payload

        def _send(self, code: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            try:
                self.end_headers()
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                # A more recent shot selection can cancel this pending response.
                self.close_connection = True

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_DELETE(self) -> None:  # noqa: N802
            from urllib.parse import parse_qs, urlparse

            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query)
            try:
                if path.startswith("/api/profiles/"):
                    from golfseek.profiles import delete_profile

                    profile_id = path.removeprefix("/api/profiles/").strip("/")
                    self._send(200, delete_profile(runtime.root, profile_id))
                    return
                if path.startswith("/api/saved-strategies/"):
                    from golfseek.saved_strategies import delete_hole_strategy

                    hole_str = path.removeprefix("/api/saved-strategies/").strip("/")
                    player_id = (query.get("player_id") or ["default"])[0]
                    self._send(200, delete_hole_strategy(runtime.root, runtime.course_id, int(hole_str), player_id))
                    return
                self._send(404, error_payload("not_found", "not found"))
            except (ValueError, KeyError, TypeError) as exc:
                self._send(400, error_payload("invalid_input", str(exc) or "Invalid delete request."))

        def do_GET(self) -> None:  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path == "/api/health":
                self._send(200, health_payload(runtime))
                return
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
            if path == "/api/player":
                from urllib.parse import parse_qs, urlparse

                from golfseek.profiles import load_profile

                query = parse_qs(urlparse(self.path).query)
                player_id = (query.get("player_id") or ["default"])[0]
                self._send(200, load_profile(runtime.root, player_id))
                return
            if path == "/api/profiles":
                from urllib.parse import parse_qs, urlparse

                from golfseek.profiles import list_profiles

                query = parse_qs(urlparse(self.path).query)
                include_clubs = (query.get("clubs") or ["0"])[0] in ("1", "true")
                self._send(200, list_profiles(runtime.root, include_clubs=include_clubs))
                return
            if path.startswith("/api/profiles/"):
                from golfseek.profiles import load_profile

                profile_id = path.removeprefix("/api/profiles/").strip("/")
                try:
                    self._send(200, load_profile(runtime.root, profile_id))
                except ValueError as exc:
                    self._send(404, error_payload("not_found", str(exc)))
                return
            if path == "/api/saved-strategies":
                from urllib.parse import parse_qs, urlparse

                from golfseek.saved_strategies import load_saved_strategies

                query = parse_qs(urlparse(self.path).query)
                player_id = (query.get("player_id") or ["default"])[0]
                self._send(200, load_saved_strategies(runtime.root, runtime.course_id, player_id))
                return
            if path == "/api/caddie/log":
                from urllib.parse import parse_qs, urlparse

                from golfseek.shot_log import get_shot_log

                query = parse_qs(urlparse(self.path).query)
                player_id = (query.get("player_id") or ["default"])[0]
                self._send(200, get_shot_log(runtime.root, runtime.course_id, player_id))
                return
            if path == "/api/optimal-zones":
                from urllib.parse import parse_qs, urlparse

                from golfseek.optimal_zones import all_holes_optimal_summary, plan_target_zones

                query = parse_qs(urlparse(self.path).query)
                player_id = (query.get("player_id") or ["default"])[0]
                hole_param = (query.get("hole") or [None])[0]
                club_a = (query.get("club_a") or [None])[0]
                club_b = (query.get("club_b") or [None])[0]
                if hole_param is not None:
                    self._send(
                        200,
                        plan_target_zones(
                            runtime,
                            int(hole_param),
                            player_id=player_id,
                            club_a=club_a or None,
                            club_b=club_b or None,
                        ),
                    )
                else:
                    self._send(200, all_holes_optimal_summary(runtime, player_id=player_id))
                return
            if path == "/api/pins":
                from golfseek.pins import pins_document

                crs = runtime.config.get("horizontal_crs") or "EPSG:26917"
                self._send(200, pins_document(runtime.features, root=runtime.root, horizontal_crs=crs, greens=runtime.greens))
                return
            if path == "/api/scorecard":
                self._send(200, scorecard_document(runtime))
                return
            if path == "/api/yardage-report":
                tee_id = "double_diamond"
                if "?" in self.path:
                    query = self.path.split("?", 1)[1]
                    for part in query.split("&"):
                        if part.startswith("tee="):
                            tee_id = part.split("=", 1)[1]
                self._send(200, yardage_document(runtime, tee_id))
                return
            self._send(404, error_payload("not_found", "not found"))

        def do_POST(self) -> None:  # noqa: N802
            try:
                body = self._read()
                if self.path == "/api/pins":
                    from golfseek.pins import reset_pin, save_pin

                    crs = runtime.config.get("horizontal_crs") or "EPSG:26917"
                    hole = int(body["hole"])
                    if body.get("reset"):
                        self._send(200, reset_pin(runtime.features, root=runtime.root, horizontal_crs=crs, hole=hole, greens=runtime.greens))
                    else:
                        self._send(
                            200,
                            save_pin(
                                runtime.features,
                                root=runtime.root,
                                greens=runtime.greens,
                                horizontal_crs=crs,
                                hole=hole,
                                easting=float(body["easting"]),
                                northing=float(body["northing"]),
                            ),
                        )
                    return
                if self.path == "/api/player":
                    from golfseek.shot_api import save_player_ranges

                    self._send(200, save_player_ranges(runtime, body))
                    return
                if self.path == "/api/profiles":
                    from golfseek.profiles import save_profile

                    self._send(200, save_profile(runtime.root, body))
                    return
                if self.path == "/api/saved-strategies":
                    from golfseek.saved_strategies import save_hole_strategy

                    self._send(200, save_hole_strategy(runtime.root, runtime.course_id, body))
                    return
                if self.path == "/api/lie":
                    self._send(200, _lie(runtime, body))
                elif self.path == "/api/drop":
                    self._send(200, _drop(runtime, body))
                elif self.path == "/api/shot":
                    _require_fields(body, "easting", "northing", "aim_azimuth_deg")
                    if body.get("model") == "ballistic":
                        shot = ballistic_shot(runtime, body)
                    else:
                        shot = _shot(runtime, body)
                    if shot["rest"]["surface_class"] == "unknown" and "drop" not in shot:
                        from golfseek.shot_api import playable_drop
                        shot["drop"] = playable_drop(runtime, shot["rest"]["easting"], shot["rest"]["northing"])
                    if body.get("record"):
                        shot["origin"] = body.get("origin") or "aimed"
                        append_round_shot(runtime.root, runtime.course_id, shot)
                    self._send(200, shot)
                elif self.path == "/api/cloud":
                    _require_fields(body, "easting", "northing", "aim_azimuth_deg")
                    if body.get("model") == "practice_putt":
                        from golfseek.putting import putt_cloud
                        self._send(200, putt_cloud(runtime,body))
                    elif body.get("model") == "ballistic":
                        payload = ballistic_cloud(runtime, body)
                        payload.pop("rows", None)
                        self._send(200, payload)
                    else:
                        self._send(200, _cloud(runtime, body))
                elif self.path == "/api/simulate-shot":
                    from golfseek.planner import simulate_shot
                    self._send(200, simulate_shot(runtime, body))
                elif self.path == "/api/simulate-hole":
                    from golfseek.planner import simulate_hole
                    self._send(200, simulate_hole(runtime, body))
                elif self.path == "/api/compare":
                    from golfseek.planner import compare
                    self._send(200, compare(runtime, body))
                elif self.path == "/api/plan-hole":
                    from golfseek.hole_planner import plan_hole
                    self._send(200, plan_hole(runtime, body))
                elif self.path == "/api/round-projection":
                    from golfseek.hole_planner import round_projection
                    self._send(200, round_projection(runtime, body))
                elif self.path == "/api/browse-clubs":
                    from golfseek.shot_browser import browse_clubs
                    self._send(200, browse_clubs(runtime, body))
                elif self.path == "/api/caddie/advise":
                    from golfseek.caddie_live import advise_shot
                    self._send(200, advise_shot(runtime, body))
                elif self.path == "/api/caddie/log-shot":
                    from golfseek.shot_log import append_shot_log
                    if body.get("detect_end_lie") and body.get("end_easting") is not None and body.get("end_northing") is not None:
                        from golfseek.shot_api import _local
                        detected_end = runtime.resolve(*_local(runtime, float(body["end_easting"]), float(body["end_northing"])))
                        body = {**body, "end_lie": detected_end}
                    self._send(200, append_shot_log(runtime.root, runtime.course_id, body))
                elif self.path == "/api/caddie/log/undo":
                    from golfseek.shot_log import undo_last_shot
                    self._send(200, undo_last_shot(runtime.root, runtime.course_id, str(body.get("player_id") or "default")))
                elif self.path == "/api/caddie/log/clear":
                    from golfseek.shot_log import clear_shot_log
                    self._send(200, clear_shot_log(runtime.root, runtime.course_id, str(body.get("player_id") or "default")))
                elif self.path == "/api/caddie/calibrate":
                    from golfseek.shot_log import apply_calibration, get_shot_log
                    player_id = str(body.get("player_id") or "default")
                    if body.get("apply"):
                        self._send(200, apply_calibration(runtime.root, runtime.course_id, player_id))
                    else:
                        self._send(200, get_shot_log(runtime.root, runtime.course_id, player_id))
                elif self.path == "/api/strategy-zones":
                    self._send(200, zone_response(body))
                elif self.path == "/api/strategy":
                    _require_fields(body, "easting", "northing")
                    self._send(200, strategy_response(runtime, body))
                elif self.path == "/api/find":
                    _require_fields(body, "easting", "northing", "aim_azimuth_deg")
                    payload = find_response(runtime, body)
                    payload.pop("rows", None)
                    self._send(200, payload)
                elif self.path == "/api/find/confirm":
                    self._send(200, confirm_response(runtime, body))
                elif self.path == "/api/guide":
                    self._send(200, _guide(runtime, body))
                elif self.path == "/api/green-coverage" or (
                    self.path == "/api/green-read" and ("ball" in body or "cup" in body)
                ):
                    from golfseek.putting import green_request

                    self._send(200, green_request(runtime, body, coverage=self.path == "/api/green-coverage"))
                elif self.path == "/api/green-read":
                    self._send(200, _green(runtime, body))
                elif self.path == "/api/round/clear":
                    self._send(200, clear_round_hole(runtime.root, runtime.course_id, int(body["hole"])))
                elif self.path == "/api/aim":
                    self._send(200, _aim(body))
                else:
                    self._send(404, error_payload("not_found", "not found"))
            except (ValueError, KeyError, TypeError) as exc:
                text = str(exc)
                if text.startswith("invalid_json"):
                    message = "The request was not valid JSON."
                    code = "invalid_json"
                elif isinstance(exc, KeyError):
                    message = f"Missing {text}."
                    code = "invalid_input"
                else:
                    message = text or "The shot request is missing a required value."
                    code = "invalid_input"
                LOG.info("rejected %s %s", self.path, message)
                self._send(400, error_payload(code, message))
            except Exception as exc:  # noqa: BLE001 — local server; return a message and keep the traceback in the log
                LOG.error("shot request failed on %s\n%s", self.path, traceback.format_exc())
                self._send(400, error_payload("shot_failed", str(exc) or "The shot could not be simulated."))

    return Handler


def _require_fields(body: dict[str, Any], *keys: str) -> None:
    missing = [key for key in keys if key not in body]
    if missing:
        raise ValueError("missing " + ", ".join(missing))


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
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    root = find_root()
    runtime = CourseRuntime(root, args.course)
    server = ThreadingHTTPServer((HOST, args.port), make_handler(runtime))
    print(f"play server http://{HOST}:{args.port} course {args.course}")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
