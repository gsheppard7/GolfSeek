"""North-up hillshade and a simple contour overlay.

The hillshade follows the GDAL formula. The raster is north-up, so image row
increases south, which is the orientation GDAL assumes. This image is a
diagnostic, not a measurement.
"""

from __future__ import annotations

import math

import numpy as np
from PIL import Image


def horn_gradients(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
    *,
    pad_mode: str = "edge",
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Horn 3x3 dz/dx and dz/dy in meters per meter (rise over run)."""
    z = elevation.astype(np.float64)
    z = np.where(valid, z, np.nan)
    if pad_mode == "edge":
        padded = np.pad(z, 1, mode="edge")
    elif pad_mode == "nan":
        padded = np.full((z.shape[0] + 2, z.shape[1] + 2), np.nan, dtype=np.float64)
        padded[1:-1, 1:-1] = z
    else:
        raise ValueError(f"unsupported pad_mode {pad_mode!r}")
    a = padded[:-2, :-2]
    b = padded[:-2, 1:-1]
    c = padded[:-2, 2:]
    d = padded[1:-1, :-2]
    f = padded[1:-1, 2:]
    g = padded[2:, :-2]
    h = padded[2:, 1:-1]
    i = padded[2:, 2:]
    cell = float(spacing_m)
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8.0 * cell)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8.0 * cell)
    neighbor_ok = np.isfinite(a) & np.isfinite(b) & np.isfinite(c) & np.isfinite(d)
    neighbor_ok &= np.isfinite(f) & np.isfinite(g) & np.isfinite(h) & np.isfinite(i)
    return dzdx, dzdy, neighbor_ok


def slope_rise_over_run(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
) -> np.ndarray:
    """Steepest rise over run per cell. NaN where any 3x3 neighbor is nodata."""
    dzdx, dzdy, neighbor_ok = horn_gradients(elevation, valid, spacing_m, pad_mode="nan")
    neighbor_ok &= valid
    rise = np.hypot(dzdx, dzdy)
    rise = np.where(neighbor_ok, rise, np.nan)
    return rise


def slope_summary(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
    *,
    high_percentile: float = 95.0,
) -> dict[str, float | int | str]:
    """Min, max, and a high percentile of rise-over-run on the analysis grid."""
    rise = slope_rise_over_run(elevation, valid, spacing_m)
    samples = rise[np.isfinite(rise)]
    if samples.size == 0:
        return {
            "min": float("nan"),
            "max": float("nan"),
            f"percentile_{int(high_percentile)}": float("nan"),
            "sample_cells": 0,
            "method": "Horn 3x3 gradients on analysis grid, spacing in meters",
            "note": (
                "Rise over run (vertical meters per horizontal meter). Cells with any nodata "
                "neighbor are omitted. This does not claim the DEM resolves ruts or bunkers."
            ),
        }
    pct = float(np.percentile(samples, high_percentile))
    return {
        "min": float(np.min(samples)),
        "max": float(np.max(samples)),
        f"percentile_{int(high_percentile)}": pct,
        "sample_cells": int(samples.size),
        "method": "Horn 3x3 gradients on analysis grid, spacing in meters",
        "note": (
            "Rise over run (vertical meters per horizontal meter). Cells with any nodata "
            "neighbor are omitted. This does not claim the DEM resolves ruts or bunkers."
        ),
    }


def hillshade(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
    azimuth_deg: float = 315.0,
    altitude_deg: float = 45.0,
) -> np.ndarray:
    """Return uint8 hillshade, 0 where the cell or a neighbor is nodata."""
    dzdx, dzdy, neighbor_ok = horn_gradients(elevation, valid, spacing_m)
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    zenith = math.radians(90.0 - altitude_deg)
    azimuth = math.radians(360.0 - azimuth_deg + 90.0)
    if azimuth >= 2 * math.pi:
        azimuth -= 2 * math.pi
    shaded = np.cos(zenith) * np.cos(slope) + np.sin(zenith) * np.sin(slope) * np.cos(azimuth - aspect)
    finite = np.isfinite(shaded)
    shade = np.zeros(shaded.shape, dtype=np.float64)
    shade[finite] = np.clip(shaded[finite], 0, 1)
    out = np.round(shade * 254 + 1).astype(np.uint8)
    out[~neighbor_ok] = 0
    return out


def contour_mask(elevation: np.ndarray, valid: np.ndarray, interval_m: float) -> np.ndarray:
    """Pixels where a contour crosses the edge to the east or south neighbor."""
    z = np.where(valid, elevation, np.nan)
    finite = np.isfinite(z)
    if not finite.any():
        return np.zeros(z.shape, dtype=bool)
    zmin = float(np.nanmin(z))
    zmax = float(np.nanmax(z))
    start = math.floor(zmin / interval_m) * interval_m
    levels = np.arange(start, zmax + interval_m, interval_m)
    mark = np.zeros(z.shape, dtype=bool)
    east_valid = finite[:, :-1] & finite[:, 1:]
    south_valid = finite[:-1, :] & finite[1:, :]
    for level in levels:
        cross_e = ((z[:, :-1] - level) * (z[:, 1:] - level)) < 0
        cross_s = ((z[:-1, :] - level) * (z[1:, :] - level)) < 0
        mark[:, :-1] |= cross_e & east_valid
        mark[:, 1:] |= cross_e & east_valid
        mark[:-1, :] |= cross_s & south_valid
        mark[1:, :] |= cross_s & south_valid
    return mark


def hillshade_image(
    elevation: np.ndarray,
    valid: np.ndarray,
    spacing_m: float,
    contour_interval_m: float = 2.0,
) -> Image.Image:
    shade = hillshade(elevation, valid, spacing_m)
    rgb = np.stack([shade, shade, shade], axis=-1)
    lines = contour_mask(elevation, valid, contour_interval_m)
    rgb[lines] = (40, 40, 40)
    rgb[~valid] = (28, 28, 28)
    return Image.fromarray(rgb, mode="RGB")
