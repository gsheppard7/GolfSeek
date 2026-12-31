"""Compute realistic optimal (best-possible) shaded target zones per hole and per shot.

Uses the course's actual mapped fairway and green GeoJSON polygons in projected
meters and the active golfer's real club distances. Never invents outlines.

Zones produced:
- Par 3: 10–15 ft radius around the pin clipped to the mapped green.
- Par 4:
  - Drivable: reachable green slice (plus fairway fallback) + 10–15 ft pin zone.
  - Standard: fairway intersected with the golfer's driver range band (e.g.
    280–300 yd), falling back to the longest reachable 15 yd fairway band if
    the fairway ends or doglegs shorter + 10–15 ft pin zone.
- Par 5:
  - Tee zone in the fairway (same driver/best-reach rule).
  - Optimal Layup: 10-yard band in the fairway set up for a clean wedge.
  - Optimal Go-For-It: green slice reachable with the golfer's 2nd-shot club
    (when reachable with this golfer's bag).
  - Approach zone: 10–15 ft radius around the pin clipped to the mapped green.
- Single shot:
  - Green/target reachable: 10–15 ft radius around pin/target.
  - Out of range: 10–20 yd fairway band for the chosen/longest reachable club.
"""

from __future__ import annotations

import math
from typing import Any

from shapely.geometry import MultiPolygon, Point, Polygon
from shapely.ops import unary_union

from golfseek.ballistics import YARD_M
from golfseek.features_holes import numbered_fairway_union
from golfseek.shot_api import _local, _pin_xy, _player, scorecard_document

FOOT_M = 0.3048
PIN_INNER_RADIUS_M = 10.0 * FOOT_M   # 10 ft
PIN_OUTER_RADIUS_M = 15.0 * FOOT_M   # 15 ft
LAYUP_BAND_M = 10.0 * YARD_M         # 10 yd total width (±5 yd)


def _crs(runtime: Any) -> str:
    return runtime.config.get("horizontal_crs") or "EPSG:26917"


def _flight_clubs(player: dict[str, Any]) -> list[dict[str, Any]]:
    clubs = [
        c
        for c in (player.get("clubs") or [])
        if c.get("flight") != "not_modeled" and c.get("typical_carry_yd")
    ]
    clubs.sort(key=lambda c: float(c.get("typical_carry_yd") or 0.0), reverse=True)
    return clubs


def _closest_club(clubs: list[dict[str, Any]], distance_m: float, *, allow_driver: bool = False) -> dict[str, Any] | None:
    pool = clubs if allow_driver else [c for c in clubs if c.get("id") != "driver"]
    if not pool:
        pool = clubs
    if not pool:
        return None
    dist_yd = distance_m / YARD_M
    return min(
        pool,
        key=lambda c: abs(float(c.get("typical_carry_yd") or 0.0) - dist_yd),
    )


def _clip_polygons(geom: Any) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom] if geom.area > 0.5 else []
    if isinstance(geom, MultiPolygon):
        return [p for p in geom.geoms if p.area > 0.5]
    if hasattr(geom, "geoms"):
        out: list[Polygon] = []
        for g in geom.geoms:
            out.extend(_clip_polygons(g))
        return out
    return []


def _to_local_rings(runtime: Any, geom: Any, *, simplify_m: float = 0.6) -> list[dict[str, Any]]:
    polys = _clip_polygons(geom)
    rings: list[dict[str, Any]] = []
    for poly in polys:
        p = poly.simplify(simplify_m, preserve_topology=True) if simplify_m > 0 else poly
        if p.is_empty or p.area < 0.5:
            continue
        exterior = [_xz_dict(runtime, x, y) for x, y in list(p.exterior.coords)[:-1]]
        if len(exterior) < 3:
            continue
        holes = []
        for inner in p.interiors:
            pts = [_xz_dict(runtime, x, y) for x, y in list(inner.coords)[:-1]]
            if len(pts) >= 3:
                holes.append(pts)
        rings.append({"outer": exterior, "holes": holes})
    return rings


def _xz_dict(runtime: Any, easting: float, northing: float) -> dict[str, float]:
    x, z = _local(runtime, float(easting), float(northing))
    return {"x": round(x, 2), "z": round(z, 2)}


def _ring_band(center: tuple[float, float], inner_m: float, outer_m: float, resolution: int = 48) -> Polygon | Any:
    pt = Point(center[0], center[1])
    outer = pt.buffer(max(1.0, outer_m), resolution=resolution)
    if inner_m <= 0.5:
        return outer
    return outer.difference(pt.buffer(inner_m, resolution=resolution))


def _largest_centroid(geom: Any) -> tuple[float, float] | None:
    polys = _clip_polygons(geom)
    if not polys:
        return None
    best = max(polys, key=lambda p: p.area)
    c = best.representative_point()
    return (float(c.x), float(c.y))


