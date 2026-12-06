"""Slope QA diagnostics on synthetic grids (test-only)."""

from __future__ import annotations

import numpy as np
import pytest

from golfseek.shade import slope_rise_over_run, slope_summary


def test_slope_summary_excludes_nodata_neighbors():
    elevation = np.arange(100, dtype=np.float64).reshape(10, 10)
    valid = np.ones((10, 10), dtype=bool)
    valid[5, 5] = False
    summary = slope_summary(elevation, valid, spacing_m=1.0)
    rise = slope_rise_over_run(elevation, valid, spacing_m=1.0)
    assert np.isnan(rise[5, 5])
    assert np.isnan(rise[5, 4])
    assert summary["sample_cells"] < 100
    assert summary["max"] >= summary["min"]


def test_flat_plane_zero_slope():
    elevation = np.full((10, 10), 100.0, dtype=np.float64)
    valid = np.ones((10, 10), dtype=bool)
    summary = slope_summary(elevation, valid, spacing_m=1.0)
    assert summary["min"] == pytest.approx(0.0, abs=1e-9)
    assert summary["max"] == pytest.approx(0.0, abs=1e-9)
    assert summary["percentile_95"] == pytest.approx(0.0, abs=1e-9)


def test_tilted_plane_known_rise_over_run():
    # z increases 0.5 m per meter east; constant along rows (south).
    cols = 0.5 * np.arange(12, dtype=np.float64)
    elevation = np.tile(cols, (12, 1))
    valid = np.ones_like(elevation, dtype=bool)
    summary = slope_summary(elevation, valid, spacing_m=1.0)
    assert summary["min"] == pytest.approx(0.5, abs=0.002)
    assert summary["max"] == pytest.approx(0.5, abs=0.002)
    assert summary["percentile_95"] == pytest.approx(0.5, abs=0.002)