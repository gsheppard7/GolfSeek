import { describe, expect, it } from "vitest";
import {
  boundsFromSurfacePolygons,
  buildReplayCameraPoints,
  courseBoundsCenter,
  courseOrbitFrame,
  EYE_HEIGHT_M,
  eyeLookPoint,
  eyeWorldY,
  formatCameraModeNote,
  formatHoleNotOnMapNote,
  holeOrbitFrame,
  reduceCameraCommand,
  reduceCameraView,
  replayCameraPose,
  shouldIgnoreEyeClick,
  shouldIgnoreReplayClick,
  type CameraView,
} from "./roundCamera";
import type { ParsedFeaturePolygon } from "./features";
import type { Manifest } from "./geo";
import type { RoundActionState } from "./roundHints";
import type { PlayedShot } from "./round";

const ready: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: true,
  playServerOk: true,
  busy: false,
};

const orbit: CameraView = { mode: "orbit" };

describe("reduceCameraCommand", () => {
  it("keeps orbit view identity when already orbiting", () => {
    const current: CameraView = { mode: "orbit" };
    const result = reduceCameraCommand(current, { type: "orbit" });
    expect(result.view).toBe(current);
    expect(result.leftNonOrbitMode).toBe(false);
  });

  it("returns to orbit once from eye or replay without implying a reframe", () => {
    const eye: CameraView = { mode: "eye", x: 10, z: 20, groundY: 5, aimDegFromEast: 90 };
    const replay: CameraView = {
      mode: "replay",
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 10, y: 1, z: 0 },
      ],
    };
    expect(reduceCameraCommand(eye, { type: "orbit" })).toEqual({
      view: { mode: "orbit" },
      leftNonOrbitMode: true,
    });
    expect(reduceCameraCommand(replay, { type: "orbit" })).toEqual({
      view: { mode: "orbit" },
      leftNonOrbitMode: true,
    });
  });
});

describe("reduceCameraView", () => {
  it("returns orbit from eye or replay", () => {
    const eye: CameraView = { mode: "eye", x: 10, z: 20, groundY: 5, aimDegFromEast: 90 };
    const replay: CameraView = {
      mode: "replay",
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 10, y: 1, z: 0 },
      ],
    };
    expect(reduceCameraView(eye, { type: "orbit" })).toEqual({ mode: "orbit" });
    expect(reduceCameraView(replay, { type: "orbit" })).toEqual({ mode: "orbit" });
  });

  it("enters eye height with grid ground and aim", () => {
    const next = reduceCameraView(orbit, {
      type: "eye",
      x: 100,
      z: 200,
      groundY: 12.5,
      aimDegFromEast: 45,
    });
    expect(next).toEqual({
      mode: "eye",
      x: 100,
      z: 200,
      groundY: 12.5,
      aimDegFromEast: 45,
    });
  });

  it("enters replay when at least two tracer points exist", () => {
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 50, y: 2, z: 10 },
    ];
    expect(reduceCameraView(orbit, { type: "replay", points })).toEqual({ mode: "replay", points });
  });
});

describe("camera prerequisites", () => {
  it("blocks eye without start or aim and replay without a shot", () => {
    expect(shouldIgnoreEyeClick({ ...ready, hasStart: false })).toBe(true);
    expect(shouldIgnoreEyeClick({ ...ready, hasAim: false })).toBe(true);
    expect(shouldIgnoreReplayClick({ ...ready, hasFiredShot: false })).toBe(true);
    expect(shouldIgnoreEyeClick(ready)).toBe(false);
    expect(shouldIgnoreReplayClick(ready)).toBe(false);
  });
});

describe("eye height geometry", () => {
  it("offsets eye position by 1.7 m above grid ground", () => {
    expect(eyeWorldY(8)).toBeCloseTo(8 + EYE_HEIGHT_M);
    expect(EYE_HEIGHT_M).toBe(1.7);
  });

  it("looks along aim in the east–south plane", () => {
    const look = eyeLookPoint(0, 0, 5, 0, 10);
    expect(look.x).toBeCloseTo(10);
    expect(look.z).toBeCloseTo(0);
    expect(look.y).toBeCloseTo(6.2);
  });
});

describe("replayCameraPose", () => {
  const points = [
    { x: 0, y: 0, z: 0 },
    { x: 100, y: 0, z: 0 },
  ];

  it("starts at the first segment when progress is zero", () => {
    const pose = replayCameraPose(points, 0);
    expect(pose).not.toBeNull();
    expect(pose!.lookAt.x).toBeCloseTo(0);
    expect(pose!.lookAt.z).toBeCloseTo(0);
  });

  it("returns null when the tracer is too short", () => {
    expect(replayCameraPose([{ x: 0, y: 0, z: 0 }], 0)).toBeNull();
  });
});

