"""Numbered playing corridors in course features GeoJSON (Gate C)."""

from __future__ import annotations

import math
from copy import deepcopy
from typing import Any

from shapely.geometry import Point, shape
from shapely import transform, unary_union

from golfseek.crsutil import transform_xy, transformer
from golfseek.grid import GridSpec, point_in_projected_bounds

CORRIDOR_CLASSES = frozenset({"rough", "fairway"})
ATTACHABLE_CLASSES = frozenset(
    {"rough", "deep_rough", "bunker", "water", "tree_canopy", "tee", "green"}
)
TEE_FAIRWAY_GREEN_CLASSES = frozenset({"tee", "fairway", "green"})
HOLE_MIN = 1
HOLE_MAX = 18
NEAR_FAIRWAY_ATTACH_M = 40.0


class MissingNumberedCorridorsError(ValueError):
    """Raised when holes 1–18 are not all represented on rough/fairway corridors."""

    def __init__(self, missing: list[int]) -> None:
        self.missing = missing
        super().__init__(f"missing numbered playing corridors for holes: {missing}")


def parse_hole_number(value: Any) -> int | None:
    """Return an integer hole 1–18, or None if empty or not a playing hole id."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        n = value
    elif isinstance(value, float) and value == int(value):
        n = int(value)
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            n = int(text)
        except ValueError:
            return None
    else:
        return None
    if HOLE_MIN <= n <= HOLE_MAX:
        return n
    return None


def holes_with_tee_fairway_and_green(doc: dict[str, Any]) -> list[int]:
    """Sorted hole numbers with at least one tee, fairway, and green polygon each."""
    classes_by_hole: dict[int, set[str]] = {}
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        hole = parse_hole_number(props.get("hole"))
        if hole is None:
            continue
        class_name = props.get("class")
        if not class_name:
            continue
        classes_by_hole.setdefault(hole, set()).add(str(class_name))
    return [
        hole
        for hole in sorted(classes_by_hole)
        if TEE_FAIRWAY_GREEN_CLASSES <= classes_by_hole[hole]
    ]


def numbered_corridor_holes(doc: dict[str, Any]) -> set[int]:
    """Hole numbers present on at least one rough or fairway polygon."""
    found: set[int] = set()
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        if props.get("class") not in CORRIDOR_CLASSES:
            continue
        hole = parse_hole_number(props.get("hole"))
        if hole is not None:
            found.add(hole)
    return found


def missing_numbered_corridors(doc: dict[str, Any]) -> list[int]:
    """Sorted hole numbers 1–18 with no rough/fairway polygon."""
    present = numbered_corridor_holes(doc)
    return [h for h in range(HOLE_MIN, HOLE_MAX + 1) if h not in present]


def require_numbered_corridors(doc: dict[str, Any]) -> None:
    """Refuse when any hole 1–18 lacks a numbered playing corridor."""
    missing = missing_numbered_corridors(doc)
    if missing:
        raise MissingNumberedCorridorsError(missing)


def relabel_numbered_rough_to_fairway(doc: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """Copy doc; set class fairway on numbered rough polygons; leave other classes alone."""
    out = deepcopy(doc)
    changed = 0
    for feature in out.get("features") or []:
        props = feature.setdefault("properties", {})
        hole = parse_hole_number(props.get("hole"))
        if hole is None:
            continue
        if props.get("class") == "rough":
            props["class"] = "fairway"
            changed += 1
    return out, changed


def apply_numbered_corridor_fairway_relabel(doc: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """Require holes 1–18 on corridors, then relabel numbered rough to fairway."""
    require_numbered_corridors(doc)
    return relabel_numbered_rough_to_fairway(doc)


def _geometry_in_crs(geometry: dict[str, Any], src_crs: str, dst_crs: str):
    geom = shape(geometry)

    if src_crs == dst_crs:
        return geom
    return transform(geom, transformer(src_crs, dst_crs).transform, interleaved=False)


def _numbered_class_geometries(
    doc: dict[str, Any],
    class_name: str,
    *,
    horizontal_crs: str,
    geometry_crs: str,
) -> list[tuple[int, Any]]:
    out: list[tuple[int, Any]] = []
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        if props.get("class") != class_name:
            continue
        hole = parse_hole_number(props.get("hole"))
        if hole is None:
            continue
        geometry = feature.get("geometry")
        if not geometry:
            continue
        out.append((hole, _geometry_in_crs(geometry, geometry_crs, horizontal_crs)))
    return out


def _numbered_fairway_geometries(
    doc: dict[str, Any],
    *,
    horizontal_crs: str,
    geometry_crs: str,
) -> list[tuple[int, Any]]:
    return _numbered_class_geometries(
        doc, "fairway", horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )


def nearest_numbered_fairway_hole(
    geometry: dict[str, Any],
    fairways: list[tuple[int, Any]],
    *,
    horizontal_crs: str,
    geometry_crs: str,
    max_distance_m: float = NEAR_FAIRWAY_ATTACH_M,
) -> int | None:
    """Hole number of the closest numbered fairway within max_distance_m, or None."""
    subject = _geometry_in_crs(geometry, geometry_crs, horizontal_crs)
    best_hole: int | None = None
    best_distance = float(max_distance_m) + 1.0
    for hole, fairway_geom in fairways:
        distance = float(subject.distance(fairway_geom))
        if distance > max_distance_m:
            continue
        if (
            best_hole is None
            or distance < best_distance
            or (distance == best_distance and hole < best_hole)
        ):
            best_distance = distance
            best_hole = hole
    return best_hole


def attach_nearby_surfaces_to_numbered_fairways(
    doc: dict[str, Any],
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    max_distance_m: float = NEAR_FAIRWAY_ATTACH_M,
) -> tuple[dict[str, Any], int]:
    """Set hole on unnumbered rough/bunker/water/canopy/tee/green near a numbered fairway."""
    out = deepcopy(doc)
    fairways = _numbered_fairway_geometries(
        doc, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )
    changed = 0
    for feature in out.get("features") or []:
        props = feature.get("properties") or {}
        if parse_hole_number(props.get("hole")) is not None:
            continue
        if props.get("class") not in ATTACHABLE_CLASSES:
            continue
        geometry = feature.get("geometry")
        if not geometry:
            continue
        hole = nearest_numbered_fairway_hole(
            geometry,
            fairways,
            horizontal_crs=horizontal_crs,
            geometry_crs=geometry_crs,
            max_distance_m=max_distance_m,
        )
        if hole is None:
            continue
        props["hole"] = hole
        changed += 1
    return out, changed


HOLE_INDEX_NOTE = (
    "Fairway centroids come from the numbered corridor polygons in features.geojson. "
    "A centroid is not a tee location and not a green location. "
    "The course extent is not verified."
)


def _attached_polygon_counts(doc: dict[str, Any]) -> dict[int, dict[str, int]]:
    """Non-fairway polygon counts by hole and class for features that carry a hole number."""
    counts: dict[int, dict[str, int]] = {}
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        hole = parse_hole_number(props.get("hole"))
        if hole is None:
            continue
        class_name = props.get("class")
        if not class_name or class_name == "fairway":
            continue
        bucket = counts.setdefault(hole, {})
        bucket[str(class_name)] = bucket.get(str(class_name), 0) + 1
    return counts


def build_hole_index(
    doc: dict[str, Any],
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
    grid: GridSpec | None = None,
) -> dict[str, Any]:
    """Summarize numbered fairways and attached surface counts for holes 1–18."""
    fairways = _numbered_fairway_geometries(
        doc, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )
    by_hole: dict[int, list[Any]] = {h: [] for h in range(HOLE_MIN, HOLE_MAX + 1)}
    for hole, geom in fairways:
        by_hole[hole].append(geom)
    attached = _attached_polygon_counts(doc)
    records: list[dict[str, Any]] = []
    for hole in range(HOLE_MIN, HOLE_MAX + 1):
        geoms = by_hole[hole]
        record: dict[str, Any] = {
            "hole": hole,
            "attached_polygon_counts": dict(sorted(attached.get(hole, {}).items())),
        }
        if geoms:
            merged = unary_union(geoms)
            centroid = merged.centroid
            easting = float(centroid.x)
            northing = float(centroid.y)
            lon, lat = transform_xy(horizontal_crs, "EPSG:4326", easting, northing)
            record["fairway_area_m2"] = round(float(merged.area), 2)
            record["fairway_polygon_count"] = len(geoms)
            record["centroid_projected"] = {
                "crs": horizontal_crs,
                "easting": round(easting, 3),
                "northing": round(northing, 3),
            }
            record["centroid_wgs84"] = {
                "longitude": round(lon, 9),
                "latitude": round(lat, 9),
            }
            if grid is not None:
                record["centroid_in_prepared_grid"] = point_in_projected_bounds(
                    easting, northing, grid
                )
        else:
            record["fairway_area_m2"] = None
            record["fairway_polygon_count"] = 0
            record["centroid_projected"] = None
            record["centroid_wgs84"] = None
        records.append(record)
    out: dict[str, Any] = {
        "note": HOLE_INDEX_NOTE,
        "horizontal_crs": horizontal_crs,
        "geometry_source_crs": geometry_crs,
        "wgs84_transform_note": (
            "EPSG:26917 (NAD83) to EPSG:4326 uses PROJ's null NAD83-to-WGS84 step. "
            "These coordinates are not surveyed control."
        ),
        "holes": records,
    }
    if grid is not None:
        out["prepared_grid_bounds"] = {
            "crs": grid.crs,
            "west": grid.left,
            "south": grid.bottom,
            "east": grid.right,
            "north": grid.top,
        }
    return out


def numbered_fairway_hole_count(doc: dict[str, Any]) -> int:
    """Distinct hole numbers present on numbered fairway polygons."""
    holes: set[int] = set()
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        if props.get("class") != "fairway":
            continue
        hole = parse_hole_number(props.get("hole"))
        if hole is not None:
            holes.add(hole)
    return len(holes)


def all_numbered_fairways_present(doc: dict[str, Any]) -> bool:
    """True when each hole 1–18 has at least one numbered fairway polygon."""
    return numbered_fairway_hole_count(doc) == HOLE_MAX


def _numbered_surface_union(
    doc: dict[str, Any],
    hole: int,
    class_name: str,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
):
    geoms = []
    for feature in doc.get("features", []):
        props = feature.get("properties") or {}
        if props.get("class") != class_name or parse_hole_number(props.get("hole")) != hole:
            continue
        if feature.get("geometry"):
            geoms.append(_geometry_in_crs(feature["geometry"], geometry_crs, horizontal_crs))
    if not geoms:
        return None
    return unary_union(geoms)


def numbered_fairway_union(
    doc: dict[str, Any],
    hole: int,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
):
    """Union of numbered fairway polygons for one hole, or None when absent."""
    return _numbered_surface_union(
        doc, hole, "fairway", horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )


def numbered_tee_union(
    doc: dict[str, Any],
    hole: int,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
):
    """Union of numbered tee polygons for one hole, or None when absent."""
    return _numbered_surface_union(
        doc, hole, "tee", horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )


def numbered_green_union(
    doc: dict[str, Any],
    hole: int,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
):
    """Union of numbered green polygons for one hole, or None when absent."""
    return _numbered_surface_union(
        doc, hole, "green", horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )


def _interior_point_on_merged(merged) -> tuple[float, float] | None:
    """Representative point inside a polygon; centroid fallback when centroid lies outside."""
    if merged is None or merged.is_empty:
        return None
    pt = merged.representative_point()
    if not merged.covers(pt):
        pt = merged.centroid
    if not merged.covers(pt):
        return None
    return float(pt.x), float(pt.y)


def _grid_point_with_surface_class(
    merged,
    surface_class_at,
    *,
    want_class: str,
) -> tuple[float, float] | None:
    """Scan the tee bounds for a covered point whose playing-map class matches."""
    minx, miny, maxx, maxy = merged.bounds
    span = max(maxx - minx, maxy - miny, 1.0)
    step = span / 20.0
    y = miny
    while y <= maxy:
        x = minx
        while x <= maxx:
            if merged.covers(Point(x, y)) and surface_class_at(x, y) == want_class:
                return x, y
            x += step
        y += step
    return None


def interior_point_in_numbered_fairway(
    doc: dict[str, Any],
    hole: int,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
) -> tuple[float, float]:
    """A point inside the hole's numbered fairway union (not a tee guess)."""
    merged = numbered_fairway_union(
        doc, hole, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )
    if merged is None or merged.is_empty:
        raise ValueError(f"hole {hole} has no numbered fairway polygon")
    point = _interior_point_on_merged(merged)
    if point is None:
        raise ValueError(f"could not locate an interior point on hole {hole} fairway")
    return point


