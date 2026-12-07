"""T21 — numbered playing corridors and rough-to-fairway relabel."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.features_holes import (
    MissingNumberedCorridorsError,
    missing_numbered_corridors,
    numbered_corridor_holes,
    parse_hole_number,
    relabel_numbered_rough_to_fairway,
    require_numbered_corridors,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "numbered_corridors_t21.json"
ROOT = Path(__file__).resolve().parents[1]
SAND_RIDGE = ROOT / "courses" / "sand-ridge" / "features.geojson"
CONFIG = ROOT / "courses" / "sand-ridge" / "config.json"


def _load(path: Path) -> dict:
    return json.loads(path.read_text())


def test_fixture_numbered_rough_becomes_fairway():
    doc = _load(FIXTURE)
    assert missing_numbered_corridors(doc) == list(range(3, 19))

    out, n = relabel_numbered_rough_to_fairway(doc)
    assert n == 1
    props = [f["properties"] for f in out["features"]]
    assert props[0]["class"] == "fairway" and props[0]["hole"] == 1
    assert props[1]["class"] == "rough" and props[1]["hole"] is None
    assert props[2]["class"] == "bunker"
    assert props[3]["class"] == "fairway" and props[3]["hole"] == "2"


def test_missing_hole_numbers_fail_check():
    doc = _load(FIXTURE)
    with pytest.raises(MissingNumberedCorridorsError) as exc:
        require_numbered_corridors(doc)
    assert exc.value.missing == list(range(3, 19))


def test_sand_ridge_numbered_corridors_are_fairway_after_t21():
    if not SAND_RIDGE.is_file():
        pytest.skip("courses/sand-ridge/features.geojson not present")
    doc = _load(SAND_RIDGE)
    assert numbered_corridor_holes(doc) == set(range(1, 19))
    fairway_holes = set()
    for f in doc["features"]:
        props = f.get("properties") or {}
        if props.get("class") != "fairway":
            continue
        hole = parse_hole_number(props.get("hole"))
        if hole is not None:
            fairway_holes.add(hole)
    assert fairway_holes == set(range(1, 19))


def test_sand_ridge_config_still_unverified():
    config = _load(CONFIG)
    assert config.get("verified") is False