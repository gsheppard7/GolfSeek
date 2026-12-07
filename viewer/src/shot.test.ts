import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { buildShotPathPoints } from "./shot";
import type { HoleShotResult } from "./shot";

const viewerSrc = join(dirname(fileURLToPath(import.meta.url)));
const appSource = readFileSync(join(viewerSrc, "App.tsx"), "utf-8");
const roundPanelSource = readFileSync(join(viewerSrc, "RoundPanel.tsx"), "utf-8");
const terrainSource = readFileSync(join(viewerSrc, "Terrain.tsx"), "utf-8");

describe("assumed shot viewer copy", () => {
  it("includes the launch assumption warning in the page source", () => {
    expect(appSource).toContain("SHOT_ASSUMPTION_WARNING");
    expect(appSource.toLowerCase()).toContain("assumption");
  });

  it("includes a hole number control for all-hole shots", () => {
    expect(appSource).toContain('id="hole-shot-select"');
    expect(appSource).toContain("loadCourseShots");
    expect(appSource).toContain("loadTeeShots");
    expect(appSource).toContain("shotForHole");
    expect(roundPanelSource).toContain("use-tee-shot");
    expect(appSource).toContain("loadStoredTeeShotAttempt");
  });

  it("filters the surface overlay by hole or shows all holes (T31)", () => {
    expect(appSource).toContain('value="all"');
    expect(appSource).toMatch(/All holes/i);
    expect(appSource).toContain("holeOverlaySelection");
    expect(terrainSource).toContain("filterSurfacePolygonsForHoleView");
  });
});

describe("buildShotPathPoints", () => {
  it("links start, landing, and rest with intermediate samples", () => {
    const shot: HoleShotResult = {
      note: "test",
      hole: 1,
      launch_assumptions: { speed_m_s: 45, launch_angle_deg: 12, aim_azimuth_deg_from_east: 0 },
      start: { local_x_m: 0, local_z_m: 0, easting: 1, northing: 2 },
      first_contact: { local_x_m: 30, local_z_m: 0 },
      rest: { local_x_m: 60, local_z_m: 10, easting: 3, northing: 4, surface_class: "fairway" },
      carry_m: 30,
    };
    const points = buildShotPathPoints(shot, 15);
    expect(points.length).toBeGreaterThan(4);
    expect(points[0].x).toBeCloseTo(0);
    expect(points[points.length - 1].x).toBeCloseTo(60);
    expect(points[points.length - 1].z).toBeCloseTo(10);
  });
});