import { describe, expect, it } from "vitest";

import type { Manifest, Sample } from "./geo";
import type { PlayedShot } from "./round";
import type { RoundActionState } from "./roundHints";
import {
  DROP_SUCCESS_MESSAGE,
  PLAY_FROM_REST_MESSAGE,
  applyPlayFromRest,
  buildDropRequestBody,
  dropFailedOutcome,
  dropServerOfflineOutcome,
  dropSucceededOutcome,
  planDropAttempt,
  shouldIgnoreDropClick,
  shouldIgnorePlayFromRestClick,
  startSampleFromPlayedRest,
} from "./roundPlayDrop";

const manifest: Manifest = {
  course_id: "test",
  verified_extent: false,
  width: 10,
  height: 10,
  row_order: "north_to_south",
  pixel_convention: "center",
  origin_pixel_center_m: { easting: 500_000, northing: 4_600_000 },
  spacing_m: { x_east: 1, y_north: 1 },
  crs_horizontal: "EPSG:26917",
  vertical_datum: "NAVD88",
  vertical_units: "m",
  base_elevation_m: 350,
  bounds_wgs84: { west: -81.3, south: 41.4, east: -81.2, north: 41.5 },
  render_spacing_m: 3,
  output_resolution_m: 1,
  valid_fraction: 1,
  texture_coverage_fraction: 1,
  elevation_min_m: 350,
  elevation_max_m: 360,
  resampled_elevation: false,
  local_frame: { x: "east", y: "up", z: "south", origin: "northwest" },
};

const withShot: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: true,
  playServerOk: true,
  busy: false,
};

const noShot: RoundActionState = {
  ...withShot,
  hasFiredShot: false,
};

const playedShot: PlayedShot = {
  note: "test",
  hole: 1,
  launch_assumptions: { speed_m_s: 45, launch_angle_deg: 12, aim_azimuth_deg_from_east: 90 },
  start: { local_x_m: 10, local_z_m: -20, easting: 500_010, northing: 4_599_980 },
  first_contact: { local_x_m: 40, local_z_m: -20 },
  rest: {
    local_x_m: 55,
    local_z_m: -30,
    easting: 500_055,
    northing: 4_599_970,
    surface_class: "fairway",
    elevation_m: 351.5,
  },
  carry_m: 45,
};

const clickSample: Sample = {
  easting: 500_100,
  northing: 4_599_900,
  longitude: -81.25,
  latitude: 41.45,
  elevation: 352,
  xEast: 100,
  zSouth: 100,
  row: 100,
  col: 100,
};

describe("play from here", () => {
  it("is ignored when no shot has been fired", () => {
    expect(shouldIgnorePlayFromRestClick(noShot)).toBe(true);
    expect(shouldIgnorePlayFromRestClick(withShot)).toBe(false);
  });

  it("copies rest into the next start and announces it", () => {
    const { start, message } = applyPlayFromRest(playedShot, manifest);
    expect(message).toBe(PLAY_FROM_REST_MESSAGE);
    expect(start.easting).toBe(playedShot.rest.easting);
    expect(start.northing).toBe(playedShot.rest.northing);
    expect(start.xEast).toBe(playedShot.rest.local_x_m);
    expect(start.zSouth).toBe(playedShot.rest.local_z_m);
    expect(start.elevation).toBe(351.5);
    expect(startSampleFromPlayedRest(playedShot, manifest)).toEqual(start);
  });
});

describe("drop", () => {
  it("is ignored when aim or server is missing", () => {
    expect(shouldIgnoreDropClick({ ...withShot, hasAim: false })).toBe(true);
    expect(shouldIgnoreDropClick({ ...withShot, playServerOk: false })).toBe(true);
    expect(shouldIgnoreDropClick(withShot)).toBe(false);
  });

  it("builds a drop request from the clicked point", () => {
    expect(buildDropRequestBody(clickSample, 45, 3)).toEqual({
      easting: clickSample.easting,
      northing: clickSample.northing,
      aim_azimuth_deg: 45,
      hole: 3,
    });
  });

  it("does not change start on server offline or failure", () => {
    const offline = dropServerOfflineOutcome("sand-ridge");
    expect(offline.nextStart).toBeNull();
    expect(offline.dropError).toBe("Shot simulation is offline.");

    const failed = dropFailedOutcome(new Error("drop rejected"));
    expect(failed.nextStart).toBeNull();
    expect(failed.dropError).toBe("drop rejected");
    expect(failed.successMessage).toBeNull();
  });

  it("moves start to the click only after success", () => {
    const success = dropSucceededOutcome(clickSample);
    expect(success.dropError).toBeNull();
    expect(success.successMessage).toBe(DROP_SUCCESS_MESSAGE);
    expect(success.nextStart).toBe(clickSample);

    const plan = planDropAttempt(clickSample, 10, 1, clickSample);
    expect(plan.priorStart).toBe(clickSample);
    expect(plan.body.easting).toBe(clickSample.easting);
  });
});