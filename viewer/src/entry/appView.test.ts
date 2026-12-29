import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  changeView,
  followHole,
  frameBounds,
  LANDING,
  mapClicksEdit,
  mapInsets,
  mapShortcutsActive,
  spotBriefing,
  visibleOverlays,
  type AppView,
} from "./appView";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf-8");

/** First pixel value matching the pattern at or after a marker. Throws when the stylesheet no longer has it. */
function cssPx(marker: string, pattern: RegExp): number {
  const start = css.indexOf(marker);
  const match = start < 0 ? null : pattern.exec(css.slice(start));
  if (!match) throw new Error(`styles.css has no ${pattern} after ${marker}`);
  return Number(match[1]);
}

/** Where styles.css puts the map toolbar on narrow screens, without a safe-area inset. */
function narrowToolbar(): { top: number; bottom: number } {
  const narrow = "/* 8 Narrow screens */";
  const gap = cssPx(narrow, /--shell-gap: (\d+)px/);
  // --shell-under: top padding, top bar, hole strip and two gaps.
  const top = gap + cssPx(narrow, /--shell-top-h: (\d+)px/) + cssPx(narrow, /--shell-rail-h: (\d+)px/) + gap * 2;
  const button = cssPx("/* Touch sizes.", /min-height: (\d+)px/);
  const padding = cssPx("\n.map-toolbar,\n.map-key {", /padding: (\d+)px/);
  const border = cssPx("\n.topbar,\n.hole-rail,", /border: (\d+)px/);
  return { top, bottom: top + button + (padding + border) * 2 };
}

const TOOLS: AppView = { screen: "tools" };
const briefing = (hole: number | null): AppView => ({ screen: "briefing", hole });

describe("view transitions", () => {
  it("takes each landing card to its destination", () => {
    expect(changeView(LANDING, "plan", { type: "play" })).toMatchObject({ view: briefing(null), mode: "plan" });
    // The planner is already the underlying mode, but leaving the landing view is still a change.
    expect(changeView(LANDING, "plan", { type: "tool", mode: "plan" })).toEqual({
      view: TOOLS,
      mode: "plan",
      openDrawer: true,
      fromTee: false,
    });
    expect(changeView(LANDING, "plan", { type: "tool", mode: "shot" })).toEqual({
      view: TOOLS,
      mode: "shot",
      openDrawer: true,
      fromTee: true,
    });
  });

  it("goes from the picker to a hole, then into either tool", () => {
    const picked = followHole(briefing(null), 6);
    expect(picked).toEqual(briefing(6));
    // Neither jump names a hole, so the app's selected hole stays as it is.
    expect(changeView(picked, "plan", { type: "tool", mode: "plan" })).toMatchObject({ view: TOOLS, fromTee: false });
    expect(changeView(picked, "plan", { type: "tool", mode: "shot" })).toMatchObject({ view: TOOLS, fromTee: true });
  });

  it("returns home from a tool or a briefing and drops any legacy mode", () => {
    for (const view of [TOOLS, briefing(6), briefing(null)])
      expect(changeView(view, "finder", { type: "home" })).toMatchObject({ view: LANDING, mode: "plan" });
    expect(changeView(LANDING, "plan", { type: "home" })).toBeNull();
  });

  it("switches tools without moving the ball or drawer, and ignores the current tab", () => {
    expect(changeView(TOOLS, "plan", { type: "tool", mode: "shot" })).toMatchObject({
      openDrawer: false,
      fromTee: false,
    });
    expect(changeView(TOOLS, "shot", { type: "tool", mode: "shot" })).toBeNull();
  });

  it("follows hole changes only while the briefing is open", () => {
    expect(followHole(briefing(6), 7)).toEqual(briefing(7));
    const same = briefing(6);
    expect(followHole(same, 6)).toBe(same);
    expect(followHole(same, "all")).toEqual(briefing(null));
    expect(followHole(TOOLS, 7)).toBe(TOOLS);
    expect(followHole(LANDING, 7)).toBe(LANDING);
  });
});

