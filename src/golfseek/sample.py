"""Terrain height sampling, independent of the viewer.

Samples are bilinear in the analysis grid. A sample that would use a nodata
neighbor returns None rather than inventing a slope across the hole.
"""

from __future__ import annotations

import math

import numpy as np

from golfseek.grid import GridSpec


def sample_height(
    elevation: np.ndarray,
    valid: np.ndarray,
    grid: GridSpec,
    easting: float,
    northing: float,
) -> float | None:
    col, row = grid.column_row(easting, northing)
    return bilinear(elevation, valid, col, row)


def bilinear(elevation: np.ndarray, valid: np.ndarray, col: float, row: float) -> float | None:
    height, width = elevation.shape
    if col < -1e-8 or row < -1e-8 or col > width - 1 + 1e-8 or row > height - 1 + 1e-8:
        return None
    col = min(max(col, 0.0), width - 1.0)
    row = min(max(row, 0.0), height - 1.0)
    c0 = int(math.floor(col))
    r0 = int(math.floor(row))
    tc = col - c0
    tr = row - r0
    if tc < 1e-8:
        c1 = c0
        tc = 0.0
    else:
        c1 = c0 + 1
    if tr < 1e-8:
        r1 = r0
        tr = 0.0
    else:
        r1 = r0 + 1
    if c1 > width - 1 or r1 > height - 1:
        return None
    needed = [(r0, c0)]
    if tc > 0:
        needed.append((r0, c1))
    if tr > 0:
        needed.append((r1, c0))
    if tc > 0 and tr > 0:
        needed.append((r1, c1))
    if any(not valid[r, c] or not math.isfinite(float(elevation[r, c])) for r, c in needed):
        return None
    v00 = float(elevation[r0, c0])
    v01 = float(elevation[r0, c1])
    v10 = float(elevation[r1, c0])
    v11 = float(elevation[r1, c1])
    return v00 * (1 - tc) * (1 - tr) + v01 * tc * (1 - tr) + v10 * (1 - tc) * tr + v11 * tc * tr


def local_xyz(
    grid: GridSpec,
    easting: float,
    northing: float,
    elevation_m: float,
    base_elevation_m: float,
) -> tuple[float, float, float]:
    x_east, z_south = grid.local_xz(easting, northing)
    y_up = elevation_m - base_elevation_m
    return x_east, y_up, z_south
