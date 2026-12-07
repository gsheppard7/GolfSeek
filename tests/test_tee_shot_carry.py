"""T69 — prefer a fairway or green rest close to the green along the tee aim."""

from __future__ import annotations

import math

import numpy as np
import pytest
from shapely.geometry import Point

from golfseek.assumed_shot import ASSUMED_LAUNCH_ANGLE_DEG, MAX_ROLL_M
from golfseek.features_holes import numbered_green_union
from golfseek.grid import grid_from_edges
from golfseek.projectile import simulate_shot_to_rest
from golfseek.surface_lookup import SurfacePolygonLookup
from golfseek.config import find_root
from golfseek.round_shot import club_for_carry_m, load_bag
from golfseek.tee_shot_carry import (
    CENTROID_AIM_OFFSETS_DEG,
    PREFERRED_REST_CLASSES,
    _tee_shot_candidate_rank,
    attach_bag_club_to_tee_shot,
    choose_second_shot_from_first_tee_shot,
    choose_tee_shot_rest_along_green_aim,
    validate_tee_shot_record,
)

ROOT = find_root()
SAND_RIDGE_BAG = load_bag(ROOT / "courses" / "sand-ridge" / "bag.json")

CRS = "EPSG:26917"


def _feature(hole: int, class_name: str, coords: list) -> dict:
    return {
        "type": "Feature",
        "properties": {"class": class_name, "hole": hole},
        "geometry": {"type": "Polygon", "coordinates": [coords]},
    }


def _flat_hole_doc():
    tee = [(0, 4), (10, 4), (10, 12), (0, 12), (0, 4)]
    fairway = [(10, 0), (200, 0), (200, 16), (10, 16), (10, 0)]
    green = [(175, 5), (192, 5), (192, 11), (175, 11), (175, 5)]
    rough = [(193, 0), (260, 0), (260, 20), (193, 20), (193, 0)]
    return {
        "type": "FeatureCollection",
        "features": [
            _feature(1, "tee", tee),
            _feature(1, "fairway", fairway),
            _feature(1, "green", green),
            _feature(1, "rough", rough),
        ],
    }


def _flat_grid():
    grid = grid_from_edges(
        crs=CRS,
        left=0.0,
        bottom=0.0,
        right=280.0,
        top=30.0,
        spacing=1.0,
    )
    elevation = np.full((grid.height, grid.width), 100.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid, 100.0


def _resolver(lookup: SurfacePolygonLookup, grid):
    def _resolve(x_east: float, z_south: float) -> str:
        easting = grid.origin_center_x + x_east
        northing = grid.origin_center_y - z_south
        return lookup.surface_class_at(easting, northing)

    return _resolve


def test_long_shot_can_reach_rough_but_choice_stays_fairway_near_green():
    doc = _flat_hole_doc()
    grid, elevation, valid, base = _flat_grid()
    green = numbered_green_union(doc, 1, horizontal_crs=CRS, geometry_crs=CRS)
    assert green is not None
    lookup = SurfacePolygonLookup.from_features_doc(doc, horizontal_crs=CRS, geometry_crs=CRS)

    result = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert result is not None
    assert result["assumptions"] is True
    assert result["verified"] is False
    assert "assumption" in result["note"].lower()
    assert result["start"]["surface_class"] == "tee"
    assert result["rest"]["surface_class"] in PREFERRED_REST_CLASSES
    assert result["left_fairway"] is False
    assert result["distance_to_green_m"] < result["tee_distance_to_green_m"]

    long_speed = max(result["launch_assumptions"]["candidate_speeds_m_s"])
    launch_x, launch_z = grid.local_xz(result["start"]["easting"], result["start"]["northing"])
    aim_rad = math.radians(result["launch_assumptions"]["aim_azimuth_deg_from_east"])
    long_rest = simulate_shot_to_rest(
        long_speed,
        math.radians(ASSUMED_LAUNCH_ANGLE_DEG),
        elevation,
        valid,
        grid,
        base,
        launch_x_m=launch_x,
        launch_z_m=launch_z,
        aim_azimuth_rad=aim_rad,
        surface_class_resolver=_resolver(lookup, grid),
        default_surface_without_grid="unknown",
        flight_dt_s=0.02,
    )
    rest_e = grid.origin_center_x + float(long_rest.position_m[0])
    rest_n = grid.origin_center_y - float(long_rest.position_m[2])
    long_class = lookup.surface_class_at(rest_e, rest_n)
    chosen_dist = result["distance_to_green_m"]
    long_dist = float(green.distance(Point(rest_e, rest_n)))
    assert long_class not in PREFERRED_REST_CLASSES or long_dist > chosen_dist


def test_every_speed_in_rough_sets_left_fairway_and_picks_closest():
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(2, "tee", [[0, 0], [8, 0], [8, 8], [0, 8], [0, 0]]),
            _feature(2, "green", [[80, 2], [84, 2], [84, 6], [80, 6], [80, 2]]),
            _feature(2, "rough", [[8, 9], [90, 9], [90, 25], [8, 25], [8, 9]]),
        ],
    }
    grid = grid_from_edges(crs=CRS, left=0, bottom=0, right=90, top=25, spacing=1.0)
    elevation = np.full((grid.height, grid.width), 50.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    # Shots along +X land in the rough strip north of the corridor.
    result = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=2,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=50.0,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        launch_angle_rad=math.radians(45.0),
        flight_dt_s=0.02,
    )
    assert result is not None
    assert result["rest"]["surface_class"] not in PREFERRED_REST_CLASSES
    assert result["left_fairway"] is True
    assert result["launch_assumptions"]["aim_offsets_deg_tried"] == list(
        CENTROID_AIM_OFFSETS_DEG
    )


