import { describe, expect, it } from "vitest";

import type { Manifest } from "./geo";
import {
  loadStoredTeeShotAttempt,
  NO_HAND_MAP_TEE_MESSAGE,
  storedTeeOverrideFromRoundState,
  storedTeeRoundAnchorFromRecord,
  type StoredTeeRoundAnchor,
} from "./roundTeeShot";
import { formatStoredTeeOverrideLine } from "./roundLastAction";
import type { StoredTeeShotRecord } from "./teeShot";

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

const elevation = new Float32Array(100 * 100).fill(355);
const mask = new Uint8Array(100 * 100).fill(1);

const record: StoredTeeShotRecord = {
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
};

function sampleAt(col: number, row: number) {
  return {
    easting: 500_000 + col,
    northing: 4_600_000 - row,
    longitude: -81.25,
    latitude: 41.55,
    elevation: 355,
    xEast: col,
    zSouth: row,
    row,
    col,
  };
}

describe("loadStoredTeeShotAttempt", () => {
  it("copies stored start and aim for a traced hole, including the back nine", () => {
    const result = loadStoredTeeShotAttempt(10, record, manifest, elevation, mask);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.start.easting).toBeCloseTo(record.start.easting);
    expect(result.start.northing).toBeCloseTo(record.start.northing);
    expect(result.aim.easting).toBeCloseTo(500_010);
    expect(result.aim.northing).toBeCloseTo(4_599_940);
  });

  it("tells the player to click a start on hole 10 and later", () => {
    const result = loadStoredTeeShotAttempt(10, null, manifest, elevation, mask);
    expect(result.kind).toBe("missing_tee");
    if (result.kind !== "missing_tee") return;
    expect(result.message).toBe(NO_HAND_MAP_TEE_MESSAGE);
    expect(result.message.toLowerCase()).toContain("click");
  });
});

describe("stored tee override detection", () => {
  const anchor: StoredTeeRoundAnchor = storedTeeRoundAnchorFromRecord(record);

  it("returns null while start and aim still match the stored tee shot", () => {
    const start = sampleAt(10, 10);
    const aim = sampleAt(10, 60);
    expect(storedTeeOverrideFromRoundState(anchor, { start, aim })).toBeNull();
  });

  it("detects aim override after a terrain click", () => {
    const start = sampleAt(10, 10);
    const aim = sampleAt(20, 40);
    expect(storedTeeOverrideFromRoundState(anchor, { start, aim })).toBe("aim");
  });

  it("labels override lines for the round panel", () => {
    const line = formatStoredTeeOverrideLine("aim");
    expect(line).toMatch(/override/i);
    expect(line).toMatch(/stored tee aim/i);
  });
});