"""Synthetic test-only green in projected metres."""

from types import SimpleNamespace
import json
import numpy as np
import pytest
from shapely import box
from golfseek.grid import GridSpec
from golfseek.green_analysis import Green
from golfseek.shot_api import _local, _ground


def terrain(gx=0.0, gz=0.0):
    z, x = np.indices((25, 25))
    return SimpleNamespace(
        grid=GridSpec("EPSG:26917", 25, 25, 100, 200, 1, -1),
        elevation=80.0 + gx * x + gz * z,
        valid=np.ones(x.shape, bool),
        base=80.0,
        greens={1: box(100, 176, 124, 200)},
        course_id="test",
        resolve=lambda x, z: "green",
    )


def test_rows_contours_roundtrip():
    rt = terrain(0.01, -0.02)
    model = Green(rt, 1)
    assert _ground(rt, *_local(rt, 105, 193)) == (105, 193)
    assert _local(rt, 105, 193) == (5, 7)
    assert model.sample(5, 7) == pytest.approx([79.91, 0.01, -0.02, 0])
    doc = model.coverage()
    json.dumps(doc, allow_nan=False)
    assert doc["valid_area_m2"] == 22**2
    assert doc["contours"]
    for level, a, b in doc["contours"]:
        for x, z in (a, b):
            assert 80 + 0.01 * x - 0.02 * z == pytest.approx(level)


def test_noise_and_holes():
    rt = terrain()
    rt.elevation[6, 6] += 1
    rt.elevation[15, 15] = np.nan
    rt.greens[1] = rt.greens[1].difference(box(108.2, 191.3, 108.4, 191.5))
    g = Green(rt, 1)
    assert g.sample(6, 6) is g.sample(15, 15) is g.sample(8.1, 8.1) is None
    assert g.info["noisy_samples"] > 0
    assert not g.segment(3, 6, 12, 6)
    assert g.sample(0, 5) is None
    rt.valid[:] = False
    assert Green(rt, 1).reason == "insufficient_coverage"
    assert Green(rt, 2).reason == "missing_polygon"


@pytest.mark.parametrize("course", ["sand-ridge", "mayfield"])
def test_course_coverage_when_prepared(course):
    from pathlib import Path
    from scripts.green_coverage import audit

    root = Path(__file__).resolve().parents[1]
    audit(root, root / "courses" / course)
    if not (root / "data" / "processed" / course / "manifest.json").is_file():
        pytest.skip("No prepared package in checkout")
    if course == "sand-ridge":
        from golfseek.play_server import CourseRuntime

        runtime = CourseRuntime(root, course)
        for hole in range(1, 19):
            g = Green(runtime, hole)
            assert g.poly is not None
            assert 0 <= g.info["valid_area_m2"] <= g.poly.area + 1e-6
            json.dumps(g.coverage(), allow_nan=False)
