"""Python side of the shared sampling parity fixture (T08)."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from golfseek.grid import GridSpec
from golfseek.sample import bilinear, sample_height

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "sampling_parity.json"


def _load():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    g = data["grid"]
    width = g["width"]
    height = g["height"]
    elevation = np.array(data["elevation_m"], dtype=np.float32).reshape(height, width)
    valid = np.array(data["valid"], dtype=bool).reshape(height, width)
    grid = GridSpec(
        crs=g["crs"],
        width=width,
        height=height,
        origin_center_x=g["origin_pixel_center_m"]["easting"],
        origin_center_y=g["origin_pixel_center_m"]["northing"],
        spacing_x=g["spacing_m"]["x_east"],
        spacing_y=g["spacing_m"]["y_north"],
    )
    return data, grid, elevation, valid


def test_sampling_parity_fixture_matches_sample_height():
    data, grid, elevation, valid = _load()
    assert data["label"].startswith("test-only")
    for case in data["cases"]:
        expected = case["expected_m"]
        if "easting_m" in case:
            got = sample_height(elevation, valid, grid, case["easting_m"], case["northing_m"])
        elif "col" in case:
            got = bilinear(elevation, valid, case["col"], case["row"])
        else:
            continue
        if expected is None:
            assert got is None, case["id"]
        else:
            assert got == pytest.approx(expected), case["id"]


def test_viewer_local_frame_case_projects_to_cell_center():
    """The viewer case is checked in TypeScript; pin the easting/northing here."""
    _, grid, elevation, valid = _load()
    easting = grid.origin_center_x + 2.0
    northing = grid.origin_center_y + 2.0 * grid.spacing_y
    assert sample_height(elevation, valid, grid, easting, northing) == pytest.approx(110.0)