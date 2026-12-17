import type { Sample, Manifest } from "./geo";
import { projectToWgs84 } from "./geo";
import type { PlayedShot } from "./round";
import { playServerOfflineMessage, roundButtonDisabled, type RoundActionState } from "./roundHints";

export const PLAY_FROM_REST_MESSAGE = "Next start is the rest. Launch is still an assumption.";
export const DROP_SUCCESS_MESSAGE = "Drop recorded. The ball moved to the clicked point.";

export function shouldIgnorePlayFromRestClick(state: RoundActionState): boolean {
  return roundButtonDisabled("playFromRest", state);
}

export function shouldIgnoreDropClick(state: RoundActionState): boolean {
  return roundButtonDisabled("drop", state);
}

/** Copies the fired shot rest into the next round start sample (analysis-grid coordinates). */
export function startSampleFromPlayedRest(shot: PlayedShot, manifest: Manifest): Sample {
  const rest = shot.drop ?? shot.rest;
  const [longitude, latitude] = projectToWgs84(manifest.crs_horizontal, rest.easting, rest.northing);
  const spacingX = manifest.spacing_m.x_east;
  const spacingY = manifest.spacing_m.y_north;
  const col = rest.local_x_m / spacingX;
  const row = rest.local_z_m / -spacingY;
  return {
    easting: rest.easting,
    northing: rest.northing,
    longitude,
    latitude,
    elevation: rest.elevation_m ?? null,
    xEast: rest.local_x_m,
    zSouth: rest.local_z_m,
    row,
    col,
  };
}

export interface PlayFromRestResult {
  start: Sample;
  message: string;
}

export function applyPlayFromRest(shot: PlayedShot, manifest: Manifest): PlayFromRestResult {
  return {
    start: startSampleFromPlayedRest(shot, manifest),
    message: shot.drop ? "One penalty stroke. Next start is the nearest playable drop." : PLAY_FROM_REST_MESSAGE,
  };
}

export function buildDropRequestBody(sample: Sample, aimDeg: number, hole: number | null): Record<string, unknown> {
  return {
    easting: sample.easting,
    northing: sample.northing,
    aim_azimuth_deg: aimDeg,
    hole,
  };
}

export interface DropAttemptPlan {
  body: Record<string, unknown>;
  /** Start position before the server answers; restore if the drop is rejected. */
  priorStart: Sample | null;
}

export function planDropAttempt(
  sample: Sample,
  aimDeg: number,
  hole: number | null,
  priorStart: Sample | null,
): DropAttemptPlan {
  return {
    body: buildDropRequestBody(sample, aimDeg, hole),
    priorStart,
  };
}

export interface DropOutcome {
  dropError: string | null;
  successMessage: string | null;
  /** Set only when the server accepted the drop. */
  nextStart: Sample | null;
}

export function dropServerOfflineOutcome(courseId: string): DropOutcome {
  return {
    dropError: playServerOfflineMessage(courseId),
    successMessage: null,
    nextStart: null,
  };
}

export function dropSucceededOutcome(sample: Sample): DropOutcome {
  return {
    dropError: null,
    successMessage: DROP_SUCCESS_MESSAGE,
    nextStart: sample,
  };
}

export function dropFailedOutcome(error: unknown): DropOutcome {
  const message = error instanceof Error ? error.message : String(error);
  return {
    dropError: message,
    successMessage: null,
    nextStart: null,
  };
}
