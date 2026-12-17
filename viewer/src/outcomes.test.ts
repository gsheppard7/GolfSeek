import { afterEach, describe, it, expect, vi } from "vitest";
import {
  areaShares,
  dotIndexes,
  elevationProfile,
  rangeError,
  playOutcome,
  dropLabel,
  selectedRest,
  surfaceShares,
  yard,
  type Area,
} from "./outcomes";
import { checkCourse } from "./courseHealth";
import { buildShotPathPoints, type HoleShotCloud, type HoleShotResult } from "./shot";
import type { Manifest } from "./geo";

// Test-only local incline and cloud, independent of real course assets.
const grid = {
  course_id: "test",
  width: 5,
  height: 1,
  spacing_m: { x_east: 1, y_north: -1 },
  origin_pixel_center_m: { easting: 300, northing: 700 },
  base_elevation_m: 12,
} as Manifest;
const path = [
  { x: 0, z: 0, y: 0 },
  { x: 4, z: 0, y: 4 },
];
const shot = { hole: 3, start: { easting: 300, northing: 700 }, trajectory: path } as HoleShotResult;
const cloud = {
  highlight_index: 0,
  resting_local_x_m: [0, 4, 3],
  resting_local_z_m: [0, 0, 0],
  resting_surface: ["tee", "water", "rough"],
  landing_local_x_m: [0, 3, 2],
  landing_local_z_m: [0, 0, 0],
  resting_carry_m: [0, 3, 2],
  path_indexes: [1],
  sample_trajectories: [path],
} as HoleShotCloud;

describe("Outcome display", () => {
  it("accepts open bounds and rejects invalid carry observations", () => {
    for (const pair of [
      ["", ""],
      ["20", ""],
      ["", "10"],
      ["0", "0"],
    ])
      expect(rangeError(pair[0], pair[1])).toBeNull();
    for (const pair of [
      ["NaN", ""],
      ["-1", ""],
      ["10", "9"],
      ["", "Infinity"],
    ])
      expect(rangeError(pair[0], pair[1])).toBeTruthy();
  });
  it("ranks by frequency with stable ties, converts distance and separates nested coverage", () => {
    expect(surfaceShares({ rough: 2, green: 2, unknown: 6 }).map((s) => s.name)).toEqual(["unknown", "green", "rough"]);
    expect(surfaceShares({})).toEqual([]);
    expect(yard(91.44)).toBe(100);
    expect(areaShares({ count: 10, bands: [{ inside: 6 }, { inside: 9 }] } as Area)).toEqual([0.6, 0.3, 0.1]);
  });
  it("retains original sample indexes when capped or cleared", () => {
    expect(dotIndexes(0)).toEqual([]);
    expect(dotIndexes(3)).toEqual([0, 1, 2]);
    expect(dotIndexes(350)).toHaveLength(350);
    expect(dotIndexes(351)[175]).toEqual(350);
    expect(dotIndexes(5000).length).toBeLessThanOrEqual(350);
  });
  it("uses the selected water path, carry, surface and pin distance", () => {
    const result = selectedRest(shot, cloud, 1, grid, { easting: 307, northing: 704 });
    expect(result).toMatchObject({
      sample_index: 1,
      rest: { surface_class: "water", easting: 304, northing: 700 },
      carry_m: 3,
      trajectory: path,
      distance_remaining_m: 5,
      total_m: 4,
    });
    expect(selectedRest(shot, cloud, 0, grid)).toBe(shot);
  });
  it("omits lines and profile for an endpoint-only pick", () => {
    const result = selectedRest(shot, cloud, 2, grid);
    expect(result.endpointOnly).toBe(true);
    expect(result.rest.easting).toBe(303);
    expect(buildShotPathPoints(result)).toEqual([]);
    expect(elevationProfile(result, grid, new Float32Array(), new Uint8Array())).toEqual([]);
  });
  it("uses analysis height and horizontal distance across gaps at either render scale", () => {
    for (const exaggeration of [1, 2]) {
      const display = { ...grid, exaggeration };
      const profile = elevationProfile(
        shot,
        display,
        new Float32Array([12, 13, 14, 15, 16]),
        new Uint8Array([1, 1, 0, 1, 1]),
      );
      expect(profile.map((p) => p.ground)).toEqual([12, 13, null, 15, 16]);
      expect(profile.map((p) => p.distance)).toEqual([0, 1, 2, 3, 4]);
      expect(profile.at(-1)?.height).toBe(16);
    }
  });
});

describe("Matching course", () => {
  afterEach(() => vi.unstubAllGlobals());
  const response = { ok: true, course_id: "test", grid: { width: 5, height: 1, spacing_m: 1 } };
  it("accepts only a matching course, grid and spacing", async () => {
    vi.stubGlobal("fetch", async () => Response.json(response));
    const signal = new AbortController().signal;
    await expect(checkCourse(grid, signal)).resolves.toBeUndefined();
    for (const patch of [{ course_id: "other" }, { height: 5 }, { spacing_m: { x_east: 1, y_north: -2 } }])
      await expect(checkCourse({ ...grid, ...patch }, signal)).rejects.toThrow("mismatch");
  });
  it("rejects offline and delayed replies after switching", async () => {
    const c = new AbortController();
    vi.stubGlobal("fetch", async () => {
      throw Error("offline");
    });
    await expect(checkCourse(grid, c.signal)).rejects.toThrow();
    vi.stubGlobal("fetch", async () => Response.json(response));
    const pending = checkCourse(grid, c.signal);
    c.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("Penalty outcomes", () => {
  it("records the actual unmapped miss, then plays from the selected sample's drop", () => {
    const drop = { local_x_m: 2, local_z_m: 0, easting: 302, northing: 700, surface_class: "rough", distance_m: 1 };
    const unmapped = { ...cloud, resting_surface: ["tee", "water", "unknown"], drops: { 2: drop } };
    const pick = selectedRest(shot, unmapped, 2, grid);
    expect(pick.rest.surface_class).toBe("unknown");
    expect(pick.rest.easting).toBe(303);
    expect(playOutcome(pick)).toEqual({ penalty: 1, replay: false, next: drop });
    expect(dropLabel(pick)).toContain("+1");
    expect(playOutcome({ ...pick, drop: null })).toEqual({ penalty: 1, replay: false, next: null });
    const water = selectedRest(shot, unmapped, 1, grid);
    expect(playOutcome(water)).toEqual({ penalty: 1, replay: true, next: null });
    expect(dropLabel(water)).toBe("");
  });
  it("leaves a mapped rest alone", () => {
    const pick = selectedRest(shot, cloud, 2, grid);
    expect(playOutcome(pick)).toEqual({ penalty: 0, replay: false, next: pick.rest });
  });
});
