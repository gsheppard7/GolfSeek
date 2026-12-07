import type { PlayedShot } from "./round";
import { roundButtonDisabled, type RoundActionState } from "./roundHints";

export const FIRE_SHOT_LABEL = "Fire shot";
export const FIRE_SHOT_BUSY_LABEL = "Firing…";

export function fireShotButtonLabel(busy: boolean, busyAction: "fire" | "cloud" | "guide" | null = null): string {
  return busy && busyAction === "fire" ? FIRE_SHOT_BUSY_LABEL : FIRE_SHOT_LABEL;
}

/** Ignores duplicate clicks while a shot request is in flight or prerequisites are missing. */
export function shouldIgnoreFireShotClick(state: RoundActionState): boolean {
  if (state.busy) return true;
  return roundButtonDisabled("fire", state);
}

export interface ShotResultLine {
  term: string;
  detail: string;
}

export function playedShotResultLines(shot: PlayedShot): ShotResultLine[] {
  const slope = shot.rest.slope;
  const slopeDetail = slope
    ? `${slope.slope_deg.toFixed(1)}° · ${slope.slope_percent.toFixed(1)}% · downhill ${slope.downhill_azimuth_deg_from_north.toFixed(0)}° from north`
    : "unavailable";
  const lines: ShotResultLine[] = [
    { term: "Carry", detail: `${shot.carry_m.toFixed(1)} m` },
    {
      term: "Rest",
      detail: `${shot.rest.easting.toFixed(1)}, ${shot.rest.northing.toFixed(1)} · ${shot.rest.surface_class}`,
    },
    {
      term: "Rest elevation",
      detail: shot.rest.elevation_m == null ? "nodata" : `${shot.rest.elevation_m.toFixed(2)} m`,
    },
    { term: "Rest slope", detail: slopeDetail },
  ];
  if (shot.club_id) {
    lines.push({ term: "Club used", detail: shot.club_id });
  }
  return lines;
}

export type FireShotUiPhase = "idle" | "busy" | "error" | "result";

export function fireShotUiPhase(state: RoundActionState, shotError: string | null, hasShot: boolean): FireShotUiPhase {
  if (state.busy) return "busy";
  if (shotError) return "error";
  if (hasShot) return "result";
  return "idle";
}