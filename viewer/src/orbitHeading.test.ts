import { describe, expect, it } from "vitest";
import {
  formatCompassLabel,
  northUpOrbitPose,
  orbitHeadingDegFromNorth,
} from "./orbitHeading";
import { courseOrbitFrame, holeOrbitFrame } from "./roundCamera";
import type { Manifest } from "./geo";

const manifest = {
  width: 100,
  height: 80,
  spacing_m: { x_east: 2, y_north: -2 },
} as Manifest;

describe("orbitHeadingDegFromNorth", () => {
  it("is zero for default north-up top-down and oblique course frames", () => {
    const oblique = courseOrbitFrame(manifest, false);
    expect(
      orbitHeadingDegFromNorth(
        oblique.target.x,
        oblique.target.z,
        oblique.position.x,
        oblique.position.z,
        false,
      ),
    ).toBeCloseTo(0, 5);
    const top = courseOrbitFrame(manifest, true);
    expect(
      orbitHeadingDegFromNorth(top.target.x, top.target.z, top.position.x, top.position.z, true),
    ).toBeCloseTo(0, 5);
  });

  it("is zero for top-down hole framing", () => {
    const bounds = { minX: 100, maxX: 300, minZ: 200, maxZ: 400 };
    const frame = holeOrbitFrame(bounds, true);
    expect(
      orbitHeadingDegFromNorth(
        frame.target.x,
        frame.target.z,
        frame.position.x,
        frame.position.z,
        true,
      ),
    ).toBeCloseTo(0, 5);
  });

  it("increases clockwise when the camera orbits east around the target in top-down mode", () => {
    const targetX = 200;
    const targetZ = 300;
    const h = 50;
    const headingEast = orbitHeadingDegFromNorth(targetX, targetZ, targetX + h, targetZ, true);
    expect(headingEast).toBeCloseTo(90, 3);
  });

  it("returns north-up pose with the same target after reset", () => {
    const targetX = 500;
    const targetY = 0;
    const targetZ = 800;
    const rotated = { x: targetX + 120, y: 600, z: targetZ - 40 };
    const reset = northUpOrbitPose(targetX, targetY, targetZ, rotated.x, rotated.y, rotated.z, false);
    expect(reset.position.x).not.toBeCloseTo(rotated.x);
    expect(
      orbitHeadingDegFromNorth(targetX, targetZ, reset.position.x, reset.position.z, false),
    ).toBeCloseTo(0, 4);
    expect(reset.up).toEqual({ x: 0, y: 1, z: 0 });
  });
});

describe("northUpOrbitPose", () => {
  it("stacks the camera above the target in top-down mode without shifting the target", () => {
    const reset = northUpOrbitPose(100, 0, 200, 130, 900, 240, true);
    expect(reset.position.x).toBeCloseTo(100);
    expect(reset.position.z).toBeCloseTo(200);
    expect(reset.position.y).toBeGreaterThan(0);
    expect(reset.up.z).toBe(-1);
  });
});

describe("formatCompassLabel", () => {
  it("shows rounded heading degrees", () => {
    expect(formatCompassLabel(12.4)).toBe("N · 12°");
  });
});