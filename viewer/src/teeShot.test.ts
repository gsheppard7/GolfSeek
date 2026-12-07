import { describe, expect, it } from "vitest";

import type { Manifest } from "./geo";
import {
  deltaFromAimAzimuthDeg,
  eastingNorthingToLocal,
  parseTeeShotsPayload,
  teeShotForHole,
  teeShotToHoleShotResult,
} from "./teeShot";

const manifest: Manifest = {
  course_id: "fixture",
  verified_extent: false,
  width: 100,
  height: 100,
  row_order: "north_to_south",
  pixel_convention: "center",
  origin_pixel_center_m: { easting: 500_000, northing: 4_600_000 },
  spacing_m: { x_east: 1, y_north: -1 },
  crs_horizontal: "EPSG:26917",
  vertical_datum: "NAVD88",
  vertical_units: "m",
  base_elevation_m: 350,
  bounds_wgs84: { west: -81.3, south: 41.5, east: -81.2, north: 41.6 },
  render_spacing_m: 4,
  output_resolution_m: 1,
  valid_fraction: 1,
  texture_coverage_fraction: 1,
  elevation_min_m: 350,
  elevation_max_m: 360,
  resampled_elevation: false,
  local_frame: { x: "east", y: "up", z: "south", origin: "grid" },
};

const samplePayload = {
  assumptions: true,
  verified: false,
  note: "test",
  course_id: "fixture",
  missing_holes: [10, 11, 12, 13, 14, 15, 16, 17, 18],
  shots: [
    {
      assumptions: true,
      verified: false,
      shot: 1,
      hole: 3,
      note: "assumed tee",
      launch_assumptions: {
        speed_m_s: 55,
        launch_angle_deg: 12,
        aim_azimuth_deg_from_east: 90,
      },
      start: { easting: 500_010, northing: 4_599_990, surface_class: "tee" },
      carry_m: 40,
      rest: { easting: 500_010, northing: 4_599_940, surface_class: "green" },
      distance_to_green_m: 0,
      tee_distance_to_green_m: 50,
    },
    {
      assumptions: true,
      verified: false,
      shot: 2,
      hole: 3,
      note: "second",
      launch_assumptions: {
        speed_m_s: 30,
        launch_angle_deg: 20,
        aim_azimuth_deg_from_east: 90,
      },
      start: { easting: 500_010, northing: 4_599_940, surface_class: "fairway" },
      carry_m: 20,
      rest: { easting: 500_010, northing: 4_599_920, surface_class: "green" },
      distance_to_green_m: 0,
    },
  ],
};

describe("tee-shots loader", () => {
  it("parses tee-shots.json and returns shot 1 for holes 1–9 only", () => {
    const file = parseTeeShotsPayload(JSON.stringify(samplePayload));
    expect(file).not.toBeNull();
    expect(file!.missing_holes).toContain(10);
    const shot = teeShotForHole(file, 3);
    expect(shot?.shot).toBe(1);
    expect(shot?.start.surface_class).toBe("tee");
    expect(teeShotForHole(file, 10)).toBeNull();
  });

  it("maps stored CRS coordinates to local grid and keeps rest easting/northing from JSON", () => {
    const file = parseTeeShotsPayload(JSON.stringify(samplePayload))!;
    const record = teeShotForHole(file, 3)!;
    const local = eastingNorthingToLocal(manifest, record.start.easting, record.start.northing);
    expect(local.local_x_m).toBeCloseTo(10);
    expect(local.local_z_m).toBeCloseTo(10);

    const drawn = teeShotToHoleShotResult(record, manifest);
    expect(drawn.rest.easting).toBe(record.rest.easting);
    expect(drawn.rest.northing).toBe(record.rest.northing);
    expect(drawn.carry_m).toBe(40);
    expect(drawn.launch_assumptions.aim_azimuth_deg_from_east).toBe(90);
  });

  it("uses east/south aim convention for carry landing estimate", () => {
    const { deltaE, deltaN } = deltaFromAimAzimuthDeg(90, 10);
    expect(deltaE).toBeCloseTo(0);
    expect(deltaN).toBeCloseTo(-10);
  });
});