"""Publish prepared terrain into a viewer public directory (fixture only)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from golfseek.publish import OPTIONAL_NAMES, REQUIRED_NAMES, PublishError, publish, publish_names
from golfseek.prepare import prepare
from tests.test_prepare import _synthetic_arrays, _write_course

ROOT = Path(__file__).resolve().parents[1]


def test_publish_names_includes_optional_features(tmp_path: Path):
    processed = tmp_path / "processed" / "fixture"
    processed.mkdir(parents=True)
    for name in REQUIRED_NAMES:
        (processed / name).write_bytes(b"x")
    assert publish_names(processed) == list(REQUIRED_NAMES)
    (processed / "features.geojson").write_text("{}")
    assert publish_names(processed) == list(REQUIRED_NAMES) + ["features.geojson"]


def test_publish_playing_features_replaces_viewer_copy(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    course = tmp_path / "courses" / "fixture"
    config = json.loads((course / "config.json").read_text())
    config["playing_features"] = "trace-model-draft.geojson"
    (course / "config.json").write_text(json.dumps(config))
    computer = {"type": "FeatureCollection", "features": [{"properties": {"class": "computer"}}]}
    playing = {"type": "FeatureCollection", "features": [{"properties": {"class": "playing"}}]}
    (course / "features.geojson").write_text(json.dumps(computer))
    (course / "trace-model-draft.geojson").write_text(json.dumps(playing))
    (course / "bag.json").write_text(json.dumps({"clubs": [], "verified": False}))
    assert prepare(tmp_path, "fixture") == 0
    (tmp_path / "data" / "processed" / "fixture" / "discovery.json").write_text("{}")
    viewer_courses = tmp_path / "viewer" / "public" / "courses"
    publish(tmp_path, "fixture", use_copy=True, viewer_root=viewer_courses)
    published = json.loads((viewer_courses / "fixture" / "features.geojson").read_text())
    assert published["features"][0]["properties"]["class"] == "playing"
    assert json.loads((course / "features.geojson").read_text())["features"][0]["properties"]["class"] == "computer"
    source = json.loads((viewer_courses / "fixture" / "features-source.json").read_text())
    assert source["verified"] is False
    assert source["source"].endswith("trace-model-draft.geojson")
    assert (viewer_courses / "fixture" / "bag.json").is_file()


def test_publish_playing_features_replaces_viewer_symlink(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    course = tmp_path / "courses" / "fixture"
    config = json.loads((course / "config.json").read_text())
    config["playing_features"] = "features-manual.geojson"
    (course / "config.json").write_text(json.dumps(config))
    computer = {"type": "FeatureCollection", "features": [{"properties": {"class": "computer"}}]}
    playing = {"type": "FeatureCollection", "features": [{"properties": {"class": "playing"}}]}
    (course / "features.geojson").write_text(json.dumps(computer))
    (course / "features-manual.geojson").write_text(json.dumps(playing))
    assert prepare(tmp_path, "fixture") == 0
    processed = tmp_path / "data" / "processed" / "fixture"
    (processed / "discovery.json").write_text("{}")
    viewer_courses = tmp_path / "viewer" / "public" / "courses"
    publish(tmp_path, "fixture", use_copy=False, viewer_root=viewer_courses)
    viewer_features = viewer_courses / "fixture" / "features.geojson"
    assert viewer_features.is_file()
    assert not viewer_features.is_symlink()
    assert viewer_features.read_bytes() == (course / "features-manual.geojson").read_bytes()
    assert (processed / "features.geojson").read_bytes() == (course / "features.geojson").read_bytes()


def test_sand_ridge_viewer_features_match_hand_map():
    """T73: viewer overlay is the hand map; processed and course files stay the computer map."""
    config = json.loads((ROOT / "courses" / "sand-ridge" / "config.json").read_text())
    assert config["playing_features"] == "features-manual.geojson"
    assert config["verified"] is False

    manual = ROOT / "courses" / "sand-ridge" / "features-manual.geojson"
    computer = ROOT / "courses" / "sand-ridge" / "features.geojson"
    processed = ROOT / "data" / "processed" / "sand-ridge" / "features.geojson"
    viewer = ROOT / "viewer" / "public" / "courses" / "sand-ridge" / "features.geojson"
    source = ROOT / "viewer" / "public" / "courses" / "sand-ridge" / "features-source.json"
    assert manual.is_file() and computer.is_file() and processed.is_file()
    assert viewer.is_file(), "run: python -m golfseek.publish --course sand-ridge"
    assert not viewer.is_symlink()
    assert viewer.read_bytes() == manual.read_bytes()
    assert processed.read_bytes() == computer.read_bytes()
    doc = json.loads(source.read_text())
    assert doc["verified"] is False
    assert doc["source"] == "courses/sand-ridge/features-manual.geojson"


def test_sand_ridge_computer_map_beside_hand_map():
    """T88: playing map is the hand export; computer map and draft remain separate files."""
    config = json.loads((ROOT / "courses" / "sand-ridge" / "config.json").read_text())
    assert config["playing_features"] == "features-manual.geojson"
    assert config["verified"] is False

    course_dir = ROOT / "courses" / "sand-ridge"
    manual = course_dir / "features-manual.geojson"
    computer = course_dir / "features.geojson"
    draft = course_dir / "trace-model-draft.geojson"
    assert manual.is_file()
    assert computer.is_file()
    assert draft.is_file()
    assert computer.read_bytes() != manual.read_bytes()

    mayfield_viewer = ROOT / "viewer" / "public" / "courses" / "mayfield"
    assert not (mayfield_viewer / "features.geojson").exists()


def test_publish_fixture_course_into_viewer_tree(tmp_path: Path):
    elevation, color = _synthetic_arrays()
    _write_course(tmp_path, elevation, color)
    assert prepare(tmp_path, "fixture") == 0
    processed = tmp_path / "data" / "processed" / "fixture"
    (processed / "discovery.json").write_text("{}")

    viewer_courses = tmp_path / "viewer" / "public" / "courses"
    paths = publish(tmp_path, "fixture", use_copy=True, viewer_root=viewer_courses)
    dest = viewer_courses / "fixture"
    assert dest.is_dir()
    names = {path.name for path in paths}
    assert names == set(REQUIRED_NAMES)
    for name in REQUIRED_NAMES:
        assert (dest / name).is_file()
        assert not (dest / name).is_symlink()


def test_publish_refuses_viewer_courses_symlink_to_processed(tmp_path: Path):
    processed_parent = tmp_path / "data" / "processed"
    viewer_public = tmp_path / "viewer" / "public"
    processed_parent.mkdir(parents=True)
    viewer_public.mkdir(parents=True)
    (tmp_path / "pyproject.toml").write_text("[project]\nname='golfseek'\n")
    (viewer_public / "courses").symlink_to(processed_parent.resolve())
    course = processed_parent / "fixture"
    course.mkdir()
    for name in REQUIRED_NAMES:
        (course / name).write_bytes(b"x")
    with pytest.raises(PublishError, match="symlink to data/processed"):
        publish(tmp_path, "fixture", use_copy=True)


def test_publish_names_includes_shots_json(tmp_path: Path):
    processed = tmp_path / "processed" / "fixture"
    processed.mkdir(parents=True)
    for name in REQUIRED_NAMES:
        (processed / name).write_bytes(b"x")
    (processed / "shots.json").write_text("{}")
    names = publish_names(processed)
    assert "shots.json" in names


def test_publish_names_includes_shot_artifacts(tmp_path: Path):
    processed = tmp_path / "processed" / "fixture"
    processed.mkdir(parents=True)
    for name in REQUIRED_NAMES:
        (processed / name).write_bytes(b"x")
    (processed / "shot-hole-01.json").write_text("{}")
    (processed / "shot-hole-01-cloud.json").write_text("{}")
    names = publish_names(processed)
    assert "shot-hole-01.json" in names
    assert "shot-hole-01-cloud.json" in names


def test_publish_refuses_incomplete_processed(tmp_path: Path):
    processed = tmp_path / "data" / "processed" / "empty"
    processed.mkdir(parents=True)
    (processed / "manifest.json").write_text("{}")
    with pytest.raises(PublishError, match="incomplete"):
        publish(tmp_path, "empty", use_copy=True, viewer_root=tmp_path / "viewer" / "public" / "courses")