def _serialize_zone(
    runtime: Any,
    *,
    zone_id: str,
    kind: str,
    label: str,
    sublabel: str,
    color: str,
    dashed: bool,
    geom: Any,
    club: dict[str, Any] | None,
    origin: tuple[float, float],
    pin: tuple[float, float],
    range_yd: tuple[float, float] | None = None,
    radius_ft: tuple[float, float] | None = None,
    simplify_m: float = 0.6,
) -> dict[str, Any] | None:
    center = _largest_centroid(geom)
    polygons = _to_local_rings(runtime, geom, simplify_m=simplify_m)
    if center is None or not polygons:
        return None
    ox, oz = _local(runtime, origin[0], origin[1])
    cx, cz = _local(runtime, center[0], center[1])
    dist_from_origin_m = math.dist(origin, center)
    dist_to_pin_m = math.dist(center, pin)
    return {
        "id": zone_id,
        "kind": kind,
        "label": label,
        "sublabel": sublabel,
        "color": color,
        "dashed": dashed,
        "club_id": club["id"] if club else None,
        "club_name": club["name"] if club else None,
        "range_yd": [round(range_yd[0], 1), round(range_yd[1], 1)] if range_yd else None,
        "radius_ft": [round(radius_ft[0], 1), round(radius_ft[1], 1)] if radius_ft else None,
        "area_m2": round(float(geom.area), 1),
        "origin_xz": {"x": round(ox, 2), "z": round(oz, 2)},
        "center_xz": {"x": round(cx, 2), "z": round(cz, 2)},
        "center_easting": round(center[0], 2),
        "center_northing": round(center[1], 2),
        "distance_from_origin_yd": round(dist_from_origin_m / YARD_M, 1),
        "distance_to_pin_yd": round(dist_to_pin_m / YARD_M, 1),
        "polygons": polygons,
    }


def _find_fairway_tee_zone(
    fairway: Any,
    tee: tuple[float, float],
    min_m: float,
    max_m: float,
) -> tuple[Any, tuple[float, float]] | None:
    """Intersect fairway with [min_m, max_m]; walk back to the longest reachable band if needed."""
    if fairway is None or fairway.is_empty:
        return None
    direct = fairway.intersection(_ring_band(tee, min_m, max_m))
    if not direct.is_empty and direct.area >= 12.0:
        return direct, (min_m / YARD_M, max_m / YARD_M)

    # Fairway ends or turns before min_m: search back in 10 yd bands for the
    # farthest generous fairway landing strip inside the golfer's reach.
    band_m = 20.0 * YARD_M
    hi = max_m
    while hi >= 80.0 * YARD_M:
        lo = max(40.0 * YARD_M, hi - band_m)
        hit = fairway.intersection(_ring_band(tee, lo, hi))
        if not hit.is_empty and hit.area >= 25.0:
            return hit, (lo / YARD_M, hi / YARD_M)
        hi -= 10.0 * YARD_M

    # Fallback: farthest 20 yd strip inside the hole fairway overall.
    dists = [Point(tee).distance(Point(x, y)) for p in _clip_polygons(fairway) for x, y in p.exterior.coords]
    if not dists:
        return None
    farthest = min(max_m, max(dists))
    lo = max(20.0 * YARD_M, farthest - 20.0 * YARD_M)
    hit = fairway.intersection(_ring_band(tee, lo, farthest + 2.0))
    if not hit.is_empty and hit.area >= 4.0:
        return hit, (lo / YARD_M, farthest / YARD_M)
    return None


def _pin_approach_zone(
    green: Any,
    pin: tuple[float, float],
) -> tuple[Any, Any]:
    """Return (outer_15ft_geom, inner_10ft_geom) clipped to the mapped green polygon."""
    pt = Point(pin[0], pin[1])
    outer = pt.buffer(PIN_OUTER_RADIUS_M, resolution=36)
    inner = pt.buffer(PIN_INNER_RADIUS_M, resolution=36)
    if green is not None and not green.is_empty:
        clipped_outer = outer.intersection(green)
        clipped_inner = inner.intersection(green)
        if not clipped_outer.is_empty and clipped_outer.area >= 4.0:
            outer = clipped_outer
        if not clipped_inner.is_empty and clipped_inner.area >= 2.0:
            inner = clipped_inner
    return outer, inner


def _optimal_par_for_hole(runtime: Any, hole: int) -> int | None:
    card = scorecard_document(runtime)
    return next((int(h["par"]) for h in card.get("holes") or [] if int(h["hole"]) == hole and h.get("par")), None)


def _driver_range_m(clubs: list[dict[str, Any]]) -> tuple[dict[str, Any], float, float]:
    driver = next((c for c in clubs if c.get("id") == "driver"), clubs[0])
    typical = float(driver["typical_carry_yd"])
    maximum = float(driver.get("max_carry_yd") or typical)
    if maximum <= typical + 1.0:
        # Guarantee a visible 10–15 yd band even when typical == max.
        lo = max(40.0, typical - 10.0)
        hi = maximum
    else:
        lo, hi = typical, maximum
    return driver, lo * YARD_M, hi * YARD_M


def _second_shot_club(clubs: list[dict[str, Any]]) -> dict[str, Any]:
    non_driver = [c for c in clubs if c.get("id") != "driver"]
    return non_driver[0] if non_driver else clubs[0]


def _layup_wedge_distance_m(clubs: list[dict[str, Any]]) -> tuple[dict[str, Any], float]:
    # Prefer the golfer's highest-lofted full wedge (~105 yd default) as the ideal layup target.
    wedges = [c for c in clubs if c.get("id") in ("lob_wedge", "sand_wedge", "gap_wedge", "pitching_wedge")]
    if wedges:
        best = min(wedges, key=lambda c: float(c.get("typical_carry_yd") or 100.0))
        return best, float(best["typical_carry_yd"]) * YARD_M
    shortest = clubs[-1]
    return shortest, float(shortest["typical_carry_yd"]) * YARD_M


