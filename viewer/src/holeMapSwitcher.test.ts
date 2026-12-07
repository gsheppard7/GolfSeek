import { describe, expect, it } from "vitest";
import type { ParsedFeaturePolygon } from "./features";
import {
  formatMapHoleSwitcherLabel,
  holeHasPlayingPolygons,
  MAP_HOLE_SWITCHER_HOLES,
  playingHolesOnMap,
} from "./holeMapSwitcher";

const stubPolygon = (hole: number | null): ParsedFeaturePolygon => ({
  id: `h-${hole}`,
  displayClass: "fairway",
  canonicalClass: "fairway",
  hole,
  rings: { outer: [], holes: [] },
});

describe("map hole switcher (T105, T74)", () => {
  it("lists holes 1 through 18", () => {
    expect(MAP_HOLE_SWITCHER_HOLES).toHaveLength(18);
    expect(MAP_HOLE_SWITCHER_HOLES[0]).toBe(1);
    expect(MAP_HOLE_SWITCHER_HOLES[17]).toBe(18);
  });

  it("labels holes on the hand map without extra text", () => {
    expect(formatMapHoleSwitcherLabel(4, true)).toBe("Hole 4");
    expect(formatMapHoleSwitcherLabel(9, true)).toBe("Hole 9");
  });

  it("labels holes 10–18 without polygons as not on the hand map (T74)", () => {
    for (let hole = 10; hole <= 18; hole += 1) {
      expect(formatMapHoleSwitcherLabel(hole, false)).toBe(`Hole ${hole}, not on the hand map`);
    }
    expect(formatMapHoleSwitcherLabel(12, false)).toContain("Hole 12");
  });

  it("derives which holes have polygons from feature properties", () => {
    const polygons = [stubPolygon(1), stubPolygon(1), stubPolygon(3), stubPolygon(null)];
    expect([...playingHolesOnMap(polygons)].sort((a, b) => a - b)).toEqual([1, 3]);
    expect(holeHasPlayingPolygons(polygons, 2)).toBe(false);
    expect(holeHasPlayingPolygons(polygons, 3)).toBe(true);
  });
});