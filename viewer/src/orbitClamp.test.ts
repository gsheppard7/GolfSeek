import { describe, expect, it } from "vitest";
import {
  analysisGridBoundsXZ,
  clampOrbitPanTarget,
  orbitZoomLimits,
} from "./orbitClamp";
import type { Manifest } from "./geo";

const manifest = {
  width: 100,
  height: 80,
  spacing_m: { x_east: 2, y_north: -2 },
  render_spacing_m: 3,
} as Manifest;

describe("analysisGridBoundsXZ", () => {
  it("matches manifest width and height in meters, not a fixed course box", () => {
    expect(analysisGridBoundsXZ(manifest)).toEqual({
      minX: 0,
      minZ: 0,
      maxX: 198,
      maxZ: 158,
    });
  });
});

describe("clampOrbitPanTarget", () => {
  const bounds = analysisGridBoundsXZ(manifest);

  it("leaves in-range targets unchanged", () => {
    expect(clampOrbitPanTarget(50, 70, bounds)).toEqual({ x: 50, z: 70 });
  });

  it("pins pan targets to the grid edges", () => {
    expect(clampOrbitPanTarget(-40, 70, bounds)).toEqual({ x: 0, z: 70 });
    expect(clampOrbitPanTarget(50, 999, bounds)).toEqual({ x: 50, z: 158 });
    expect(clampOrbitPanTarget(250, -10, bounds)).toEqual({ x: 198, z: 0 });
  });
});

describe("orbitZoomLimits", () => {
  it("keeps min below max and ties max to the whole-course frame", () => {
    const limits = orbitZoomLimits(manifest);
    expect(limits.minDistance).toBeGreaterThanOrEqual(12);
    expect(limits.maxDistance).toBeGreaterThan(limits.minDistance);
    expect(limits.maxDistance).toBeGreaterThan(400);
  });

  it("scales with a different manifest extent", () => {
    const small = {
      ...manifest,
      width: 20,
      height: 20,
    } as Manifest;
    const large = orbitZoomLimits(manifest);
    const tight = orbitZoomLimits(small);
    expect(tight.maxDistance).toBeLessThan(large.maxDistance);
  });
});