def test_shorter_fairway_beats_longer_water_even_when_water_is_closer_to_green():
    """Water short of the green must not win over a fairway rest that is farther from the green."""
    tee = [[0, 4], [10, 4], [10, 12], [0, 12], [0, 4]]
    fairway = [[10, 0], [155, 0], [155, 16], [10, 16], [10, 0]]
    water = [[156, 0], [174, 0], [174, 16], [156, 16], [156, 0]]
    green = [[175, 5], [192, 5], [192, 11], [175, 11], [175, 5]]
    rough = [[193, 0], [260, 0], [260, 20], [193, 20], [193, 0]]
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(3, "tee", tee),
            _feature(3, "fairway", fairway),
            _feature(3, "water", water),
            _feature(3, "green", green),
            _feature(3, "rough", rough),
        ],
    }
    grid = grid_from_edges(crs=CRS, left=0, bottom=0, right=280, top=30, spacing=1.0)
    elevation = np.full((grid.height, grid.width), 100.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    green_poly = numbered_green_union(doc, 3, horizontal_crs=CRS, geometry_crs=CRS)
    assert green_poly is not None
    lookup = SurfacePolygonLookup.from_features_doc(doc, horizontal_crs=CRS, geometry_crs=CRS)

    result = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=3,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=100.0,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert result is not None
    assert result["rest"]["surface_class"] in PREFERRED_REST_CLASSES
    assert result["left_fairway"] is False
    assert result["water"] is False

    launch_x, launch_z = grid.local_xz(result["start"]["easting"], result["start"]["northing"])
    aim_rad = math.radians(result["launch_assumptions"]["aim_azimuth_deg_from_east"])
    water_speed = 55.445
    water_rest = simulate_shot_to_rest(
        water_speed,
        math.radians(ASSUMED_LAUNCH_ANGLE_DEG),
        elevation,
        valid,
        grid,
        100.0,
        launch_x_m=launch_x,
        launch_z_m=launch_z,
        aim_azimuth_rad=aim_rad,
        surface_class_resolver=_resolver(lookup, grid),
        default_surface_without_grid="unknown",
        flight_dt_s=0.02,
        max_roll_distance_m=MAX_ROLL_M,
    )
    water_e = grid.origin_center_x + float(water_rest.position_m[0])
    water_n = grid.origin_center_y - float(water_rest.position_m[2])
    assert lookup.surface_class_at(water_e, water_n) == "water"
    water_dist = float(green_poly.distance(Point(water_e, water_n)))
    assert water_dist < result["distance_to_green_m"]


def test_hazard_rests_rank_behind_fairway_and_other_lies():
    fairway = {"rest_class": "fairway", "distance_to_green_m": 80.0, "on_preferred": True}
    water = {"rest_class": "water", "distance_to_green_m": 5.0, "on_preferred": False}
    bunker = {"rest_class": "bunker", "distance_to_green_m": 3.0, "on_preferred": False}
    rough = {"rest_class": "rough", "distance_to_green_m": 40.0, "on_preferred": False}
    assert _tee_shot_candidate_rank(fairway) < _tee_shot_candidate_rank(water)
    assert _tee_shot_candidate_rank(fairway) < _tee_shot_candidate_rank(bunker)
    assert _tee_shot_candidate_rank(rough) < _tee_shot_candidate_rank(water)
    assert _tee_shot_candidate_rank(rough) < _tee_shot_candidate_rank(bunker)


def test_centroid_aim_in_rough_offset_finds_fairway_near_green():
    """Direct green aim rests in rough; a small offset reaches fairway closer to the green."""
    tee = [[0, 4], [10, 4], [10, 12], [0, 12], [0, 4]]
    # Fairway sits north of the tee-to-green chord; centroid aim stays in rough south of it.
    fairway = [[12, 14], [185, 14], [185, 22], [12, 22], [12, 14]]
    green = [[175, 5], [192, 5], [192, 11], [175, 11], [175, 5]]
    rough_south = [[0, 0], [260, 0], [260, 13], [0, 13], [0, 0]]
    rough_north = [[0, 23], [260, 23], [260, 30], [0, 30], [0, 23]]
    doc = {
        "type": "FeatureCollection",
        "features": [
            _feature(4, "tee", tee),
            _feature(4, "fairway", fairway),
            _feature(4, "green", green),
            _feature(4, "rough", rough_south),
            _feature(4, "rough", rough_north),
        ],
    }
    grid = grid_from_edges(crs=CRS, left=0, bottom=0, right=280, top=30, spacing=1.0)
    elevation = np.full((grid.height, grid.width), 100.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    lookup = SurfacePolygonLookup.from_features_doc(doc, horizontal_crs=CRS, geometry_crs=CRS)
    green_poly = numbered_green_union(doc, 4, horizontal_crs=CRS, geometry_crs=CRS)
    assert green_poly is not None

    result = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=4,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=100.0,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert result is not None
    assert result["rest"]["surface_class"] in PREFERRED_REST_CLASSES
    assert result["left_fairway"] is False
    launch = result["launch_assumptions"]
    assert launch["aim_offsets_deg_tried"] == list(CENTROID_AIM_OFFSETS_DEG)
    assert launch["aim_offset_deg_from_green_centroid"] != 0.0
    assert launch["centroid_aim_azimuth_deg_from_east"] == pytest.approx(
        launch["aim_azimuth_deg_from_east"] - launch["aim_offset_deg_from_green_centroid"],
        abs=1e-6,
    )

    # Along centroid aim every speed should miss fairway/green.
    tee_e, tee_n = result["start"]["easting"], result["start"]["northing"]
    centroid_aim_rad = math.radians(launch["centroid_aim_azimuth_deg_from_east"])
    speeds = launch["candidate_speeds_m_s"]
    launch_x, launch_z = grid.local_xz(tee_e, tee_n)
    resolver = _resolver(lookup, grid)
    for speed_m_s in speeds:
        rest_state = simulate_shot_to_rest(
            speed_m_s,
            math.radians(ASSUMED_LAUNCH_ANGLE_DEG),
            elevation,
            valid,
            grid,
            100.0,
            launch_x_m=launch_x,
            launch_z_m=launch_z,
            aim_azimuth_rad=centroid_aim_rad,
            surface_class_resolver=resolver,
            default_surface_without_grid="unknown",
            flight_dt_s=0.02,
            max_roll_distance_m=MAX_ROLL_M,
        )
        rest_e = grid.origin_center_x + float(rest_state.position_m[0])
        rest_n = grid.origin_center_y - float(rest_state.position_m[2])
        assert lookup.surface_class_at(rest_e, rest_n) not in PREFERRED_REST_CLASSES

    validate_tee_shot_record(result)


def test_club_for_carry_m_picks_nearest_nominal_carry():
    assert SAND_RIDGE_BAG is not None
    wedge = club_for_carry_m(SAND_RIDGE_BAG, 100.0)
    assert wedge is not None
    assert wedge["id"] == "wedge"
    assert wedge["carry_m"] == 90


def test_club_for_carry_m_far_past_bag_does_not_edit_bag_json():
    assert SAND_RIDGE_BAG is not None
    bag_path = ROOT / "courses" / "sand-ridge" / "bag.json"
    before = bag_path.read_text(encoding="utf-8")
    driver = club_for_carry_m(SAND_RIDGE_BAG, 500.0)
    assert driver is not None
    assert driver["id"] == "driver"
    assert bag_path.read_text(encoding="utf-8") == before


def test_attach_bag_club_updates_launch_assumptions_not_carry():
    record = {
        "carry_m": 100.0,
        "launch_assumptions": {
            "speed_m_s": 41.5,
            "launch_angle_deg": 12.0,
        },
    }
    attach_bag_club_to_tee_shot(record, SAND_RIDGE_BAG)
    assert record["club_id"] == "wedge"
    assert record["carry_m"] == 100.0
    assert record["launch_assumptions"]["speed_m_s"] == 36.0
    assert record["launch_assumptions"]["launch_angle_deg"] == 24.0


def test_missing_bag_keeps_carry_search_launch():
    record = {
        "carry_m": 100.0,
        "launch_assumptions": {
            "speed_m_s": 41.5,
            "launch_angle_deg": 12.0,
        },
    }
    attach_bag_club_to_tee_shot(record, None)
    assert record["club_id"] is None
    assert record["launch_assumptions"]["speed_m_s"] == 41.5
    assert record["launch_assumptions"]["launch_angle_deg"] == 12.0
    assert "no bag" in record["launch_assumptions"]["bag_note"].lower()


def test_fairway_tee_shot_gets_a_second_shot_toward_green():
    doc = _flat_hole_doc()
    grid, elevation, valid, base = _flat_grid()
    first = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert first is not None
    assert first["shot"] == 1
    assert first["rest"]["surface_class"] in PREFERRED_REST_CLASSES
    assert first["rest"]["surface_class"] != "green"

    second = choose_second_shot_from_first_tee_shot(
        first,
        features_doc=doc,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert second is not None
    assert second["shot"] == 2
    assert second["assumptions"] is True
    assert second["verified"] is False
    assert second["start"]["easting"] == first["rest"]["easting"]
    assert second["start"]["northing"] == first["rest"]["northing"]
    assert "second-shot" in second["note"].lower() or "approach" in second["note"].lower()
    validate_tee_shot_record(second)


def test_green_tee_shot_rest_skips_second_shot():
    doc = _flat_hole_doc()
    grid, elevation, valid, base = _flat_grid()
    first = choose_tee_shot_rest_along_green_aim(
        features_doc=doc,
        hole=1,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
        flight_dt_s=0.02,
    )
    assert first is not None
    on_green = {**first}
    on_green["rest"] = {
        **first["rest"],
        "surface_class": "green",
    }
    assert choose_second_shot_from_first_tee_shot(
        on_green,
        features_doc=doc,
        grid=grid,
        elevation=elevation,
        valid=valid,
        base_elevation_m=base,
        horizontal_crs=CRS,
        geometry_crs=CRS,
    ) is None


def test_water_rest_record_carries_explicit_note():
    record = {
        "assumptions": True,
        "verified": False,
        "note": "Launch speed along the green aim is a terrain physics assumption. "
        "It is not a measured tee shot or launch-monitor result. Chosen rest is in water.",
        "water": True,
        "hole": 8,
        "left_fairway": True,
        "carry_m": 120.0,
        "distance_to_green_m": 45.0,
        "tee_distance_to_green_m": 200.0,
        "start": {"easting": 1.0, "northing": 2.0, "surface_class": "tee"},
        "rest": {"easting": 3.0, "northing": 4.0, "surface_class": "water"},
        "club_id": "iron7",
        "launch_assumptions": {
            "speed_m_s": 50.0,
            "launch_angle_deg": 12.0,
            "aim_azimuth_deg_from_east": 0.0,
            "aim_offset_deg_from_green_centroid": 0.0,
            "aim_offsets_deg_tried": [0.0],
            "bag_note": "Nearest bag club by nominal carry_m to simulated carry.",
        },
    }
    validate_tee_shot_record(record)