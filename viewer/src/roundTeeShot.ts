import type { Manifest, Sample } from "./geo";
import { sampleGrid } from "./geo";
import type { RoundClickState } from "./roundClick";
import {
  aimPointFromStoredTeeShot,
  eastingNorthingToLocal,
  type StoredTeeShotRecord,
} from "./teeShot";

export const USE_TEE_SHOT_BUTTON_LABEL = "Use tee shot";

export const NO_HAND_MAP_TEE_MESSAGE =
  "The hand map has no tee for this hole. Click the terrain to set a start.";

export const LOAD_TEE_SHOT_SUCCESS_MESSAGE =
  "Stored tee shot copied to the round. Fire when ready; terrain clicks override it.";

export interface StoredTeeRoundAnchor {
  startEasting: number;
  startNorthing: number;
  aimEasting: number;
  aimNorthing: number;
}

export type StoredTeeOverridePart = "start" | "aim" | "both";

export function sampleAtEastingNorthing(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  easting: number,
  northing: number,
): Sample | null {
  const { local_x_m, local_z_m } = eastingNorthingToLocal(manifest, easting, northing);
  const sample = sampleGrid(manifest, elevation, mask, local_x_m, local_z_m);
  if (sample.elevation == null) return null;
  return sample;
}

export function storedTeeRoundAnchorFromRecord(record: StoredTeeShotRecord): StoredTeeRoundAnchor {
  const aim = aimPointFromStoredTeeShot(record);
  return {
    startEasting: record.start.easting,
    startNorthing: record.start.northing,
    aimEasting: aim.easting,
    aimNorthing: aim.northing,
  };
}

function crsPointsMatch(aE: number, aN: number, bE: number, bN: number, tol = 0.05): boolean {
  return Math.abs(aE - bE) <= tol && Math.abs(aN - bN) <= tol;
}

/** Returns which stored tee coordinates were replaced, or null when still on the loaded tee shot. */
export function storedTeeOverrideFromRoundState(
  anchor: StoredTeeRoundAnchor,
  state: RoundClickState,
): StoredTeeOverridePart | null {
  if (!state.start) return null;
  const startMatch = crsPointsMatch(
    anchor.startEasting,
    anchor.startNorthing,
    state.start.easting,
    state.start.northing,
  );
  const aimMatch =
    state.aim != null &&
    crsPointsMatch(anchor.aimEasting, anchor.aimNorthing, state.aim.easting, state.aim.northing);
  if (!state.aim) {
    return startMatch ? null : "start";
  }
  if (startMatch && aimMatch) return null;
  if (!startMatch && !aimMatch) return "both";
  return startMatch ? "aim" : "start";
}

export type LoadStoredTeeShotResult =
  | {
      kind: "ok";
      start: Sample;
      aim: Sample;
      anchor: StoredTeeRoundAnchor;
      message: string;
    }
  | { kind: "missing_tee"; message: string }
  | { kind: "no_record"; message: string }
  | { kind: "grid"; message: string };

export function loadStoredTeeShotAttempt(
  _hole: number,
  record: StoredTeeShotRecord | null,
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
): LoadStoredTeeShotResult {
  if (!record) {
    return { kind: "missing_tee", message: NO_HAND_MAP_TEE_MESSAGE };
  }
  const aimCrs = aimPointFromStoredTeeShot(record);
  const start = sampleAtEastingNorthing(manifest, elevation, mask, record.start.easting, record.start.northing);
  const aim = sampleAtEastingNorthing(manifest, elevation, mask, aimCrs.easting, aimCrs.northing);
  if (!start || !aim) {
    return { kind: "grid", message: "Stored tee shot is outside the analysis grid here." };
  }
  const anchor = storedTeeRoundAnchorFromRecord(record);
  return {
    kind: "ok",
    start,
    aim,
    anchor,
    message: LOAD_TEE_SHOT_SUCCESS_MESSAGE,
  };
}