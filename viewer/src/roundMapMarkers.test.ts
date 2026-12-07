import { describe, expect, it } from "vitest";
import type { Manifest, Sample } from "./geo";
import {
  buildRoundMapMarkerLayout,
  formatRoundMapDistanceLabel,
  roundMapMarkerWorldY,
} from "./roundMapMarkers";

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

function flatElevation(): Float32Array {
  return new Float32Array(10 * 10).fill(105);
}

function fullMask(): Uint8Array {
  return new Uint8Array(10 * 10).fill(1);
}

function sampleAt(col: number, row: number): Sample {
  return {
    col,
    row,
    xEast: col,
    zSouth: -row,
    easting: manifest.origin_pixel_center_m.easting + col,
    northing: manifest.origin_pixel_center_m.northing + row * manifest.spacing_m.y_north,
    longitude: -81,
    latitude: 41,
    elevation: 105,
  };
}

describe("buildRoundMapMarkerLayout", () => {
  const elevation = flatElevation();
  const mask = fullMask();

  it("draws nothing when the start is cleared", () => {
    const aim = sampleAt(7, 2);
    const layout = buildRoundMapMarkerLayout(null, aim, 50, manifest, elevation, mask);
    expect(layout.start).toBeNull();
    expect(layout.aim).toBeNull();
    expect(layout.line).toBeNull();
    expect(layout.distanceLabel).toBeNull();
  });

  it("places markers on analysis-grid east and south coordinates", () => {
    const start = sampleAt(2, 3);
    const aim = sampleAt(8, 4);
    const layout = buildRoundMapMarkerLayout(start, aim, 42.5, manifest, elevation, mask);
    expect(layout.start?.xEast).toBe(2);
    expect(layout.start?.zSouth).toBe(-3);
    expect(layout.aim?.xEast).toBe(8);
    expect(layout.aim?.zSouth).toBe(-4);
    expect(layout.line).toEqual([
      [2, layout.start!.groundY, -3],
      [8, layout.aim!.groundY, -4],
    ]);
  });

  it("shows only the start marker until aim is set", () => {
    const start = sampleAt(4, 4);
    const layout = buildRoundMapMarkerLayout(start, null, null, manifest, elevation, mask);
    expect(layout.start).not.toBeNull();
    expect(layout.aim).toBeNull();
    expect(layout.line).toBeNull();
    expect(layout.distanceLabel).toBeNull();
  });

  it("formats distance in meters at the line midpoint", () => {
    const start = sampleAt(0, 0);
    const aim = sampleAt(10, 0);
    const layout = buildRoundMapMarkerLayout(start, aim, 123.4, manifest, elevation, mask);
    expect(layout.distanceLabel?.text).toBe("135 yd");
    expect(layout.distanceLabel?.position[0]).toBe(5);
    expect(layout.distanceLabel?.position[2]).toBeCloseTo(0);
  });
});

describe("roundMapMarkerWorldY", () => {
  it("scales only vertical draw height with exaggeration", () => {
    expect(roundMapMarkerWorldY(6, 1)).toBe(6);
    expect(roundMapMarkerWorldY(6, 2.5)).toBe(15);
  });
});

describe("formatRoundMapDistanceLabel", () => {
  it("uses one decimal place", () => {
    expect(formatRoundMapDistanceLabel(10)).toBe("11 yd");
  });
});