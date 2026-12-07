import { describe, expect, it } from "vitest";
import type { Manifest, Sample } from "./geo";
import {
  reduceRoundClickSetAim,
  reduceRoundClickSetStart,
  reduceRoundTerrainClick,
  sampleInsideAnalysisGrid,
} from "./roundClick";

const manifest: Manifest = {
  course_id: "test",
  width: 10,
  height: 10,
  row_order: "north_to_south",
  pixel_convention: "center",
  origin_pixel_center_m: { easting: 500_000, northing: 4_600_000 },
  spacing_m: { x_east: 1, y_north: -1 },
  crs_horizontal: "EPSG:26917",
  vertical_datum: "NAVD88",
  vertical_units: "m",
  base_elevation_m: 100,
  bounds_wgs84: { west: -81, south: 41, east: -80, north: 42 },
  render_spacing_m: 3,
  output_resolution_m: 1,
  valid_fraction: 1,
  texture_coverage_fraction: 1,
  elevation_min_m: 100,
  elevation_max_m: 110,
  resampled_elevation: false,
  local_frame: { x: "east", y: "up", z: "south", origin: "northwest_pixel_center" },
  verified_extent: false,
};

function sampleAt(col: number, row: number, elevation: number | null = 105): Sample {
  return {
    col,
    row,
    xEast: col,
    zSouth: -row,
    easting: manifest.origin_pixel_center_m.easting + col,
    northing: manifest.origin_pixel_center_m.northing + row * manifest.spacing_m.y_north,
    longitude: -81,
    latitude: 41,
    elevation,
  };
}

describe("sampleInsideAnalysisGrid", () => {
  it("accepts a point inside with elevation", () => {
    expect(sampleInsideAnalysisGrid(manifest, sampleAt(5, 5))).toBe(true);
  });

  it("rejects a point outside the grid", () => {
    expect(sampleInsideAnalysisGrid(manifest, sampleAt(-0.5, 5))).toBe(false);
    expect(sampleInsideAnalysisGrid(manifest, sampleAt(5, 10.5))).toBe(false);
  });

  it("rejects nodata inside the extent", () => {
    expect(sampleInsideAnalysisGrid(manifest, sampleAt(5, 5, null))).toBe(false);
  });
});

describe("reduceRoundTerrainClick", () => {
  const empty: { start: Sample | null; aim: Sample | null } = { start: null, aim: null };

  it("sets start on the first valid click", () => {
    const click = sampleAt(2, 3);
    const result = reduceRoundTerrainClick(empty, click, manifest);
    expect(result.outsideGrid).toBe(false);
    expect(result.state.start).toBe(click);
    expect(result.state.aim).toBeNull();
  });

  it("sets aim on the second click", () => {
    const start = sampleAt(2, 3);
    const aim = sampleAt(8, 4);
    const afterStart = reduceRoundTerrainClick(empty, start, manifest).state;
    const result = reduceRoundTerrainClick(afterStart, aim, manifest);
    expect(result.state.start).toBe(start);
    expect(result.state.aim).toBe(aim);
  });

  it("replaces aim on further clicks", () => {
    const start = sampleAt(2, 3);
    const firstAim = sampleAt(5, 5);
    const secondAim = sampleAt(7, 6);
    let state = reduceRoundTerrainClick(empty, start, manifest).state;
    state = reduceRoundTerrainClick(state, firstAim, manifest).state;
    const result = reduceRoundTerrainClick(state, secondAim, manifest);
    expect(result.state.start).toBe(start);
    expect(result.state.aim).toBe(secondAim);
  });

  it("does not change state when outside the grid", () => {
    const start = sampleAt(2, 3);
    const state = reduceRoundTerrainClick(empty, start, manifest).state;
    const outside = sampleAt(15, 3);
    const result = reduceRoundTerrainClick(state, outside, manifest);
    expect(result.outsideGrid).toBe(true);
    expect(result.state).toEqual(state);
    expect(result.state.aim).toBeNull();
  });
});

describe("reduceRoundClickSetStart and SetAim", () => {
  it("overrides start without clearing aim", () => {
    const start = sampleAt(1, 1);
    const aim = sampleAt(4, 4);
    const state = { start, aim };
    const override = sampleAt(2, 2);
    const result = reduceRoundClickSetStart(state, override, manifest);
    expect(result.state.start).toBe(override);
    expect(result.state.aim).toBe(aim);
  });

  it("overrides aim only", () => {
    const start = sampleAt(1, 1);
    const state = { start, aim: sampleAt(4, 4) };
    const override = sampleAt(6, 6);
    const result = reduceRoundClickSetAim(state, override, manifest);
    expect(result.state.start).toBe(start);
    expect(result.state.aim).toBe(override);
  });
});