def optimal_hole_zones(
    runtime: Any,
    hole: int,
    *,
    player_id: str = "default",
    player: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute realistic optimal shaded target zones and best-possible score for one hole."""
    if not 1 <= int(hole) <= 18:
        raise ValueError("Hole must be between 1 and 18.")
    hole = int(hole)
    p = player or _player(runtime, {"player_id": player_id})
    clubs = _flight_clubs(p)
    if not clubs:
        raise ValueError("No flight clubs available on this golfer profile.")

    par = _optimal_par_for_hole(runtime, hole)
    tee_dict = runtime.tee_points().get(hole)
    pin = _pin_xy(runtime, hole)
    if not tee_dict or not pin:
        return {
            "course_id": runtime.course_id,
            "player_id": p["id"],
            "hole": hole,
            "par": par,
            "mapped": False,
            "optimal_score": None,
            "optimal_score_label": None,
            "zones": [],
            "routes": [],
            "verified": False,
        }

    tee = (float(tee_dict["easting"]), float(tee_dict["northing"]))
    pin_pt = (float(pin[0]), float(pin[1]))
    crs = _crs(runtime)
    fairway = numbered_fairway_union(runtime.features, hole, horizontal_crs=crs, geometry_crs="EPSG:4326")
    green = runtime.greens.get(hole)
    hole_dist_m = math.dist(tee, pin_pt)

    driver, drv_min_m, drv_max_m = _driver_range_m(clubs)
    drv_max_total_m = float(driver.get("max_total_yd") or (drv_max_m / YARD_M)) * YARD_M
    pin_outer, pin_inner = _pin_approach_zone(green, pin_pt)
    zones: list[dict[str, Any]] = []
    routes: list[dict[str, Any]] = []

    def add_route(route_id: str, label: str, color: str, dashed: bool, points: list[tuple[float, float]]) -> None:
        routes.append(
            {
                "id": route_id,
                "label": label,
                "color": color,
                "dashed": dashed,
                "points_xz": [_xz_dict(runtime, x, y) for x, y in points],
            }
        )

    # Determine effective hole type (use scorecard par, fallback to distance).
    effective_par = par or (3 if hole_dist_m < 235 else (5 if hole_dist_m > 435 else 4))
    optimal_score: int
    score_note: str
    drivable = False
    go_for_it_reachable = False

    if effective_par == 3:
        approach_club = _closest_club(clubs, hole_dist_m, allow_driver=False)
        z_pin = _serialize_zone(
            runtime,
            zone_id="approach_pin",
            kind="approach",
            label="Optimal Green Target",
            sublabel=f"10–15 ft from pin · {approach_club['name'] if approach_club else ''}",
            color="#d6ff6b",
            dashed=False,
            geom=pin_outer,
            club=approach_club,
            origin=tee,
            pin=pin_pt,
            radius_ft=(10.0, 15.0),
            simplify_m=0.25,
        )
        if z_pin:
            zones.append(z_pin)
            add_route("primary", "Optimal", "#d6ff6b", False, [tee, pin_pt])
        # Also draw the inner 10 ft reference ring as a lighter nested highlight.
        z_inner = _serialize_zone(
            runtime,
            zone_id="approach_pin_10ft",
            kind="pin_inner",
            label="10 ft Birdie Ring",
            sublabel="Inside 10 ft",
            color="#ffffff",
            dashed=True,
            geom=pin_inner,
            club=approach_club,
            origin=tee,
            pin=pin_pt,
            radius_ft=(0.0, 10.0),
            simplify_m=0.2,
        )
        if z_inner:
            zones.append(z_inner)
        if hole_dist_m <= drv_max_total_m + 5.0:
            optimal_score = 2
            score_note = "Green in 1 (inside 15 ft) + 1 putt = Birdie"
        else:
            optimal_score = 3
            score_note = "Outside single-shot range — pitch + 1 putt = Par"

    elif effective_par == 4:
        # Check whether the mapped green itself intersects the golfer's driver range.
        green_in_driver = (
            green.intersection(_ring_band(tee, max(0.0, drv_min_m - 15.0 * YARD_M), drv_max_total_m))
            if (green is not None and not green.is_empty)
            else None
        )
        if green_in_driver is not None and not green_in_driver.is_empty and green_in_driver.area >= 12.0:
            drivable = True
            z_drv = _serialize_zone(
                runtime,
                zone_id="tee_green",
                kind="go_for_it",
                label="Drivable Green Target",
                sublabel=f"Driver · {round(drv_min_m / YARD_M)}–{round(drv_max_m / YARD_M)} yd",
                color="#ffd966",
                dashed=False,
                geom=green_in_driver,
                club=driver,
                origin=tee,
                pin=pin_pt,
                range_yd=(drv_min_m / YARD_M, drv_max_m / YARD_M),
            )
            if z_drv:
                zones.append(z_drv)
                add_route("go_for_it", "Drive green", "#ffd966", False, [tee, (z_drv["center_easting"], z_drv["center_northing"]), pin_pt])

        # Also always highlight the optimal fairway landing zone on Par 4s!
        fw_hit = _find_fairway_tee_zone(fairway, tee, drv_min_m, drv_max_m)
        tee_center: tuple[float, float] = tee
        if fw_hit is not None:
            fw_geom, (lo_yd, hi_yd) = fw_hit
            mid_m = 0.5 * (lo_yd + hi_yd) * YARD_M
            tee_club = _closest_club(clubs, mid_m, allow_driver=True)
            z_tee = _serialize_zone(
                runtime,
                zone_id="tee_fairway",
                kind="tee",
                label="Optimal Tee Zone",
                sublabel=f"Fairway {round(lo_yd)}–{round(hi_yd)} yd · {tee_club['name'] if tee_club else driver['name']}",
                color="#5ff28e",
                dashed=False,
                geom=fw_geom,
                club=tee_club,
                origin=tee,
                pin=pin_pt,
                range_yd=(lo_yd, hi_yd),
            )
            if z_tee:
                zones.append(z_tee)
                tee_center = (z_tee["center_easting"], z_tee["center_northing"])

        approach_dist_m = math.dist(tee_center, pin_pt)
        approach_club = _closest_club(clubs, approach_dist_m, allow_driver=False)
        z_pin = _serialize_zone(
            runtime,
            zone_id="approach_pin",
            kind="approach",
            label="Optimal Approach Zone",
            sublabel=f"10–15 ft from pin · {approach_club['name'] if approach_club else ''}",
            color="#d6ff6b",
            dashed=False,
            geom=pin_outer,
            club=approach_club,
            origin=tee_center,
            pin=pin_pt,
            radius_ft=(10.0, 15.0),
            simplify_m=0.25,
        )
        if z_pin:
            zones.append(z_pin)
            if tee_center != tee:
                add_route("primary", "Optimal fairway", "#5ff28e", False, [tee, tee_center, pin_pt])
        z_inner = _serialize_zone(
            runtime,
            zone_id="approach_pin_10ft",
            kind="pin_inner",
            label="10 ft Birdie Ring",
            sublabel="Inside 10 ft",
            color="#ffffff",
            dashed=True,
            geom=pin_inner,
            club=approach_club,
            origin=tee_center,
            pin=pin_pt,
            radius_ft=(0.0, 10.0),
            simplify_m=0.2,
        )
        if z_inner:
            zones.append(z_inner)

        if drivable:
            optimal_score = 2
            score_note = "Drivable par 4: green in 1 + 1 putt = Eagle"
        else:
            optimal_score = 3
            score_note = "Fairway tee (1) + 10–15 ft approach (2) + 1 putt = Birdie"

    else:
        # Par 5: Tee Zone + Optimal Go-For-It (green in 2) + Optimal Layup (10 yd fairway band) + Approach Pin Zone
        fw_hit = _find_fairway_tee_zone(fairway, tee, drv_min_m, drv_max_m)
        tee_center = tee
        if fw_hit is not None:
            fw_geom, (lo_yd, hi_yd) = fw_hit
            mid_m = 0.5 * (lo_yd + hi_yd) * YARD_M
            tee_club = _closest_club(clubs, mid_m, allow_driver=True)
            z_tee = _serialize_zone(
                runtime,
                zone_id="tee_fairway",
                kind="tee",
                label="Optimal Tee Zone",
                sublabel=f"Fairway {round(lo_yd)}–{round(hi_yd)} yd · {tee_club['name'] if tee_club else driver['name']}",
                color="#5ff28e",
                dashed=False,
                geom=fw_geom,
                club=tee_club,
                origin=tee,
                pin=pin_pt,
                range_yd=(lo_yd, hi_yd),
            )
            if z_tee:
                zones.append(z_tee)
                tee_center = (z_tee["center_easting"], z_tee["center_northing"])

        rem_after_tee_m = math.dist(tee_center, pin_pt)

        # Go-for-it option: any club up to the golfer's longest non-driver club
        # can reach the green in 2! (e.g., 7-iron if 175 yd left, 3-wood if 255 yd left.)
        club2 = _second_shot_club(clubs)
        c2_max_m = float(club2.get("max_total_yd") or club2.get("max_carry_yd") or club2["typical_carry_yd"]) * YARD_M
        if green is not None and not green.is_empty:
            green_reach = green.intersection(Point(tee_center).buffer(c2_max_m + 10.0 * YARD_M, resolution=48))
            if not green_reach.is_empty and green_reach.area >= 10.0:
                go_for_it_reachable = True
                go_club = _closest_club(clubs, rem_after_tee_m, allow_driver=False) or club2
                z_go = _serialize_zone(
                    runtime,
                    zone_id="go_for_it",
                    kind="go_for_it",
                    label="Optimal Go-For-It (Shot 2)",
                    sublabel=f"Green reachable · {go_club['name']} ({round(rem_after_tee_m / YARD_M)} yd)",
                    color="#ffd966",
                    dashed=False,
                    geom=green_reach,
                    club=go_club,
                    origin=tee_center,
                    pin=pin_pt,
                    range_yd=(max(0.0, rem_after_tee_m / YARD_M - 10.0), rem_after_tee_m / YARD_M + 10.0),
                )
                if z_go:
                    zones.append(z_go)
                    add_route(
                        "go_for_it",
                        "Go for green in 2",
                        "#ffd966",
                        False,
                        [tee, tee_center, (z_go["center_easting"], z_go["center_northing"]), pin_pt],
                    )

        # Optimal Layup: 10-yard fairway band at ideal wedge distance from the pin.
        wedge, ideal_wedge_m = _layup_wedge_distance_m(clubs)
        layup_lo = max(40.0 * YARD_M, ideal_wedge_m - LAYUP_BAND_M / 2.0)
        layup_hi = ideal_wedge_m + LAYUP_BAND_M / 2.0
        layup_center = None
        if fairway is not None and not fairway.is_empty:
            layup_geom = fairway.intersection(_ring_band(pin_pt, layup_lo, layup_hi))
            # Ensure the layup band moves meaningfully closer to the pin than the tee spot.
            if layup_geom.is_empty or layup_geom.area < 12.0:
                # Try stepping outward to find a 10 yd fairway band between 80–160 yd out.
                for target_yd in (110, 120, 130, 140, 150, 95, 85, 165):
                    test_geom = fairway.intersection(_ring_band(pin_pt, (target_yd - 5) * YARD_M, (target_yd + 5) * YARD_M))
                    if not test_geom.is_empty and test_geom.area >= 12.0:
                        layup_geom = test_geom
                        layup_lo = (target_yd - 5) * YARD_M
                        layup_hi = (target_yd + 5) * YARD_M
                        break
            if not layup_geom.is_empty and layup_geom.area >= 8.0:
                layup_pt = _largest_centroid(layup_geom)
                if layup_pt is not None:
                    layup_shot_dist_m = math.dist(tee_center, layup_pt)
                    layup_club = _closest_club(clubs, layup_shot_dist_m, allow_driver=False)
                    z_layup = _serialize_zone(
                        runtime,
                        zone_id="layup_fairway",
                        kind="layup",
                        label="Optimal Layup (Shot 2)",
                        sublabel=f"Fairway {round(layup_lo / YARD_M)}–{round(layup_hi / YARD_M)} yd out · {layup_club['name'] if layup_club else ''}",
                        color="#5bd6ff",
                        dashed=True,
                        geom=layup_geom,
                        club=layup_club,
                        origin=tee_center,
                        pin=pin_pt,
                        range_yd=(layup_lo / YARD_M, layup_hi / YARD_M),
                    )
                    if z_layup:
                        zones.append(z_layup)
                        layup_center = (z_layup["center_easting"], z_layup["center_northing"])
                        add_route("layup", "Optimal layup", "#5bd6ff", True, [tee, tee_center, layup_center, pin_pt])

        # Approach 10–15 ft pin zone for Shot 3 (after layup).
        app_origin = layup_center or tee_center
        app_club = _closest_club(clubs, math.dist(app_origin, pin_pt), allow_driver=False) or wedge
        z_pin = _serialize_zone(
            runtime,
            zone_id="approach_pin",
            kind="approach",
            label="Optimal Approach Zone",
            sublabel=f"10–15 ft from pin · {app_club['name']}",
            color="#d6ff6b",
            dashed=False,
            geom=pin_outer,
            club=app_club,
            origin=app_origin,
            pin=pin_pt,
            radius_ft=(10.0, 15.0),
            simplify_m=0.25,
        )
        if z_pin:
            zones.append(z_pin)
        z_inner = _serialize_zone(
            runtime,
            zone_id="approach_pin_10ft",
            kind="pin_inner",
            label="10 ft Birdie Ring",
            sublabel="Inside 10 ft",
            color="#ffffff",
            dashed=True,
            geom=pin_inner,
            club=app_club,
            origin=app_origin,
            pin=pin_pt,
            radius_ft=(0.0, 10.0),
            simplify_m=0.2,
        )
        if z_inner:
            zones.append(z_inner)

        if go_for_it_reachable:
            optimal_score = 3
            score_note = "Go-for-it in 2 + 1 putt = Eagle possible (Layup = Birdie 4)"
        else:
            optimal_score = 4
            score_note = "Fairway (1) + 10 yd layup (2) + 10–15 ft approach (3) + 1 putt = Birdie"

    return {
        "course_id": runtime.course_id,
        "player_id": p["id"],
        "player_name": p.get("name") or p["id"],
        "hole": hole,
        "par": effective_par,
        "mapped": True,
        "distance_yd": round(hole_dist_m / YARD_M, 1),
        "drivable": drivable,
        "go_for_it_reachable": go_for_it_reachable,
        "optimal_score": optimal_score,
        "optimal_score_label": _score_name(optimal_score, effective_par),
        "score_note": score_note,
        "zones": zones,
        "routes": routes,
        "assumptions": True,
        "verified": False,
    }


def optimal_shot_zone(
    runtime: Any,
    hole: int,
    start: tuple[float, float],
    target: tuple[float, float],
    *,
    target_is_pin: bool = True,
    player_id: str = "default",
    player: dict[str, Any] | None = None,
    club_id: str | None = None,
) -> dict[str, Any]:
    """Compute the shaded optimal landing zone for a single shot anywhere on the course."""
    p = player or _player(runtime, {"player_id": player_id})
    clubs = _flight_clubs(p)
    if not clubs:
        return {"zones": [], "routes": []}
    dist_m = math.dist(start, target)
    longest = clubs[0]
    chosen_club = (
        next((c for c in clubs if c["id"] == club_id), None)
        if club_id
        else _closest_club(clubs, dist_m, allow_driver=False)
    ) or longest
    max_reach_m = float(longest.get("max_total_yd") or longest.get("max_carry_yd") or longest["typical_carry_yd"]) * YARD_M
    green = runtime.greens.get(hole) if target_is_pin else None
    crs = _crs(runtime)
    fairway = numbered_fairway_union(runtime.features, hole, horizontal_crs=crs, geometry_crs="EPSG:4326")

    zones: list[dict[str, Any]] = []
    if dist_m <= max_reach_m + 5.0:
        # Target is reachable: shade 10–15 ft radius around target (clipped to green if pin).
        outer, inner = _pin_approach_zone(green, target)
        z_out = _serialize_zone(
            runtime,
            zone_id="shot_target_pin",
            kind="approach",
            label="Optimal Target Zone",
            sublabel=f"10–15 ft radius · {chosen_club['name']}",
            color="#d6ff6b",
            dashed=False,
            geom=outer,
            club=chosen_club,
            origin=start,
            pin=target,
            radius_ft=(10.0, 15.0),
            simplify_m=0.25,
        )
        if z_out:
            zones.append(z_out)
        z_in = _serialize_zone(
            runtime,
            zone_id="shot_target_10ft",
            kind="pin_inner",
            label="10 ft Ring",
            sublabel="Inside 10 ft",
            color="#ffffff",
            dashed=True,
            geom=inner,
            club=chosen_club,
            origin=start,
            pin=target,
            radius_ft=(0.0, 10.0),
            simplify_m=0.2,
        )
        if z_in:
            zones.append(z_in)
    else:
        # Out of range: highlight optimal 10–20 yd fairway landing strip toward the target.
        non_drv = _second_shot_club(clubs)
        lo_m = max(40.0 * YARD_M, float(non_drv["typical_carry_yd"]) * YARD_M - 10.0 * YARD_M)
        hi_m = float(non_drv.get("max_carry_yd") or non_drv["typical_carry_yd"]) * YARD_M + 10.0 * YARD_M
        fw_hit = _find_fairway_tee_zone(fairway, start, lo_m, hi_m)
        if fw_hit is not None:
            fw_geom, (lo_yd, hi_yd) = fw_hit
            z_fw = _serialize_zone(
                runtime,
                zone_id="shot_layup_fairway",
                kind="layup",
                label="Optimal Fairway Zone",
                sublabel=f"Fairway {round(lo_yd)}–{round(hi_yd)} yd · {non_drv['name']}",
                color="#5bd6ff",
                dashed=False,
                geom=fw_geom,
                club=non_drv,
                origin=start,
                pin=target,
                range_yd=(lo_yd, hi_yd),
            )
            if z_fw:
                zones.append(z_fw)
    return {
        "zones": zones,
        "routes": [],
        "hole": hole,
        "player_id": p["id"],
        "verified": False,
    }


def _club_range_m(club: dict[str, Any]) -> tuple[float, float]:
    typical = float(club["typical_carry_yd"])
    maximum = float(club.get("max_carry_yd") or typical)
    if maximum <= typical + 2.0:
        # Ensure a visible landing band even when typical == max.
        lo = max(15.0, typical - 8.0)
        hi = maximum + 6.0
    else:
        lo, hi = typical, maximum
    return lo * YARD_M, hi * YARD_M


def club_landing_zone(
    runtime: Any,
    hole: int,
    *,
    club_id: str,
    slot_id: str,
    label: str,
    color: str,
    player_id: str = "default",
    player: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Compute one club's shaded landing zone (fairway or reachable green) plus its aiming point."""
    p = player or _player(runtime, {"player_id": player_id})
    clubs = _flight_clubs(p)
    club = next((c for c in clubs if c["id"] == club_id), None)
    if club is None:
        return None
    tee_dict = runtime.tee_points().get(hole)
    pin = _pin_xy(runtime, hole)
    if not tee_dict or not pin:
        return None
    tee = (float(tee_dict["easting"]), float(tee_dict["northing"]))
    pin_pt = (float(pin[0]), float(pin[1]))
    crs = _crs(runtime)
    fairway = numbered_fairway_union(runtime.features, hole, horizontal_crs=crs, geometry_crs="EPSG:4326")
    green = runtime.greens.get(hole)
    lo_m, hi_m = _club_range_m(club)
    total_hi_m = float(club.get("max_total_yd") or club.get("max_carry_yd") or club["typical_carry_yd"]) * YARD_M

    # If the green is within this club's range (par 3 or drivable par 4), prioritize the green zone!
    hit_geom = None
    target_surface = "fairway"
    lo_yd, hi_yd = lo_m / YARD_M, hi_m / YARD_M
    if green is not None and not green.is_empty:
        g_hit = green.intersection(_ring_band(tee, max(0.0, lo_m - 12.0 * YARD_M), total_hi_m + 6.0 * YARD_M))
        if not g_hit.is_empty and g_hit.area >= 10.0:
            hit_geom = g_hit
            target_surface = "green"

    if hit_geom is None:
        fw_hit = _find_fairway_tee_zone(fairway, tee, lo_m, hi_m)
        if fw_hit is not None:
            hit_geom, (lo_yd, hi_yd) = fw_hit
            target_surface = "fairway"

    if hit_geom is None or hit_geom.is_empty:
        return None

    # Compute the aiming point inside the landing zone (slightly adjusted if the
    # golfer has a lateral miss bias so aiming left/right centers the pattern).
    center = _largest_centroid(hit_geom)
    if center is None:
        return None
    lat_bias_m = float((p.get("miss") or {}).get("lateral_bias_yd") or 0.0) * YARD_M
    dx, dy = center[0] - tee[0], center[1] - tee[1]
    dist = math.hypot(dx, dy)
    if dist > 1.0 and abs(lat_bias_m) > 0.1:
        # Unit right-hand perpendicular to tee -> center vector.
        rx, ry = dy / dist, -dx / dist
        aim_e = center[0] - rx * lat_bias_m
        aim_n = center[1] - ry * lat_bias_m
    else:
        aim_e, aim_n = center[0], center[1]
    base_az = math.degrees(math.atan2(tee[1] - pin_pt[1], pin_pt[0] - tee[0]))
    aim_az = math.degrees(math.atan2(tee[1] - aim_n, aim_e - tee[0]))
    # Wrap to [-180, 180]
    offset_deg = ((aim_az - base_az + 180.0) % 360.0) - 180.0
    aim_xz = _xz_dict(runtime, aim_e, aim_n)

    zone = _serialize_zone(
        runtime,
        zone_id=f"club_{slot_id}",
        kind="club_plan",
        label=f"{label} · {club['name']}",
        sublabel=f"{target_surface.title()} {round(lo_yd)}–{round(hi_yd)} yd · aim {abs(offset_deg):.1f}° {'R' if offset_deg > 0 else 'L'}"
        if abs(offset_deg) >= 0.2
        else f"{target_surface.title()} {round(lo_yd)}–{round(hi_yd)} yd · aim at pin",
        color=color,
        dashed=False,
        geom=hit_geom,
        club=club,
        origin=tee,
        pin=pin_pt,
        range_yd=(lo_yd, hi_yd),
    )
    if zone is None:
        return None
    zone["aim_point_xz"] = aim_xz
    zone["aim_offset_deg"] = round(offset_deg, 1)
    zone["target_surface"] = target_surface
    zone["slot"] = slot_id
    return zone


def _attach_card(zone, strategy, card):
    """Keep geometry-specific reach separate from the continuation estimate."""
    zone["caddie"] = card
    if card is None or strategy is None:
        return
    rows = strategy.cache.get(card["input_id"])
    if not rows:
        return

    def ring(points):
        return [(pt["x"], pt["z"]) for pt in points]

    polygons = [Polygon(ring(p["outer"]), [ring(h) for h in p["holes"]])
                for p in zone["polygons"]]
    hits = sum(any(poly.covers(Point(r["rest_x"], r["rest_z"])) for poly in polygons)
               for r in rows)
    zone["finish_probability"] = hits / card["draws"]


def plan_target_zones(
    runtime: Any,
    hole: int,
    *,
    player_id: str = "default",
    cards: dict | None = None,
    strategy=None,
    club_a: str | None = None,
    club_b: str | None = None,
    player: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Shaded target zones + aiming points for Plan A, Plan B, and the hole's approach/layup guides."""
    base = optimal_hole_zones(runtime, hole, player_id=player_id, player=player)
    if not base.get("mapped"):
        return base
    p = player or _player(runtime, {"player_id": player_id})
    zones: list[dict[str, Any]] = []
    routes: list[dict[str, Any]] = []

    def _water_or_bunker_near(runtime: Any, pt: tuple[float, float], radius_m: float = 15.0) -> bool:
        """Check actual mapped surfaces around pt for water or bunkers."""
        e0, n0 = pt
        for angle_deg in range(0, 360, 45):
            ang = math.radians(angle_deg)
            for r in (0.0, radius_m * 0.5, radius_m):
                cls = runtime.lookup.surface_class_at(e0 + r * math.cos(ang), n0 + r * math.sin(ang))
                if cls in ("water", "wetland", "wetlands", "bunker"):
                    return True
        return False

    def _par5_layup_for_plan(
        *,
        slot_id: str,
        label: str,
        color: str,
        tee_center: tuple[float, float],
        tee_zone_xz: dict[str, float],
        pin_pt: tuple[float, float],
        fairway: Any,
        clubs: list[dict[str, Any]],
        p: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Layup rule for Par 5s:
        - Only show a layup when the green requires a 4-iron or longer (beyond 5-iron reach).
        - If a 5-iron or shorter reaches the green, skip layup completely.
        - Default safe layup uses up to a 7-iron (gets as close as safely possible!).
        - If a 5-iron lands in the fairway with no nearby water/bunkers, lay up with 5-iron.
        """
        if fairway is None or fairway.is_empty:
            return None
        iron5 = next((c for c in clubs if c.get("id") == "iron5"), None)
        iron7 = next((c for c in clubs if c.get("id") == "iron7"), None)
        if iron7 is None:
            iron7 = _closest_club(clubs, 175.0 * YARD_M, allow_driver=False)
        if iron7 is None:
            return None

        rem_to_pin_m = math.dist(tee_center, pin_pt)
        iron5_reach_m = (
            float(iron5.get("max_total_yd") or iron5.get("max_carry_yd") or iron5["typical_carry_yd"]) * YARD_M
            if iron5
            else 215.0 * YARD_M
        )
        # If the golfer can reach the green with a 5-iron or shorter, no layup needed!
        if rem_to_pin_m <= iron5_reach_m + 3.0 * YARD_M:
            return None

        def _fairway_band_for_club(club: dict[str, Any]) -> tuple[Any, tuple[float, float], tuple[float, float]] | None:
            typ_m = float(club["typical_carry_yd"]) * YARD_M
            lo_m = max(40.0 * YARD_M, typ_m - 10.0 * YARD_M)
            hi_m = typ_m + 8.0 * YARD_M
            geom = fairway.intersection(_ring_band(tee_center, lo_m, hi_m))
            if geom.is_empty or geom.area < 12.0:
                return None
            pt = _largest_centroid(geom)
            if pt is None:
                return None
            # Must stay meaningfully short of the green to be a layup.
            if math.dist(pt, pin_pt) < 18.0 * YARD_M:
                return None
            return geom, pt, (lo_m / YARD_M, hi_m / YARD_M)

        chosen_club = iron7
        chosen = _fairway_band_for_club(iron7)
        reason = "7-iron safe layup"

        # If 5-iron lands in the fairway with no nearby water or bunkers, allow 5-iron layup!
        if iron5 is not None:
            hit5 = _fairway_band_for_club(iron5)
            if hit5 is not None:
                _g5, pt5, _r5 = hit5
                if not _water_or_bunker_near(runtime, pt5, radius_m=15.0):
                    chosen_club = iron5
                    chosen = hit5
                    reason = "5-iron layup · fairway clear, no trouble"

        if chosen is None:
            return None
        layup_geom, layup_pt, (lo_yd, hi_yd) = chosen
        shot_dist_m = math.dist(tee_center, layup_pt)
        shot_yd = shot_dist_m / YARD_M
        rem_left_yd = math.dist(layup_pt, pin_pt) / YARD_M

        lat_bias_m = float((p.get("miss") or {}).get("lateral_bias_yd") or 0.0) * YARD_M
        dx, dy = layup_pt[0] - tee_center[0], layup_pt[1] - tee_center[1]
        if shot_dist_m > 1.0 and abs(lat_bias_m) > 0.1:
            rx, ry = dy / shot_dist_m, -dx / shot_dist_m
            aim_e, aim_n = layup_pt[0] - rx * lat_bias_m, layup_pt[1] - ry * lat_bias_m
        else:
            aim_e, aim_n = layup_pt[0], layup_pt[1]
        aim_xz = _xz_dict(runtime, aim_e, aim_n)

        zone = _serialize_zone(
            runtime,
            zone_id=f"layup_{slot_id}",
            kind="layup",
            label=f"{label} Layup · Hit {chosen_club['name']}",
            sublabel=f"Hit {round(shot_yd)} yd from tee → leaves ~{round(rem_left_yd)} yd ({reason})",
            color=color,
            dashed=True,
            geom=layup_geom,
            club=chosen_club,
            origin=tee_center,
            pin=pin_pt,
            range_yd=(lo_yd, hi_yd),
        )
        if zone is None:
            return None
        zone["aim_point_xz"] = aim_xz
        zone["slot"] = slot_id
        zone["origin_xz"] = tee_zone_xz
        return zone

    tee_dict = runtime.tee_points().get(hole)
    pin = _pin_xy(runtime, hole)
    tee_xz = _xz_dict(runtime, tee_dict["easting"], tee_dict["northing"]) if tee_dict else None
    crs = _crs(runtime)
    fairway = numbered_fairway_union(runtime.features, hole, horizontal_crs=crs, geometry_crs="EPSG:4326")
    clubs = _flight_clubs(p)
    is_par5 = base.get("par") == 5

    for slot_id, label, color, cid in (
        ("plan_a", "Plan A", "#76f7dc", club_a),
        ("plan_b", "Plan B", "#ffb966", club_b),
    ):
        if not cid:
            continue
        z = club_landing_zone(
            runtime,
            hole,
            club_id=cid,
            slot_id=slot_id,
            label=f"{label} Target",
            color=color,
            player_id=player_id,
            player=p,
        )
        if z:
            zones.append(z)
            if tee_xz:
                routes.append(
                    {
                        "id": f"aim_{slot_id}",
                        "label": f"{label} aim ({z['club_name']})",
                        "color": color,
                        "dashed": True,
                        "points_xz": [tee_xz, z["aim_point_xz"]],
                    }
                )
            if is_par5 and pin:
                lz = _par5_layup_for_plan(
                    slot_id=slot_id,
                    label=label,
                    color=color,
                    tee_center=(z["center_easting"], z["center_northing"]),
                    tee_zone_xz=z["center_xz"],
                    pin_pt=(float(pin[0]), float(pin[1])),
                    fairway=fairway,
                    clubs=clubs,
                    p=p,
                )
                if lz:
                    zones.append(lz)
                    routes.append(
                        {
                            "id": f"layup_aim_{slot_id}",
                            "label": f"{label} layup ({lz['club_name']})",
                            "color": color,
                            "dashed": True,
                            "points_xz": [z["center_xz"], lz["aim_point_xz"]],
                        }
                    )

    # Always keep the 10–15 ft approach pin zone (and par 5 go-for-it green zone).
    for z in base["zones"]:
        if z["kind"] in ("approach", "pin_inner"):
            zones.append(z)
        elif z["kind"] == "layup" and is_par5 and not club_a and not club_b:
            zones.append(z)
        elif z["kind"] == "go_for_it" and is_par5:
            zones.append(z)
        elif z["kind"] == "tee" and not club_a and not club_b:
            zones.append(z)

    if tee_dict and pin:
        from golfseek.hole_strategy import HoleStrategy, Line

        start = (tee_dict["easting"], tee_dict["northing"])
        for zone in zones:
            if zone["kind"] not in ("club_plan", "tee") and not (
                base.get("par") == 3 and zone["origin_xz"] == tee_xz
            ):
                continue
            if cards is not None:
                _attach_card(zone, strategy, cards.get(zone.get("slot")))
                continue
            if strategy is None:
                strategy = HoleStrategy(runtime, p, hole, pin,
                                        dict(wind_speed_m_s=0, wind_from_deg=0),
                                        dict(position_model="position_value"))
            club = next((c for c in strategy.clubs if c["id"] == zone.get("club_id")), None)
            if club:
                target = zone.get("aim_point_xz") or zone["center_xz"]
                az = math.degrees(math.atan2(target["z"] - tee_xz["z"], target["x"] - tee_xz["x"]))
                base_az = math.degrees(math.atan2(start[1] - pin[1], pin[0] - start[0]))
                result = strategy.evaluate(start, Line(club, None, az - base_az, az))
                _attach_card(zone, strategy, result["caddie"] if result else None)

    return {
        "course_id": base["course_id"],
        "player_id": base["player_id"],
        "player_name": base.get("player_name"),
        "hole": base["hole"],
        "par": base["par"],
        "mapped": True,
        "distance_yd": base.get("distance_yd"),
        "drivable": base.get("drivable"),
        "go_for_it_reachable": base.get("go_for_it_reachable"),
        "zones": zones,
        "routes": routes,
        "assumptions": True,
        "verified": False,
    }


def _score_name(score: int, par: int) -> str:
    diff = score - par
    if diff <= -2:
        return "Eagle"
    if diff == -1:
        return "Birdie"
    if diff == 0:
        return "Par"
    if diff == 1:
        return "Bogey"
    return f"+{diff}"


def all_holes_optimal_summary(runtime: Any, player_id: str = "default") -> dict[str, Any]:
    """Best humanly possible score total across all 18 holes for the active golfer."""
    p = _player(runtime, {"player_id": player_id})
    holes = [optimal_hole_zones(runtime, h, player_id=player_id, player=p) for h in range(1, 19)]
    mapped = [h for h in holes if h["mapped"] and h["optimal_score"] is not None]
    total_par = sum(int(h["par"]) for h in mapped if h["par"] is not None)
    best_possible = sum(int(h["optimal_score"]) for h in mapped)
    return {
        "course_id": runtime.course_id,
        "player_id": p["id"],
        "player_name": p.get("name") or p["id"],
        "holes": {str(h["hole"]): h for h in holes},
        "total_par": total_par or None,
        "best_possible_total": best_possible if mapped else None,
        "best_possible_vs_par": (best_possible - total_par) if (mapped and total_par) else None,
        "verified": False,
    }