def tee_first_shot_start(
    doc: dict[str, Any],
    hole: int,
    *,
    lookup=None,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
) -> tuple[float, float] | None:
    """First-shot start in the course CRS on the tee polygon; None when the hole has no tee."""
    merged = numbered_tee_union(
        doc, hole, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )
    if merged is None or merged.is_empty:
        return None
    # Late import: surface_lookup already imports this module at load time.
    from golfseek.surface_lookup import SurfacePolygonLookup

    lookup = lookup or SurfacePolygonLookup.from_features_doc(
        doc, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )

    def surface_at(easting: float, northing: float) -> str:
        return lookup.surface_class_at(easting, northing)

    point = _interior_point_on_merged(merged)
    if point is not None and surface_at(*point) == "tee":
        return point

    fallback = _grid_point_with_surface_class(
        merged, surface_at, want_class="tee"
    )
    return fallback


def tee_first_shot_aim_azimuth_rad(
    doc: dict[str, Any],
    hole: int,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
) -> float | None:
    """Aim from the tee first-shot start toward the green centroid; None when tee or green is missing."""
    start = tee_first_shot_start(
        doc,
        hole,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    if start is None:
        return None
    green = numbered_green_union(
        doc, hole, horizontal_crs=horizontal_crs, geometry_crs=geometry_crs
    )
    if green is None or green.is_empty:
        return None
    gx, gy = float(green.centroid.x), float(green.centroid.y)
    sx, sy = start
    return aim_azimuth_rad_from_projected_delta(gx - sx, gy - sy)


def fairway_farthest_boundary_point_from_centroid(merged) -> tuple[float, float]:
    """Point on the fairway boundary farthest from the fairway centroid (meters)."""
    centroid = merged.centroid
    cx, cy = float(centroid.x), float(centroid.y)
    best = (cx, cy)
    best_dist = -1.0
    boundary = merged.boundary
    if boundary.is_empty:
        raise ValueError("fairway union has no boundary")
    if boundary.geom_type == "MultiLineString":
        line_parts = list(boundary.geoms)
    else:
        line_parts = [boundary]
    for line in line_parts:
        for x, y in line.coords:
            dist = (float(x) - cx) ** 2 + (float(y) - cy) ** 2
            if dist > best_dist:
                best_dist = dist
                best = (float(x), float(y))
    return best


def aim_azimuth_rad_from_projected_delta(
    delta_easting: float,
    delta_northing: float,
) -> float:
    """Azimuth in the course-local XZ plane: 0 = east, +angle turns toward south."""
    dx = float(delta_easting)
    dz_south = -float(delta_northing)
    return math.atan2(dz_south, dx)


def centroid_to_far_fairway_aim_azimuth_rad(merged) -> float:
    """Aim from fairway centroid toward the farthest boundary point; stand-in, not a tee line."""
    cx, cy = float(merged.centroid.x), float(merged.centroid.y)
    fx, fy = fairway_farthest_boundary_point_from_centroid(merged)
    return aim_azimuth_rad_from_projected_delta(fx - cx, fy - cy)