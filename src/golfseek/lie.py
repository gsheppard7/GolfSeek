"""Slope and aspect at one analysis-grid cell.

Horn gradients match ``golfseek.shade``. Row increases south, so ``dzdy`` is
rise per meter south. Downhill azimuth is degrees clockwise from north.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from golfseek.grid import GridSpec
from golfseek.sample import sample_height
from golfseek.shade import horn_gradients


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
