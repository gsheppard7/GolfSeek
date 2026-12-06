"""Prepare a tiny synthetic course. These rasters are test-only fixtures."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest
import rasterio
from PIL import Image
from rasterio.transform import from_origin

from golfseek.grid import grid_from_edges
from golfseek.prepare import PrepareError, prepare
from golfseek.sample import sample_height


def _write_course(root: Path, elevation: np.ndarray, color: np.ndarray, *, output_spacing=None, nodata=-999999.0) -> None:
    course = root / "courses" / "fixture"
    dem_dir = root / "data" / "raw" / "fixture" / "dem"
    imagery_dir = root / "data" / "raw" / "fixture" / "imagery"
    course.mkdir(parents=True)
    dem_dir.mkdir(parents=True)
    imagery_dir.mkdir(parents=True)
    (root / "pyproject.toml").write_text("[project]\nname='golfseek'\n")
    height, width = elevation.shape
    # Source extends one pixel past the AOI on every side. AOI is [10, 30] x [10, 30].
    transform = from_origin(9, 31, 1, 1)
    profile = {
        "driver": "GTiff",
        "height": height,
        "width": width,
        "count": 1,
        "dtype": "float32",
        "crs": "EPSG:26917",
        "transform": transform,
        "nodata": nodata,
    }
    with rasterio.open(dem_dir / "fixture-dem.tif", "w", **profile) as dst:
        dst.write(elevation.astype(np.float32), 1)
    bands = np.moveaxis(color, -1, 0)
    profile_rgb = dict(profile)
    profile_rgb.pop("nodata")
    profile_rgb["count"] = 3
    profile_rgb["dtype"] = "uint8"
    with rasterio.open(imagery_dir / "fixture-image.tif", "w", **profile_rgb) as dst:
        dst.write(bands)
    config = {
        "id": "fixture",
        "name": "Synthetic fixture",
        "verified": False,
        "verification_note": "test-only synthetic terrain, not Sand Ridge",
        "aoi": {"type": "bbox", "crs": "EPSG:26917", "west": 10, "south": 10, "east": 30, "north": 30},
        "horizontal_crs": "EPSG:26917",
        "render_spacing_m": 3,
        "inputs": {
            "dem": "data/raw/fixture/dem",
            "imagery": "data/raw/fixture/imagery",
            "reference": [],
        },
    }
    if output_spacing is not None:
        config["output_spacing_m"] = output_spacing
    (course / "config.json").write_text(json.dumps(config))


def _synthetic_arrays():
    # 22 x 22 source covering easting 9..31, northing 9..31.
    height, width = 22, 22
    elevation = np.zeros((height, width), dtype=np.float32)
    color = np.zeros((height, width, 3), dtype=np.uint8)
    for row in range(height):
        for col in range(width):
            easting = 9.5 + col
            northing = 30.5 - row
            elevation[row, col] = 200 + easting + 0.25 * northing
            color[row, col] = (col * 10, row * 10, 40)
    return elevation, color


def test_prepare_slope_summary_matches_synthetic_plane(tmp_path: Path):
    """Plane z = 200 + easting + 0.25 * northing → known rise over run on the 1 m grid."""
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    assert prepare(tmp_path, "fixture") == 0
    qa = json.loads((tmp_path / "data" / "processed" / "fixture" / "qa.json").read_text())
    slope = qa["slope_rise_over_run"]
    expected = math.sqrt(1.0**2 + 0.25**2)
    tolerance = 0.002
    assert slope["min"] == pytest.approx(expected, abs=tolerance)
    assert slope["max"] == pytest.approx(expected, abs=tolerance)
    assert slope["percentile_95"] == pytest.approx(expected, abs=tolerance)
    assert slope["sample_cells"] == 18 * 18
    assert "ruts" in slope["note"]


def test_prepare_axis_binary_and_image_alignment(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    assert prepare(tmp_path, "fixture") == 0
    out = tmp_path / "data" / "processed" / "fixture"
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["width"] == 20
    assert manifest["height"] == 20
    assert manifest["verified_extent"] is False
    assert manifest["resampled_elevation"] is False
    assert manifest["output_resolution_m"] == 1
    assert "direct window read" in manifest["sources"]["dem"][0]["method"]
    assert "direct copy" in manifest["sources"]["imagery"][0]["method"]
    raw = np.fromfile(out / "elevation.bin", dtype="<f4").reshape(20, 20)
    mask = np.fromfile(out / "valid-mask.bin", dtype=np.uint8).reshape(20, 20)
    assert raw.nbytes == 20 * 20 * 4
    assert mask.sum() == 400
    grid = grid_from_edges(crs="EPSG:26917", left=10, bottom=10, right=30, top=30, spacing=1)
    # Northern row is the larger northing, so the smaller row index.
    north_value = 200 + grid.origin_center_x + 0.25 * grid.origin_center_y
    assert raw[0, 0] == pytest.approx(north_value)
    assert raw[0, 0] > raw[-1, 0]
    sample = sample_height(raw, mask.astype(bool), grid, *grid.center(4, 7))
    expected = 200 + grid.center(4, 7)[0] + 0.25 * grid.center(4, 7)[1]
    assert sample == pytest.approx(expected)
    image = np.array(Image.open(out / "texture.png"))
    # Source column of output column 0 is the AOI's west pixel.
    # Source origin col of easting 9, output left edge 10, so source col 1 is output col 0.
    assert tuple(image[0, 0, :3]) == (10, 10, 40)
    assert tuple(image[7, 4, :3]) == (50, 80, 40)
    assert image.shape[2] == 4
    assert manifest["origin_pixel_center_m"]["easting"] == pytest.approx(10.5)
    assert manifest["bounds_wgs84"]["west"] < manifest["bounds_wgs84"]["east"]
    assert not (out / "features.geojson").is_file()


def test_prepare_copies_features_geojson_when_present(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    feature_doc = {"type": "FeatureCollection", "features": []}
    (tmp_path / "courses" / "fixture" / "features.geojson").write_text(json.dumps(feature_doc))
    assert prepare(tmp_path, "fixture") == 0
    out = tmp_path / "data" / "processed" / "fixture"
    copied = json.loads((out / "features.geojson").read_text())
    assert copied == feature_doc


def test_prepare_nodata_exits_with_gaps(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    elevation[5, 5] = -999999
    _write_course(tmp_path, elevation, color)
    assert prepare(tmp_path, "fixture") == 2
    mask = np.fromfile(tmp_path / "data" / "processed" / "fixture" / "valid-mask.bin", dtype=np.uint8)
    assert mask.min() == 0
    qa = json.loads((tmp_path / "data" / "processed" / "fixture" / "qa.json").read_text())
    assert qa["gap_pixels"] == 1
    assert qa["coverage_complete"] is False


def test_prepare_refuses_to_upsample(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color, output_spacing=0.25)
    with pytest.raises(PrepareError, match="Refusing"):
        prepare(tmp_path, "fixture")


def test_missing_dem_is_a_clear_error(tmp_path: Path):
    course = tmp_path / "courses" / "empty"
    course.mkdir(parents=True)
    (tmp_path / "pyproject.toml").write_text("[project]\nname='golfseek'\n")
    (tmp_path / "data" / "raw" / "empty" / "dem").mkdir(parents=True)
    (tmp_path / "data" / "raw" / "empty" / "imagery").mkdir(parents=True)
    (course / "config.json").write_text(
        json.dumps(
            {
                "id": "empty",
                "verified": False,
                "aoi": {"crs": "EPSG:4326", "west": -81.2, "south": 41.5, "east": -81.1, "north": 41.6},
                "horizontal_crs": "EPSG:26917",
                "inputs": {"dem": "data/raw/empty/dem", "imagery": "data/raw/empty/imagery"},
            }
        )
    )
    with pytest.raises(PrepareError, match="No GeoTIFF"):
        prepare(tmp_path, "empty")
