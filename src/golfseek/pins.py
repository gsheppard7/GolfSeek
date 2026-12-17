"""Hole pins. The default is an interior point of the traced green, not a club pin sheet."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from shapely.geometry import Point

from golfseek.features_holes import _interior_point_on_merged, numbered_green_union

PIN_NOTE = "Placed markers on the traced greens. Not a club pin sheet and not a surveyed hole location."


def pins_path(root: Path) -> Path:
    return root / "data" / "local" / "pins.json"


def _load_overrides(root: Path) -> dict[str, dict[str, float]]:
    path = pins_path(root)
    if not path.is_file():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    pins = payload.get("pins") if isinstance(payload, dict) else None
    if not isinstance(pins, dict):
        return {}
    return {str(key): value for key, value in pins.items() if isinstance(value, dict)}


def _write_overrides(root: Path, overrides: dict[str, dict[str, float]]) -> None:
    path = pins_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps({"note": PIN_NOTE, "verified": False, "pins": overrides}, indent=2) + "\n",
        encoding="utf-8",
    )


def _green(features: dict[str, Any], hole: int, horizontal_crs: str, greens=None):
    if greens is not None:
        return greens.get(hole)
    return numbered_green_union(features, int(hole), horizontal_crs=horizontal_crs, geometry_crs="EPSG:4326")


def default_pin(features: dict[str, Any], hole: int, horizontal_crs: str, greens=None) -> tuple[float, float] | None:
    """Interior point of the hole's green union. None when that hole has no green."""
    green = _green(features, hole, horizontal_crs, greens)
    if green is None or green.is_empty:
        return None
    return _interior_point_on_merged(green)


def pin_position(
    features: dict[str, Any],
    hole: int,
    *,
    root: Path,
    horizontal_crs: str,
    greens=None,
) -> tuple[float, float] | None:
    """Active pin: a saved point that still lies on the green, otherwise the interior default."""
    default = default_pin(features, hole, horizontal_crs, greens)
    placed = _load_overrides(root).get(str(int(hole)))
    green = _green(features, hole, horizontal_crs, greens)
    if placed and green is not None and not green.is_empty:
        point = Point(float(placed["easting"]), float(placed["northing"]))
        if green.covers(point):
            return float(point.x), float(point.y)
    return default


def pins_document(features: dict[str, Any], *, root: Path, horizontal_crs: str, greens=None) -> dict[str, Any]:
    overrides = _load_overrides(root)
    rows = []
    for hole in range(1, 19):
        default = default_pin(features, hole, horizontal_crs, greens)
        if default is None:
            rows.append({"hole": hole, "easting": None, "northing": None, "source": None})
            continue
        placed = overrides.get(str(hole))
        green = _green(features, hole, horizontal_crs, greens)
        source = "green_interior"
        easting, northing = default
        if placed and green is not None and green.covers(Point(float(placed["easting"]), float(placed["northing"]))):
            easting = float(placed["easting"])
            northing = float(placed["northing"])
            source = "placed"
        rows.append(
            {
                "hole": hole,
                "easting": round(easting, 3),
                "northing": round(northing, 3),
                "default_easting": round(default[0], 3),
                "default_northing": round(default[1], 3),
                "source": source,
            }
        )
    return {"note": PIN_NOTE, "verified": False, "assumptions": True, "pins": rows}


def save_pin(features: dict[str, Any], *, root: Path, horizontal_crs: str, hole: int, easting: float, northing: float, greens=None) -> dict[str, Any]:
    green = _green(features, hole, horizontal_crs, greens)
    if green is None or green.is_empty:
        raise ValueError(f"hole {hole} has no traced green")
    if not green.covers(Point(float(easting), float(northing))):
        raise ValueError("The pin has to sit on this hole's green.")
    overrides = _load_overrides(root)
    overrides[str(int(hole))] = {"easting": float(easting), "northing": float(northing)}
    _write_overrides(root, overrides)
    return pins_document(features, root=root, horizontal_crs=horizontal_crs, greens=greens)


def reset_pin(features: dict[str, Any], *, root: Path, horizontal_crs: str, hole: int, greens=None) -> dict[str, Any]:
    overrides = _load_overrides(root)
    overrides.pop(str(int(hole)), None)
    _write_overrides(root, overrides)
    return pins_document(features, root=root, horizontal_crs=horizontal_crs, greens=greens)
