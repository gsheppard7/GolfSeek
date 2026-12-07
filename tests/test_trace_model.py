"""Manual-trace color model: separable colors stay separable, and GeoPackage headers parse."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import numpy as np
from shapely.geometry import box

from golfseek.trace_model import (
    _compactness,
    _follow,
    _round_bunker,
    _rough_collar,
    color_features,
    cover_hole,
    fit_diag_gaussian,
    gpkg_wkb,
    load_manual_polygons,
    predict_labels,
    sample_features,
)

ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / "courses" / "sand-ridge" / "features-manual.gpkg"


def test_gpkg_header_strips_to_wkb():
    payload = b"GP" + bytes([0, 0]) + (4326).to_bytes(4, "little") + b"wkb-bytes"
    assert gpkg_wkb(payload) == b"wkb-bytes"


def test_distinct_colors_are_recovered():
    rgb = np.zeros((20, 30, 3), dtype=np.float32)
    rgb[:, :10] = (90, 170, 70)
    rgb[:, 10:20] = (40, 90, 35)
    rgb[:, 20:] = (210, 190, 130)
    features = color_features(rgb)
    labels = np.zeros((20, 30), dtype=np.uint8)
    labels[:, :10] = 1
    labels[:, 10:20] = 2
    labels[:, 20:] = 3
    classes = ("fairway", "rough", "bunker")
    samples = sample_features(features, labels, classes)
    model = fit_diag_gaussian(samples, trained_holes=(1,))
    predicted = predict_labels(features, model)
    codes = {name: index + 1 for index, name in enumerate(model.classes)}
    assert (predicted[:, :10] == codes["fairway"]).mean() > 0.95
    assert (predicted[:, 10:20] == codes["rough"]).mean() > 0.95
    assert (predicted[:, 20:] == codes["bunker"]).mean() > 0.95


def test_cover_hole_fills_the_outline_without_gaps():
    footprint = box(0, 0, 10, 10)
    parts = [("bunker", box(1, 1, 3, 3)), ("fairway", box(3, 2, 8, 8))]
    covered = cover_hole(footprint, parts, min_area={"bunker": 1.0, "fairway": 1.0})
    by_class = {name: geom for name, geom in covered}
    assert set(by_class) == {"bunker", "fairway", "rough"}
    assert abs(sum(geom.area for geom in by_class.values()) - footprint.area) < 1e-6
    assert by_class["bunker"].intersection(by_class["fairway"]).area < 1e-6
    assert by_class["fairway"].intersection(by_class["rough"]).area < 1e-6
    assert by_class["bunker"].intersection(by_class["rough"]).area < 1e-6
    assert by_class["rough"].within(footprint.buffer(1e-6))


def test_tee_keeps_its_edge_when_fairway_is_placed_later():
    footprint = box(0, 0, 20, 20)
    tee = box(0, 0, 4, 4)
    fairway = box(0, 0, 20, 12)
    covered = cover_hole(
        footprint,
        [("tee", tee), ("fairway", fairway)],
        min_area={"tee": 1.0, "fairway": 1.0},
    )
    by_class = {name: geom for name, geom in covered}
    assert abs(by_class["tee"].area - tee.area) < 1e-6
    assert by_class["tee"].intersection(by_class["fairway"]).area < 1e-6
    assert by_class["fairway"].intersection(by_class["rough"]).area < 1e-6
    assert abs(sum(geom.area for geom in by_class.values()) - footprint.area) < 1e-6


def test_bunker_corners_round_off_a_square():
    square = box(0, 0, 10, 10)
    rounded = _round_bunker(square)
    assert rounded is not None
    assert _compactness(rounded) > _compactness(square)


def test_rough_collar_is_wider_and_keeps_the_hole():
    hole = box(0, 0, 80, 20)
    neighbor = box(200, 200, 240, 220)
    collar = _rough_collar(hole, [neighbor], margin=8)
    assert hole.difference(collar).area < 1.0
    assert collar.area > hole.area + 100


def test_follow_adds_vertices_along_a_long_edge():
    corridor = box(0, 0, 40, 8)
    followed = _follow(corridor, 2.0)
    assert followed is not None
    assert len(followed.exterior.coords) > len(corridor.exterior.coords) + 8


def test_manual_layer_has_holes_1_through_3():
    if not MANUAL.is_file():
        return
    polygons = load_manual_polygons(MANUAL)
    holes = {item["hole"] for item in polygons}
    classes = {item["class"] for item in polygons}
    assert {1, 2, 3} <= holes
    assert {"tee", "green", "fairway", "rough", "bunker"} <= classes
    connection = sqlite3.connect(f"file:{MANUAL}?mode=ro", uri=True)
    try:
        count = connection.execute('SELECT count(*) FROM "features-manual"').fetchone()[0]
    finally:
        connection.close()
    assert count == len(polygons)