describe("formatCameraModeNote", () => {
  it("names orbit, eye, and replay modes distinctly", () => {
    expect(formatCameraModeNote({ mode: "orbit" })).toMatch(/whole course/i);
    expect(formatCameraModeNote({ mode: "eye", x: 0, z: 0, groundY: 0, aimDegFromEast: 0 })).toMatch(/Behind the ball/i);
    expect(formatCameraModeNote({ mode: "replay", points: [] })).toMatch(/Replay tracer/i);
  });
});

describe("boundsFromSurfacePolygons", () => {
  const stubPolygon = (points: { x: number; z: number }[], hole = 1): ParsedFeaturePolygon => ({
    id: "test",
    canonicalClass: "fairway",
    displayClass: "fairway",
    hole,
    rings: {
      outer: points.map((p) => ({ x: p.x, y: p.z } as { x: number; y: number })),
      holes: [],
    },
  });

  it("returns null for an empty polygon list", () => {
    expect(boundsFromSurfacePolygons([])).toBeNull();
  });

  it("unions outer-ring vertices in local X and Z south", () => {
    const bounds = boundsFromSurfacePolygons([
      stubPolygon([
        { x: 100, z: 200 },
        { x: 300, z: 250 },
        { x: 280, z: 400 },
      ]),
    ]);
    expect(bounds).toEqual({ minX: 100, maxX: 300, minZ: 200, maxZ: 400 });
  });
});

describe("holeOrbitFrame", () => {
  const bounds = { minX: 100, maxX: 300, minZ: 200, maxZ: 400 };

  it("targets the polygon centroid, not the course origin", () => {
    const frame = holeOrbitFrame(bounds, false);
    expect(frame.target.x).toBeCloseTo(200);
    expect(frame.target.z).toBeCloseTo(300);
    expect(frame.target.x).not.toBeCloseTo(0);
    expect(frame.target.z).not.toBeCloseTo(0);
  });

  it("keeps the camera above the ground plane", () => {
    const frame = holeOrbitFrame(bounds, false);
    expect(frame.position.y).toBeGreaterThanOrEqual(400);
  });
});

describe("formatHoleNotOnMapNote", () => {
  it("names the hole and says the camera was not moved", () => {
    expect(formatHoleNotOnMapNote(12)).toMatch(/Hole 12/i);
    expect(formatHoleNotOnMapNote(12)).toMatch(/not on the map/i);
    expect(formatHoleNotOnMapNote(12)).toMatch(/not moved/i);
  });
});

describe("courseOrbitFrame", () => {
  const manifest = {
    width: 100,
    height: 80,
    spacing_m: { x_east: 2, y_north: -2 },
  } as Manifest;

  it("targets the grid center from manifest bounds", () => {
    const center = courseBoundsCenter(manifest);
    expect(center.x).toBe(99);
    expect(center.z).toBe(79);
    const frame = courseOrbitFrame(manifest, false);
    expect(frame.target).toEqual({ x: center.x, y: 0, z: center.z });
  });

  it("keeps the camera above the ground plane in perspective and top-down modes", () => {
    const perspective = courseOrbitFrame(manifest, false);
    expect(perspective.position.y).toBeGreaterThan(perspective.target.y);
    expect(perspective.position.y).toBeGreaterThanOrEqual(400);
    const topDown = courseOrbitFrame(manifest, true);
    expect(topDown.position.y).toBeGreaterThan(topDown.target.y);
    expect(topDown.up.z).toBe(-1);
  });
});

describe("buildReplayCameraPoints", () => {
  it("samples analysis-grid height along the shot path", () => {
    const manifest = {
      width: 3,
      height: 3,
      spacing_m: { x_east: 10, y_north: -10 },
      base_elevation_m: 100,
      render_spacing_m: 10,
    } as const;
    const elevation = new Float32Array([100, 100, 100, 100, 110, 100, 100, 100, 100]);
    const mask = new Uint8Array(9).fill(1);
    const shot = {
      carry_m: 10,
      launch_assumptions: { speed_m_s: 45, launch_angle_deg: 12, aim_azimuth_deg_from_east: 0 },
      start: { local_x_m: 0, local_z_m: 0, easting: 0, northing: 0 },
      first_contact: { local_x_m: 10, local_z_m: 0 },
      rest: { local_x_m: 10, local_z_m: 0, easting: 10, northing: 0, surface_class: "fairway" },
    } as PlayedShot;
    const points = buildReplayCameraPoints(manifest, elevation, mask, shot);
    expect(points.length).toBeGreaterThan(1);
    expect(points[0].y).toBe(0);
  });
});