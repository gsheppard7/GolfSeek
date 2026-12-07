"""Slope and aspect at one analysis-grid cell, plus full-swing lie scales.

Horn gradients match ``golfseek.shade``. Row increases south, so ``dzdy`` is
rise per meter south. Downhill azimuth is degrees clockwise from north.

The launch scales are assumptions for a full swing. They are not a measured fitting.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from golfseek.grid import GridSpec
from golfseek.sample import sample_height
from golfseek.shade import horn_gradients

PENALTY_LIES = frozenset({"water", "wetland", "wetlands"})

# speed scale, lateral scale, launch angle added in degrees
_LIE_SCALES: dict[str, tuple[float, float, float]] = {
    "tee": (1.0, 1.0, 0.0),
    "fairway": (1.0, 1.0, 0.0),
    "green": (1.0, 1.0, 0.0),
    "rough": (0.90, 1.35, 0.0),
    "deep_rough": (0.82, 1.60, 0.0),
    "bunker": (0.78, 1.50, 2.0),
}


def slope_at_cell(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
    row: int,
    col: int,
) -> dict[str, float] | None:
    """Slope at one cell. None when the 3x3 neighborhood is incomplete."""
    height, width = elevation.shape
    if row < 0 or col < 0 or row >= height or col >= width:
        return None
    dzdx, dzdy, neighbor_ok = horn_gradients(elevation, valid.astype(bool), spacing_m, pad_mode="nan")
    if not bool(neighbor_ok[row, col]) or not bool(valid[row, col]):
        return None
    rise = float(math.hypot(dzdx[row, col], dzdy[row, col]))
    downhill_east = -float(dzdx[row, col])
    downhill_north = float(dzdy[row, col])
    azimuth = math.degrees(math.atan2(downhill_east, downhill_north)) % 360.0
    return {
        "slope_rise_over_run": rise,
        "slope_percent": rise * 100.0,
        "slope_deg": math.degrees(math.atan(rise)),
        "downhill_azimuth_deg_from_north": azimuth,
        "dz_deast": float(dzdx[row, col]),
        "dz_dsouth": float(dzdy[row, col]),
    }


def lie_at(
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    easting: float,
    northing: float,
    *,
    vertical_datum: str = "unspecified",
    surface_class: str | None = None,
) -> dict[str, Any]:
    """Elevation plus Horn slope. Nodata elevation omits slope."""
    height = sample_height(elevation, valid, grid, easting, northing)
    col_f, row_f = grid.column_row(easting, northing)
    row = int(round(row_f))
    col = int(round(col_f))
    slope = None
    if height is not None:
        slope = slope_at_cell(elevation, valid, grid.spacing, row, col)
    return {
        "easting": easting,
        "northing": northing,
        "elevation_m": height,
        "vertical_datum": vertical_datum,
        "surface_class": surface_class,
        "slope": slope,
        "note": "Analysis-grid Horn gradient. Not the render mesh. Not a survey.",
    }


def lie_spec(surface: str | None) -> dict[str, Any]:
    """Return the assumption for this lie. Water is not a playable full swing."""
    name = str(surface or "unknown")
    if name in PENALTY_LIES:
        raise ValueError("The ball is in the water. That is a penalty, not a playable lie.")
    speed_scale, lateral_scale, launch_add = _LIE_SCALES.get(name, (0.95, 1.15, 0.0))
    return {
        "surface": name,
        "speed_scale": speed_scale,
        "lateral_scale": lateral_scale,
        "launch_add_deg": launch_add,
        "assumption": True,
    }


def apply_lie(club: dict[str, Any], speeds: dict[str, Any] | None, surface: str | None) -> tuple[dict[str, Any], dict[str, Any] | None, list[str]]:
    """Scale a club and its reference speeds for the lie. Does not edit the inputs."""
    spec = lie_spec(surface)
    updated = dict(club)
    updated["launch_angle_deg"] = float(club["launch_angle_deg"]) + float(spec["launch_add_deg"])
    updated["lateral_std_yd"] = float(club.get("lateral_std_yd") or 8.0) * float(spec["lateral_scale"])
    scaled = None
    if speeds is not None:
        scaled = dict(speeds)
        scaled["typical_ball_speed_m_s"] = float(speeds["typical_ball_speed_m_s"]) * float(spec["speed_scale"])
        scaled["max_ball_speed_m_s"] = float(speeds["max_ball_speed_m_s"]) * float(spec["speed_scale"])
    warnings: list[str] = []
    if spec["speed_scale"] != 1.0 or spec["launch_add_deg"] or spec["lateral_scale"] != 1.0:
        warnings.append(
            f"Lie is {spec['surface']}. Launch is scaled by an assumption, not a measured fitting."
        )
    return updated, scaled, warnings
