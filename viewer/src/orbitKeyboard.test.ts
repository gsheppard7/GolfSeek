import { describe, expect, it } from "vitest";
import {
  applyOrbitPanNudge,
  applyOrbitZoomDolly,
  isMapKeyboardBlocked,
  mapKeyboardEffect,
  MAP_KEYBOARD_SHORTCUTS_NOTE,
  ORBIT_KEYBOARD_PAN_STEP_M,
  orbitKeyboardCommand,
} from "./orbitKeyboard";
import { analysisGridBoundsXZ } from "./orbitClamp";
import type { Manifest } from "./geo";

const manifest = {
  width: 50,
  height: 40,
  spacing_m: { x_east: 2, y_north: -2 },
  render_spacing_m: 3,
} as Manifest;

const bounds = analysisGridBoundsXZ(manifest);

function focusStub(tagName: string, isContentEditable = false): Element {
  return { tagName, isContentEditable } as Element;
}

describe("isMapKeyboardBlocked", () => {
  it("blocks input and select, allows the map root", () => {
    expect(isMapKeyboardBlocked(focusStub("input"))).toBe(true);
    expect(isMapKeyboardBlocked(focusStub("select"))).toBe(true);
    expect(isMapKeyboardBlocked(focusStub("textarea"))).toBe(true);
    expect(isMapKeyboardBlocked(focusStub("div", true))).toBe(true);
    expect(isMapKeyboardBlocked(focusStub("button"))).toBe(false);
    expect(isMapKeyboardBlocked(null)).toBe(false);
  });
});

describe("orbitKeyboardCommand", () => {
  it("maps arrows to pan steps in the east–south frame", () => {
    expect(orbitKeyboardCommand("ArrowUp")).toEqual({
      type: "pan",
      deltaEastM: 0,
      deltaSouthM: -ORBIT_KEYBOARD_PAN_STEP_M,
    });
    expect(orbitKeyboardCommand("ArrowRight")?.type).toBe("pan");
  });

  it("maps minus, equals, R, and Escape", () => {
    expect(orbitKeyboardCommand("-")).toEqual({ type: "zoom", direction: "out" });
    expect(orbitKeyboardCommand("=")).toEqual({ type: "zoom", direction: "in" });
    expect(orbitKeyboardCommand("R")).toEqual({ type: "resetView" });
    expect(orbitKeyboardCommand("Escape")).toEqual({ type: "orbit" });
  });
});

describe("mapKeyboardEffect", () => {
  it("returns none when an input is focused", () => {
    expect(mapKeyboardEffect("ArrowLeft", focusStub("input"))).toEqual({ type: "none" });
    expect(mapKeyboardEffect("=", focusStub("select"))).toEqual({ type: "none" });
  });

  it("returns pan when focus is not in a field", () => {
    expect(mapKeyboardEffect("ArrowDown", focusStub("main"))).toEqual({
      type: "pan",
      deltaEastM: 0,
      deltaSouthM: ORBIT_KEYBOARD_PAN_STEP_M,
    });
  });
});

describe("applyOrbitPanNudge", () => {
  it("moves target and camera together and clamps to the grid", () => {
    const moved = applyOrbitPanNudge(10, 20, 110, 220, 500, 0, bounds);
    expect(moved.targetX).toBe(bounds.maxX);
    expect(moved.cameraX).toBe(110 + (bounds.maxX - 10));
  });
});

describe("applyOrbitZoomDolly", () => {
  it("respects zoom distance limits", () => {
    const target = { x: 0, y: 0, z: 0 };
    const limits = { minDistance: 20, maxDistance: 200 };
    const far = applyOrbitZoomDolly(target.x, target.y, target.z, 0, 0, 190, "in", limits);
    expect(Math.hypot(far.cameraX, far.cameraY, far.cameraZ)).toBeLessThanOrEqual(200 + 1e-6);
    const near = applyOrbitZoomDolly(target.x, target.y, target.z, 0, 25, 0, "out", limits);
    expect(Math.hypot(near.cameraX, near.cameraY, near.cameraZ)).toBeGreaterThanOrEqual(20 - 1e-6);
  });
});

describe("MAP_KEYBOARD_SHORTCUTS_NOTE", () => {
  it("names the shortcuts for the panel", () => {
    expect(MAP_KEYBOARD_SHORTCUTS_NOTE).toMatch(/arrow/i);
    expect(MAP_KEYBOARD_SHORTCUTS_NOTE).toMatch(/R reset/i);
  });
});