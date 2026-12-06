"""Coordinate helpers.

Quantities stored for physics are meters. Display conversions to yards and
feet use the international yard (exactly 0.9144 m) and the international
foot (exactly 0.3048 m). Ohio State Plane imagery is in US survey feet;
that conversion belongs to the CRS (EPSG:3753), not to the elevation readout.

EPSG:26917 is NAD83 / UTM zone 17N. Transforming it to EPSG:4326 with PROJ
treats the NAD83 geographic coordinates as WGS84 (a null datum step on this
PROJ build). That is a convenient map coordinate, not a surveyed control tie.
NAD83 and WGS84 differ by on the order of a meter in this part of Ohio.
"""

from __future__ import annotations

from pyproj import CRS, Transformer

INTERNATIONAL_YARD_M = 0.9144
INTERNATIONAL_FOOT_M = 0.3048
US_SURVEY_FOOT_M = 1200.0 / 3937.0

_TRANSFORMERS: dict[tuple[str, str], Transformer] = {}


def transformer(src: str, dst: str) -> Transformer:
    key = (src, dst)
    if key not in _TRANSFORMERS:
        _TRANSFORMERS[key] = Transformer.from_crs(src, dst, always_xy=True)
    return _TRANSFORMERS[key]


def transform_xy(src: str, dst: str, x: float, y: float) -> tuple[float, float]:
    if CRS.from_user_input(src) == CRS.from_user_input(dst):
        return float(x), float(y)
    xx, yy = transformer(src, dst).transform(x, y)
    return float(xx), float(yy)


def bounds_to_crs(
    bounds: tuple[float, float, float, float],
    src: str,
    dst: str,
) -> tuple[float, float, float, float]:
    """Axis-aligned envelope of a bounding box after a CRS change.

    A rectangle in one CRS is not a rectangle in another. The result is the
    min/max of the four corners, which can be a few meters larger than the
    true transformed polygon. Working AOIs that must not grow are stored
    already in the target CRS.
    """
    west, south, east, north = bounds
    if CRS.from_user_input(src) == CRS.from_user_input(dst):
        return west, south, east, north
    xs: list[float] = []
    ys: list[float] = []
    for x, y in ((west, south), (east, south), (east, north), (west, north)):
        xx, yy = transform_xy(src, dst, x, y)
        xs.append(xx)
        ys.append(yy)
    return min(xs), min(ys), max(xs), max(ys)


def aoi_bounds(aoi: dict) -> tuple[str, tuple[float, float, float, float]]:
    crs = aoi.get("crs") or "EPSG:4326"
    try:
        return crs, (float(aoi["west"]), float(aoi["south"]), float(aoi["east"]), float(aoi["north"]))
    except KeyError as exc:
        raise ValueError(f"AOI is missing {exc}. Expected west/south/east/north.") from exc


def meters_to_yards(meters: float) -> float:
    return meters / INTERNATIONAL_YARD_M


def yards_to_meters(yards: float) -> float:
    return yards * INTERNATIONAL_YARD_M


def meters_to_feet(meters: float) -> float:
    return meters / INTERNATIONAL_FOOT_M


def to_pyproj(crs: CRS | object) -> CRS:
    if isinstance(crs, CRS):
        return crs
    to_wkt = getattr(crs, "to_wkt", None)
    if callable(to_wkt):
        return CRS.from_wkt(to_wkt())
    return CRS.from_user_input(crs)


def linear_unit_to_meters(crs: CRS | object) -> float:
    projected = to_pyproj(crs)
    name = (projected.axis_info[0].unit_name if projected.axis_info else "") or ""
    lowered = name.lower()
    if lowered in {"metre", "meter", "m"}:
        return 1.0
    if "survey" in lowered and "foot" in lowered:
        return US_SURVEY_FOOT_M
    if "foot" in lowered:
        return INTERNATIONAL_FOOT_M
    raise ValueError(f"Unsupported horizontal unit {name!r} on {projected.to_string()}")