describe("overlay clearing", () => {
  const overlays = { zones: { hole: 6 }, optimalZones: { hole: 6 } };
  const none = { zones: null, optimalZones: null };

  it("draws both briefing overlays for the open hole", () => {
    expect(visibleOverlays(briefing(6), "plan", 6, overlays)).toEqual(overlays);
  });

  it("never draws one hole's overlays on another", () => {
    expect(visibleOverlays(briefing(7), "plan", 7, overlays)).toEqual(none);
    expect(visibleOverlays(TOOLS, "plan", 7, overlays)).toEqual(none);
    expect(visibleOverlays(TOOLS, "shot", "all", overlays)).toEqual(none);
  });

  it("clears them on the landing view, in the picker and in legacy modes", () => {
    expect(visibleOverlays(LANDING, "plan", 6, overlays)).toEqual(none);
    expect(visibleOverlays(briefing(null), "plan", 6, overlays)).toEqual(none);
    expect(visibleOverlays(TOOLS, "finder", 6, overlays)).toEqual(none);
  });

  it("keeps briefing zones out of the tools, which draw only their own targets", () => {
    for (const mode of ["plan", "shot"] as const)
      expect(visibleOverlays(TOOLS, mode, 6, overlays)).toEqual({ zones: null, optimalZones: { hole: 6 } });
  });
});

describe("Spot View", () => {
  it("shows the latest briefing for the open hole", () => {
    const loading = { hole: 6, status: "loading" };
    const ready = { hole: 6, status: "ready" };
    expect(spotBriefing(true, briefing(6), loading)).toBe(loading);
    expect(spotBriefing(true, briefing(6), ready)).toBe(ready);
  });

  it("stays closed until opened, and for another hole or view", () => {
    const ready = { hole: 6 };
    expect(spotBriefing(false, briefing(6), ready)).toBeNull();
    expect(spotBriefing(true, briefing(6), null)).toBeNull();
    for (const view of [briefing(7), briefing(null), TOOLS, LANDING])
      expect(spotBriefing(true, view, ready)).toBeNull();
  });
});

describe("map input", () => {
  it("edits balls and plans only in a tool", () => {
    expect(mapClicksEdit(TOOLS)).toBe(true);
    expect(mapClicksEdit(LANDING)).toBe(false);
    expect(mapClicksEdit(briefing(6))).toBe(false);
  });

  it("turns shortcuts off behind the landing view and any modal", () => {
    expect(mapShortcutsActive(TOOLS, false)).toBe(true);
    expect(mapShortcutsActive(briefing(6), false)).toBe(true);
    expect(mapShortcutsActive(TOOLS, true)).toBe(false);
    expect(mapShortcutsActive(LANDING, false)).toBe(false);
  });
});

describe("map framing", () => {
  const hole = { minX: 100, maxX: 200, minZ: 0, maxZ: 400, groundY: 12 };

  it("keeps the centre and span when nothing covers the map", () => {
    const framed = frameBounds(hole, 800, 800, { top: 0, right: 0, bottom: 0, left: 0 });
    expect(framed).toMatchObject({ minZ: 0, maxZ: 400, groundY: 12 });
    expect((framed.minX + framed.maxX) / 2).toBeCloseTo(150);
  });

  /** Project the way the top-down camera does: 42° field of view at 1.8 × the span. */
  function briefingView(width: number, height: number) {
    const insets = mapInsets(width, height, { view: briefing(6), drawer: false, developer: false });
    const framed = frameBounds(hole, width, height, insets);
    const span = Math.max(framed.maxZ - framed.minZ, ((framed.maxX - framed.minX) * height) / width);
    const metersPerPixel = (2 * Math.tan((21 * Math.PI) / 180) * 1.8 * span) / height;
    const px = (x: number) => width / 2 + (x - (framed.minX + framed.maxX) / 2) / metersPerPixel;
    const py = (z: number) => height / 2 + (z - (framed.minZ + framed.maxZ) / 2) / metersPerPixel;
    return { insets, px, py };
  }

  it("keeps the hole below the map toolbar at 390 × 844", () => {
    const toolbar = narrowToolbar();
    expect(toolbar).toEqual({ top: 180, bottom: 232 });
    const { insets, py } = briefingView(390, 844);
    expect(insets.top).toBeGreaterThanOrEqual(toolbar.bottom);
    expect(py(hole.minZ)).toBeGreaterThan(toolbar.bottom);
    expect(py(hole.maxZ)).toBeLessThan(844 - insets.bottom);
  });

  it.each([
    [1440, 900],
    [390, 844],
  ])("fits the hole clear of the briefing at %i × %i", (width, height) => {
    const { insets, px, py } = briefingView(width, height);
    expect(px(hole.minX)).toBeGreaterThan(insets.left);
    expect(px(hole.maxX)).toBeLessThan(width - insets.right);
    expect(py(hole.minZ)).toBeGreaterThan(insets.top);
    expect(py(hole.maxZ)).toBeLessThan(height - insets.bottom);
  });
});
