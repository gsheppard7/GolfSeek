"""T83 — Horn slope and elevation at the tee start on the analysis grid."""

from __future__ import annotations

import numpy as np
import pytest

from golfseek.grid import grid_from_edges
from golfseek.lie import lie_at
from golfseek.tee_shot_carry import choose_tee_shot_rest_along_green_aim, validate_tee_shot_record
from tests.test_tee_shot_carry import _flat_hole_doc

CRS = "EPSG:26917"
VERTICAL_DATUM = "NAVD88 (test label)"


def _sloped_grid(*, rise_per_m_east: float):
    grid = grid_from_edges(
        crs=CRS,
        left=0.0,
        bottom=0.0,
        right=280.0,
        top=30.0,
        spacing=1.0,
    )
    elevation = np.zeros((grid.height, grid.width), dtype=np.float64)
    for row in range(grid.height):
        for col in range(grid.width):
            easting = grid.origin_center_x + col * grid.spacing
            elevation[row, col] = 100.0 + rise_per_m_east * easting
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid


def test_tee_shot_start_records_slope_on_sloped_grid():
    doc = _flat_hole_doc()
    grid, elevation, valid = _sloped_grid(rise_per_m_east=0.12)
    record = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=100.0,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
        vertical_datum=VERTICAL_DATUM,
    )
    assert record is not None
    start_e = float(record["start"]["easting"])
    start_n = float(record["start"]["northing"])
    expected = lie_at(
        elevation,
        valid,
        grid,
        start_e,
        start_n,
        vertical_datum=VERTICAL_DATUM,
        surface_class="tee",
    )
    assert record["start"]["elevation_m"] == pytest.approx(expected["elevation_m"])
    assert record["start"]["vertical_datum"] == VERTICAL_DATUM
    assert record["start"]["slope"] == expected["slope"]
    assert record["start"]["slope"]["dz_deast"] == pytest.approx(0.12, abs=0.02)
    validate_tee_shot_record(record)


def test_tee_shot_skipped_when_tee_sample_is_nodata():
    doc = _flat_hole_doc()
    grid, elevation, valid = _sloped_grid(rise_per_m_east=0.0)
    from golfseek.features_holes import tee_first_shot_start

    start = tee_first_shot_start(doc, 1, horizontal_crs=CRS, geometry_crs=CRS)
    assert start is not None
    tee_e, tee_n = start
    col_f, row_f = grid.column_row(tee_e, tee_n)
    row = int(round(row_f))
    col = int(round(col_f))
    valid[row, col] = False
    elevation[row, col] = np.nan

    record = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=100.0,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
        vertical_datum=VERTICAL_DATUM,
    )
    assert record is None