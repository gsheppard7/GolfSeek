import { describe, expect, it } from "vitest";

import type { PlayedShot } from "./round";
import type { RoundActionState } from "./roundHints";
import {
  FIRE_SHOT_BUSY_LABEL,
  FIRE_SHOT_LABEL,
  fireShotButtonLabel,
  fireShotUiPhase,
  playedShotResultLines,
  shouldIgnoreFireShotClick,
} from "./roundFire";

const ready: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: false,
  playServerOk: true,
  busy: false,
};

const sampleShot: PlayedShot = {
  note: "test",
  hole: 1,
  launch_assumptions: { speed_m_s: 45, launch_angle_deg: 12, aim_azimuth_deg_from_east: 10 },
  start: { local_x_m: 0, local_z_m: 0, easting: 100, northing: 200 },
  first_contact: { local_x_m: 50, local_z_m: 0 },
  rest: {
    local_x_m: 80,
    local_z_m: 5,
    easting: 150.25,
    northing: 220.5,
    surface_class: "fairway",
    elevation_m: 352.1,
    slope: { slope_deg: 2.5, slope_percent: 4.4, downhill_azimuth_deg_from_north: 180 },
  },
  carry_m: 48.2,
};

describe("fire shot busy state", () => {
  it("shows a busy label on the fire button only while firing", () => {
    expect(fireShotButtonLabel(false)).toBe(FIRE_SHOT_LABEL);
    expect(fireShotButtonLabel(true, "fire")).toBe(FIRE_SHOT_BUSY_LABEL);
    expect(fireShotButtonLabel(true, "cloud")).toBe(FIRE_SHOT_LABEL);
  });

  it("ignores fire clicks while busy or blocked", () => {
    expect(shouldIgnoreFireShotClick(ready)).toBe(false);
    expect(shouldIgnoreFireShotClick({ ...ready, busy: true })).toBe(true);
    expect(shouldIgnoreFireShotClick({ ...ready, hasStart: false })).toBe(true);
    expect(shouldIgnoreFireShotClick({ ...ready, playServerOk: false })).toBe(true);
  });

  it("reports busy before error or result in the ui phase", () => {
    expect(fireShotUiPhase({ ...ready, busy: true }, "failed", true)).toBe("busy");
    expect(fireShotUiPhase(ready, "Request failed", false)).toBe("error");
    expect(fireShotUiPhase(ready, null, true)).toBe("result");
    expect(fireShotUiPhase(ready, null, false)).toBe("idle");
  });
});

describe("fire shot result lines", () => {
  it("lists carry, rest coordinates, surface, elevation, and slope", () => {
    const lines = playedShotResultLines(sampleShot);
    const byTerm = Object.fromEntries(lines.map((line) => [line.term, line.detail]));
    expect(byTerm.Carry).toBe("48.2 m");
    expect(byTerm.Rest).toContain("150.3");
    expect(byTerm.Rest).toContain("fairway");
    expect(byTerm["Rest elevation"]).toBe("352.10 m");
    expect(byTerm["Rest slope"]).toContain("2.5°");
  });
});