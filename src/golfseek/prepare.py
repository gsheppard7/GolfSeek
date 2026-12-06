"""Build the analysis grid, texture, and viewer manifest for one course.

`python -m golfseek.prepare --course <id>`

Elevation is copied from the source pixels when the source is already on the
target meter grid (no resampling). A request to write a finer grid than the
source is refused. Display imagery may be resampled onto that same grid; the
manifest says so, and those pixels are not elevations.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import reproject
from rasterio.windows import Window
from shapely.geometry import box

from golfseek.config import ConfigError, find_root, load_course
from golfseek.crsutil import aoi_bounds, bounds_to_crs, linear_unit_to_meters, to_pyproj, transform_xy
from golfseek.grid import GridSpec, grid_from_edges
from golfseek.shade import hillshade_image, slope_summary

TIF_NODATA = -999999.0


class PrepareError(Exception):
    def __init__(self, message: str, code: int = 1) -> None:
        super().__init__(message)
        self.code = code


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def list_rasters(directory: Path) -> list[Path]:
    if not directory.is_dir():
        return []
    return sorted(
        path
        for path in directory.iterdir()
        if path.suffix.lower() in {".tif", ".tiff"} and not path.name.startswith(".")
    )


def native_spacing_m(crs, transform: Affine, sample_lat: float) -> float:
    projected = to_pyproj(crs)
    if projected.is_geographic:
        meters_x = abs(transform.a) * 111_320.0 * math.cos(math.radians(sample_lat))
        meters_y = abs(transform.e) * 110_540.0
        return float(max(meters_x, meters_y))
    factor = linear_unit_to_meters(projected)
    return float(max(abs(transform.a), abs(transform.e)) * factor)


def choose_spacing(native_spacings: list[float], requested: float | None) -> float:
    if not native_spacings:
        raise PrepareError("No DEM resolution to choose from.")
    coarsest = max(native_spacings)
    if requested is None:
        return coarsest
    if requested + 1e-6 < coarsest:
        raise PrepareError(
            f"Refusing output spacing {requested} m. The coarsest source cell is {coarsest:.4f} m. "
            "Resampling a coarse DEM onto a finer grid would look like a measurement the source did not make."
        )
    return float(requested)


def snap_inward(minx: float, miny: float, maxx: float, maxy: float, spacing: float) -> tuple[float, float, float, float]:
    left = math.ceil((minx - 1e-9) / spacing) * spacing
    bottom = math.ceil((miny - 1e-9) / spacing) * spacing
    right = math.floor((maxx + 1e-9) / spacing) * spacing
    top = math.floor((maxy + 1e-9) / spacing) * spacing
    if right - left < spacing or top - bottom < spacing:
        raise PrepareError("AOI covers less than one output pixel after aligning it to the meter grid.")
    return left, bottom, right, top


def invalid_values(values: np.ndarray, nodata: float | None) -> np.ndarray:
    bad = ~np.isfinite(values)
    if nodata is not None and math.isfinite(nodata):
        bad |= np.isclose(values, np.float32(nodata), rtol=0.0, atol=1e-3)
    return bad


def _aligned(src_transform: Affine, src_crs_str: str, grid: GridSpec, native_m: float) -> bool:
    if src_crs_str != grid.crs:
        return False
    if abs(native_m - grid.spacing) > 1e-3:
        return False
    if abs(abs(src_transform.a) - grid.spacing) > 1e-3 or abs(abs(src_transform.e) - grid.spacing) > 1e-3:
        return False
    phase_x = (src_transform.c - grid.left) / grid.spacing
    phase_y = (src_transform.f - grid.top) / grid.spacing
    return abs(phase_x - round(phase_x)) < 1e-3 and abs(phase_y - round(phase_y)) < 1e-3


def mosaic_dems(paths: list[Path], grid: GridSpec, sample_lat: float) -> tuple[np.ndarray, np.ndarray, list[dict[str, Any]]]:
    dest = np.full((grid.height, grid.width), np.nan, dtype=np.float32)
    valid = np.zeros((grid.height, grid.width), dtype=bool)
    reports = []
    for path in paths:
        with rasterio.open(path) as src:
            if src.crs is None:
                raise PrepareError(f"{path.name} has no CRS. A world file alone is not enough unless the CRS is embedded.")
            native_m = native_spacing_m(src.crs, src.transform, sample_lat)
            nodata = None if src.nodata is None else float(src.nodata)
            aligned = _aligned(src.transform, src.crs.to_string(), grid, native_m)
            if aligned:
                src_col0 = int(round((grid.left - src.transform.c) / grid.spacing))
                src_row0 = int(round((src.transform.f - grid.top) / grid.spacing))
                window = Window(src_col0, src_row0, grid.width, grid.height)
                if (
                    src_col0 < 0
                    or src_row0 < 0
                    or src_col0 + grid.width > src.width
                    or src_row0 + grid.height > src.height
                ):
                    raise PrepareError(
                        f"{path.name} does not fully cover the aligned AOI "
                        f"(window col {src_col0}, row {src_row0}, size {grid.width}x{grid.height}, "
                        f"raster {src.width}x{src.height})."
                    )
                window_transform = src.window_transform(window)
                shift = max(abs(window_transform.c - grid.left), abs(window_transform.f - grid.top))
                if shift > 1e-3:
                    raise PrepareError(f"{path.name} grid phase is {shift} m off the output grid.")
                values = src.read(1, window=window).astype(np.float32)
                method = f"direct window read, no resampling (source tiepoint within {shift * 1000:.3f} mm)"
            else:
                if native_m > grid.spacing + 1e-3:
                    raise PrepareError(
                        f"{path.name} is {native_m:.3f} m and the output grid is {grid.spacing:.3f} m. Refusing to upsample."
                    )
                values = np.full((grid.height, grid.width), np.nan, dtype=np.float32)
                reproject(
                    source=rasterio.band(src, 1),
                    destination=values,
                    src_transform=src.transform,
                    src_crs=src.crs,
                    src_nodata=nodata,
                    dst_transform=grid.affine_corner,
                    dst_crs=grid.crs,
                    dst_nodata=np.nan,
                    resampling=Resampling.bilinear,
                )
                method = "bilinear warp onto the analysis grid; elevations are resampled"
            incoming = ~invalid_values(values, nodata)
            conflict = valid & incoming & np.isfinite(dest) & (np.abs(dest - values) > 0.05)
            write = incoming & ~valid
            dest[write] = values[write]
            valid |= incoming
            reports.append(
                {
                    "path": str(path),
                    "name": path.name,
                    "crs": src.crs.to_string(),
                    "native_spacing_m": native_m,
                    "nodata": nodata,
                    "width": src.width,
                    "height": src.height,
                    "bounds": {
                        "left": src.bounds.left,
                        "bottom": src.bounds.bottom,
                        "right": src.bounds.right,
                        "top": src.bounds.top,
                    },
                    "method": method,
                    "conflict_pixels_over_5cm": int(conflict.sum()),
                    "sha256": sha256_file(path),
                }
            )
    dest[~valid] = np.nan
    return dest, valid, reports


def mosaic_imagery(
    paths: list[Path], grid: GridSpec, sample_lat: float
) -> tuple[np.ndarray, np.ndarray, list[dict[str, Any]]]:
    rgb = np.zeros((grid.height, grid.width, 3), dtype=np.uint8)
    alpha = np.zeros((grid.height, grid.width), dtype=np.uint8)
    reports = []
    for path in paths:
        with rasterio.open(path) as src:
            if src.crs is None:
                raise PrepareError(f"Imagery {path.name} has no CRS, so it cannot be aligned to the DEM.")
            if src.count < 3:
                raise PrepareError(f"Imagery {path.name} has {src.count} band(s); expected RGB.")
            native_m = native_spacing_m(src.crs, src.transform, sample_lat)
            src_col0 = int(round((grid.left - src.transform.c) / grid.spacing)) if grid.spacing else 0
            src_row0 = int(round((src.transform.f - grid.top) / grid.spacing)) if grid.spacing else 0
            covers = (
                src_col0 >= 0
                and src_row0 >= 0
                and src_col0 + grid.width <= src.width
                and src_row0 + grid.height <= src.height
            )
            if _aligned(src.transform, src.crs.to_string(), grid, native_m) and covers:
                window = Window(src_col0, src_row0, grid.width, grid.height)
                copied = src.read(indexes=(1, 2, 3), window=window)
                rgb[:] = np.moveaxis(copied, 0, -1)
                alpha[:] = 255
                method = "direct copy onto the elevation grid; pixel centers match"
            else:
                temp = np.full((3, grid.height, grid.width), np.nan, dtype=np.float32)
                coverage = np.zeros((grid.height, grid.width), dtype=np.uint8)
                reproject(
                    source=src.read(indexes=(1, 2, 3)).astype(np.float32),
                    destination=temp,
                    src_transform=src.transform,
                    src_crs=src.crs,
                    dst_transform=grid.affine_corner,
                    dst_crs=grid.crs,
                    dst_nodata=np.nan,
                    resampling=Resampling.bilinear,
                )
                ones = np.ones((1, src.height, src.width), dtype=np.uint8)
                reproject(
                    source=ones,
                    destination=coverage,
                    src_transform=src.transform,
                    src_crs=src.crs,
                    dst_transform=grid.affine_corner,
                    dst_crs=grid.crs,
                    src_nodata=0,
                    dst_nodata=0,
                    resampling=Resampling.nearest,
                )
                selected = coverage > 0
                painted = np.clip(np.moveaxis(temp, 0, -1), 0, 255)
                rgb[selected] = painted[selected].astype(np.uint8)
                alpha[selected] = 255
                method = "bilinear display resample onto the elevation grid; not an elevation source"
            reports.append(
                {
                    "path": str(path),
                    "name": path.name,
                    "crs": src.crs.to_string(),
                    "width": src.width,
                    "height": src.height,
                    "bounds": {
                        "left": src.bounds.left,
                        "bottom": src.bounds.bottom,
                        "right": src.bounds.right,
                        "top": src.bounds.top,
                    },
                    "method": method,
                    "sha256": sha256_file(path),
                }
            )
    return rgb, alpha, reports


def utm_to_wgs84_bounds(grid: GridSpec) -> dict[str, float]:
    corners = []
    for easting, northing in (
        (grid.left, grid.bottom),
        (grid.right, grid.bottom),
        (grid.right, grid.top),
        (grid.left, grid.top),
    ):
        corners.append(transform_xy(grid.crs, "EPSG:4326", easting, northing))
    lons = [point[0] for point in corners]
    lats = [point[1] for point in corners]
    return {"west": min(lons), "south": min(lats), "east": max(lons), "north": max(lats)}


def machine_info() -> dict[str, Any]:
    info: dict[str, Any] = {
        "python": platform.python_version(),
        "platform": platform.platform(),
        "machine": platform.machine(),
    }
    if sys.platform == "darwin":
        for key, name in (("cpu", "machdep.cpu.brand_string"), ("memory_bytes", "hw.memsize")):
            proc = subprocess.run(["sysctl", "-n", name], check=False, capture_output=True, text=True)
            if proc.returncode == 0:
                info[key] = proc.stdout.strip()
    return info


def prepare(root: Path, course_id: str) -> int:
    started = time.perf_counter()
    config = load_course(root, course_id)
    dem_dir = root / config["inputs"]["dem"]
    imagery_dir = root / config["inputs"]["imagery"]
    dem_paths = list_rasters(dem_dir)
    if not dem_paths:
        raise PrepareError(
            f"No GeoTIFF in {dem_dir}. Put a projected DEM there "
            f"(for Sand Ridge, the USGS 1 m tile) and run this again."
        )
    crs, bounds = aoi_bounds(config["aoi"])
    target = config["horizontal_crs"]
    aoi_target = bounds_to_crs(bounds, crs, target)
    sample_lat = bounds_to_crs(aoi_target, target, "EPSG:4326")
    sample_lat_deg = (sample_lat[1] + sample_lat[3]) / 2.0

    dem_boxes = []
    native_spacings = []
    for path in dem_paths:
        with rasterio.open(path) as src:
            if src.crs is None:
                raise PrepareError(f"{path.name} has no CRS.")
            native_spacings.append(native_spacing_m(src.crs, src.transform, sample_lat_deg))
            west, south, east, north = bounds_to_crs(
                (src.bounds.left, src.bounds.bottom, src.bounds.right, src.bounds.top),
                src.crs.to_string(),
                target,
            )
            dem_boxes.append(box(west, south, east, north))
    spacing = choose_spacing(native_spacings, config.get("output_spacing_m"))
    aoi_box = box(*aoi_target)
    dem_union = dem_boxes[0]
    for extra in dem_boxes[1:]:
        dem_union = dem_union.union(extra)
    intersection = aoi_box.intersection(dem_union)
    if intersection.is_empty:
        raise PrepareError("The course AOI does not intersect any local DEM.")
    coverage_ratio = float(intersection.area / aoi_box.area) if aoi_box.area else 0.0
    left, bottom, right, top = snap_inward(*intersection.bounds, spacing)
    grid = grid_from_edges(crs=target, left=left, bottom=bottom, right=right, top=top, spacing=spacing)
    elevation, valid, dem_reports = mosaic_dems(dem_paths, grid, sample_lat_deg)
    valid_fraction = float(valid.mean())
    if valid_fraction == 0:
        raise PrepareError("The clipped DEM is entirely nodata. The AOI is outside the real elevation coverage.")
    if valid.any():
        base = float(np.nanmin(elevation))
        elev_min = base
        elev_max = float(np.nanmax(elevation))
    else:
        raise PrepareError("No valid elevations.")

    imagery_paths = list_rasters(imagery_dir)
    if imagery_paths:
        rgb, alpha, imagery_reports = mosaic_imagery(imagery_paths, grid, sample_lat_deg)
    else:
        rgb = np.zeros((grid.height, grid.width, 3), dtype=np.uint8)
        alpha = np.zeros((grid.height, grid.width), dtype=np.uint8)
        imagery_reports = []
    texture_fraction = float((alpha > 0).mean())

    out_dir = root / "data" / "processed" / course_id
    out_dir.mkdir(parents=True, exist_ok=True)
    elevation_path = out_dir / "elevation.bin"
    mask_path = out_dir / "valid-mask.bin"
    terrain_path = out_dir / "terrain.tif"
    texture_path = out_dir / "texture.png"
    hillshade_path = out_dir / "hillshade.png"

    elevation.astype("<f4").tofile(elevation_path)
    valid.astype(np.uint8).tofile(mask_path)
    tif_values = elevation.copy()
    tif_values[~valid] = np.float32(TIF_NODATA)
    profile = {
        "driver": "GTiff",
        "height": grid.height,
        "width": grid.width,
        "count": 1,
        "dtype": "float32",
        "crs": target,
        "transform": grid.affine_corner,
        "nodata": TIF_NODATA,
        "compress": "deflate",
    }
    if grid.width >= 256 and grid.height >= 256:
        profile["tiled"] = True
        profile["blockxsize"] = 256
        profile["blockysize"] = 256
    with rasterio.open(terrain_path, "w", **profile) as dst:
        dst.write(tif_values, 1)
        dst.update_tags(
            vertical_datum=str(config.get("vertical_datum") or "unspecified"),
            vertical_units="meters",
        )

    rgba = np.dstack([rgb, alpha])
    Image.fromarray(rgba, mode="RGBA").save(texture_path, compress_level=3)
    hillshade_image(elevation, valid, grid.spacing, contour_interval_m=2.0).save(hillshade_path, compress_level=3)

    features_src = root / "courses" / course_id / "features.geojson"
    if features_src.is_file():
        shutil.copyfile(features_src, out_dir / "features.geojson")

    reference = []
    for rel in config["inputs"].get("reference") or []:
        for path in list_rasters(root / rel):
            with rasterio.open(path) as src:
                reference.append(
                    {
                        "path": str(path),
                        "name": path.name,
                        "role": "reference_not_used_for_elevation_or_texture",
                        "crs": src.crs.to_string() if src.crs else None,
                        "bounds": {
                            "left": src.bounds.left,
                            "bottom": src.bounds.bottom,
                            "right": src.bounds.right,
                            "top": src.bounds.top,
                        },
                        "width": src.width,
                        "height": src.height,
                        "sha256": sha256_file(path),
                    }
                )

    gaps = bool(valid_fraction < 1.0)
    coverage_complete = bool(coverage_ratio > 1.0 - 1e-9 and not gaps)
    affine = grid.affine_corner
    vertical = config.get("vertical_datum") or "unspecified"
    manifest = {
        "course_id": course_id,
        "course_name": config.get("name"),
        "verified_extent": bool(config["verified"]) and coverage_complete,
        "verification_note": config.get("verification_note"),
        "width": grid.width,
        "height": grid.height,
        "dtype": "float32",
        "endian": "little",
        "row_order": "north_to_south",
        "pixel_convention": "center",
        "origin_pixel_center_m": {"easting": grid.origin_center_x, "northing": grid.origin_center_y},
        "spacing_m": {"x_east": grid.spacing_x, "y_north": grid.spacing_y},
        "affine_pixel_corner": [affine.a, affine.b, affine.c, affine.d, affine.e, affine.f],
        "affine_note": "GDAL order (a, b, c, d, e, f). c and f are the upper-left corner of pixel (0, 0), half a pixel from origin_pixel_center_m.",
        "nodata_policy": {
            "elevation_bin": "NaN is nodata. NaN is not an elevation.",
            "valid_mask_bin": "uint8, 1 = valid, 0 = nodata, same shape and row order as elevation.bin",
            "terrain_tif": TIF_NODATA,
        },
        "bounds_projected": {"west": grid.left, "south": grid.bottom, "east": grid.right, "north": grid.top, "crs": target},
        "bounds_wgs84": utm_to_wgs84_bounds(grid),
        "wgs84_transform_note": (
            "EPSG:26917 (NAD83) to EPSG:4326 uses PROJ's null NAD83-to-WGS84 step on this machine. "
            "Click coordinates are that transformation, not an independent survey."
        ),
        "crs_horizontal": target,
        "vertical_datum": vertical,
        "vertical_units": "meters",
        "vertical_datum_note": config.get("vertical_datum_note"),
        "base_elevation_m": base,
        "local_frame": {
            "origin": "center of pixel row 0, column 0 (northwest pixel)",
            "x": "east, meters",
            "y": "up, meters above base_elevation_m",
            "z": "south, meters. z = -(northing - origin northing)",
        },
        "texture_uv": {
            "u": "(column + 0.5) / width, increasing east",
            "v_png": "(row + 0.5) / height from the top of the PNG, increasing south",
            "threejs": "The viewer keeps Texture.flipY true and sets mesh v = 1 - (row + 0.5) / height so the same pixel center is sampled.",
        },
        "native_resolution_m": native_spacings,
        "output_resolution_m": grid.spacing,
        "resampled_elevation": any("bilinear" in item["method"] for item in dem_reports),
        "render_spacing_m": float(config.get("render_spacing_m") or 3.0),
        "valid_fraction": valid_fraction,
        "texture_coverage_fraction": texture_fraction,
        "coverage_complete": coverage_complete,
        "aoi_coverage_ratio": coverage_ratio,
        "elevation_min_m": elev_min,
        "elevation_max_m": elev_max,
        "sources": {"dem": dem_reports, "imagery": imagery_reports, "reference": reference},
        "files": {
            "elevation_bin": elevation_path.name,
            "valid_mask_bin": mask_path.name,
            "terrain_tif": terrain_path.name,
            "texture_png": texture_path.name,
            "hillshade_png": hillshade_path.name,
        },
        "created_utc": datetime.now(timezone.utc).isoformat(),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    elapsed = time.perf_counter() - started
    qa = {
        "course_id": course_id,
        "elapsed_seconds": round(elapsed, 2),
        "machine": machine_info(),
        "bounds_projected": manifest["bounds_projected"],
        "bounds_wgs84": manifest["bounds_wgs84"],
        "valid_fraction": valid_fraction,
        "gap_pixels": int((~valid).sum()),
        "elevation_min_m": elev_min,
        "elevation_max_m": elev_max,
        "native_resolution_m": native_spacings,
        "output_resolution_m": grid.spacing,
        "width": grid.width,
        "height": grid.height,
        "texture_coverage_fraction": texture_fraction,
        "coverage_complete": coverage_complete,
        "aoi_coverage_ratio": coverage_ratio,
        "resampled_elevation": manifest["resampled_elevation"],
        "dem_methods": [item["method"] for item in dem_reports],
        "verified_extent": manifest["verified_extent"],
        "slope_rise_over_run": slope_summary(elevation, valid, grid.spacing),
    }
    (out_dir / "qa.json").write_text(json.dumps(qa, indent=2))
    print(
        f"{course_id}: {grid.width} x {grid.height} at {grid.spacing} m, "
        f"elevation {elev_min:.2f} to {elev_max:.2f} m, "
        f"valid {valid_fraction:.4f}, texture {texture_fraction:.4f}, {elapsed:.1f}s"
    )
    print(f"Wrote {out_dir}")
    if not coverage_complete:
        print(
            "Coverage is incomplete: the AOI is not fully inside the DEM, or the grid contains nodata. "
            f"valid fraction {valid_fraction:.4f}, AOI coverage {coverage_ratio:.4f}. Exit 2.",
            file=sys.stderr,
        )
        return 2
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Prepare a course terrain package from local rasters.")
    parser.add_argument("--course", required=True)
    args = parser.parse_args(argv)
    try:
        return prepare(find_root(), args.course)
    except (ConfigError, PrepareError, ValueError) as exc:
        print(exc, file=sys.stderr)
        code = exc.code if isinstance(exc, PrepareError) else 1
        return code


if __name__ == "__main__":
    raise SystemExit(main())
