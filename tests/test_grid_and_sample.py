"""Grid, sampling, and unit tests that do not need a course raster."""

from __future__ import annotations

import math

import numpy as np
import pytest
from pyproj import Transformer

from golfseek.crsutil import meters_to_feet, meters_to_yards, yards_to_meters
from golfseek.grid import grid_from_edges
from golfseek.sample import bilinear, local_xyz, sample_height
from golfseek.shade import hillshade


def test_pixel_center_is_half_a_cell_inside_the_corner():
    grid = grid_from_edges(crs="EPSG:26917", left=100.0, bottom=200.0, right=110.0, top=216.0, spacing=2.0)
    assert grid.width == 5
    assert grid.height == 8
    assert grid.origin_center_x == pytest.approx(101.0)
    assert grid.origin_center_y == pytest.approx(215.0)
    easting, northing = grid.center(0, 0)
    assert (easting, northing) == pytest.approx((101.0, 215.0))
    # GDAL's affine corner is half a pixel northwest of that center.
    affine = grid.affine_corner
    assert (affine.c, affine.f) == pytest.approx((100.0, 216.0))
    assert affine.e < 0


def test_rows_run_south_and_local_z_is_south():
    grid = grid_from_edges(crs="EPSG:26917", left=0.0, bottom=0.0, right=10.0, top=10.0, spacing=1.0)
    north_row = grid.center(0, 0)[1]
    south_row = grid.center(0, 1)[1]
    assert south_row < north_row
    east = grid.center(1, 0)[0]
    assert east > grid.center(0, 0)[0]
    x, z = grid.local_xz(*grid.center(3, 4))
    assert x == pytest.approx(3.0)
    assert z == pytest.approx(4.0)
    # A point north of the northwest pixel has negative Z.
    x_north, z_north = grid.local_xz(grid.origin_center_x, grid.origin_center_y + 5)
    assert z_north == pytest.approx(-5.0)
    assert x_north == pytest.approx(0.0)


def test_local_y_is_height_above_base():
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=4, top=4, spacing=1)
    x, y, z = local_xyz(grid, grid.origin_center_x, grid.origin_center_y, 350.0, 340.0)
    assert (x, y, z) == pytest.approx((0.0, 10.0, 0.0))


def test_international_yard_and_foot():
    assert yards_to_meters(1) == pytest.approx(0.9144)
    assert meters_to_yards(0.9144) == pytest.approx(1.0)
    assert meters_to_feet(0.3048) == pytest.approx(1.0)
    assert meters_to_yards(100) == pytest.approx(100 / 0.9144)


def test_crs_round_trip_and_known_clubhouse_neighborhood():
    forward = Transformer.from_crs("EPSG:26917", "EPSG:4326", always_xy=True)
    backward = Transformer.from_crs("EPSG:4326", "EPSG:26917", always_xy=True)
    easting, northing = 482899.343, 4598170.190
    lon, lat = forward.transform(easting, northing)
    back_e, back_n = backward.transform(lon, lat)
    assert back_e == pytest.approx(easting, abs=1e-6)
    assert back_n == pytest.approx(northing, abs=1e-6)
    # Same point computed directly, so the test pins the pipeline rather than a guess.
    direct = backward.transform(-81.205, 41.535)
    assert direct[0] == pytest.approx(482899.343, abs=0.01)
    assert direct[1] == pytest.approx(4598170.190, abs=0.01)
    assert lon == pytest.approx(-81.205, abs=1e-5)
    assert lat == pytest.approx(41.535, abs=1e-5)


def _plane():
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=6, top=5, spacing=1)
    rows = np.arange(grid.height)[:, None]
    cols = np.arange(grid.width)[None, :]
    elevation = (100 + 2.0 * cols + 3.0 * rows).astype(np.float32)
    valid = np.ones(elevation.shape, dtype=bool)
    return grid, elevation, valid


def test_flat_and_sloped_samples():
    grid, elevation, valid = _plane()
    flat = np.full_like(elevation, 42.0)
    assert sample_height(flat, valid, grid, *grid.center(2, 2)) == pytest.approx(42.0)
    assert sample_height(elevation, valid, grid, *grid.center(2, 4)) == pytest.approx(100 + 4 + 12)
    # Halfway between column 2 and 3 on row 4: 116 and 118.
    easting, northing = grid.center(2.5, 4)
    assert sample_height(elevation, valid, grid, easting, northing) == pytest.approx(117.0)


def test_nodata_is_not_interpolated():
    grid, elevation, valid = _plane()
    valid[1, 1] = False
    assert sample_height(elevation, valid, grid, *grid.center(1, 1)) is None
    assert bilinear(elevation, valid, 1.2, 1.2) is None
    assert sample_height(elevation, valid, grid, *grid.center(4, 3)) == pytest.approx(float(elevation[3, 4]))
    assert sample_height(elevation, valid, grid, -10, -10) is None


def test_hillshade_faces_the_light():
    # Elevation increases east, so the surface faces west. Light from the west
    # (azimuth 270) should be brighter than light from the east (azimuth 90).
    elevation = np.tile(np.arange(12, dtype=np.float64), (12, 1))
    valid = np.ones_like(elevation, dtype=bool)
    from_west = hillshade(elevation, valid, spacing_m=1, azimuth_deg=270, altitude_deg=45)
    from_east = hillshade(elevation, valid, spacing_m=1, azimuth_deg=90, altitude_deg=45)
    assert from_west[5, 5] > from_east[5, 5]


def test_binary_dtype_contract():
    values = np.arange(12, dtype=np.float32).reshape(3, 4)
    raw = values.astype("<f4").tobytes()
    assert len(raw) == 3 * 4 * 4
    restored = np.frombuffer(raw, dtype="<f4").reshape(3, 4)
    assert restored[0, 0] == pytest.approx(0)
    assert restored[2, 3] == pytest.approx(11)
    assert math.isnan(np.float32("nan"))
