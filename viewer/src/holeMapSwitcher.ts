import type { ParsedFeaturePolygon } from "./features";

/** Holes shown on the map switcher (playing card numbers 1–18 only). */
export const MAP_HOLE_SWITCHER_HOLES: readonly number[] = Array.from({ length: 18 }, (_, index) => index + 1);

/** Hole numbers that appear on at least one published playing polygon. */
export function playingHolesOnMap(polygons: ParsedFeaturePolygon[]): ReadonlySet<number> {
  const holes = new Set<number>();
  for (const polygon of polygons) {
    const hole = polygon.hole;
    if (hole != null && hole >= 1 && hole <= 18) holes.add(hole);
  }
  return holes;
}

export function holeHasPlayingPolygons(polygons: ParsedFeaturePolygon[], hole: number): boolean {
  return playingHolesOnMap(polygons).has(hole);
}

/** Accessible name and title for a map hole button; holes without polygons stay selectable (T74). */
export function formatMapHoleSwitcherLabel(hole: number, hasPlayingPolygons: boolean): string {
  if (hasPlayingPolygons) return `Hole ${hole}`;
  return `Hole ${hole}, not on the hand map`;
}