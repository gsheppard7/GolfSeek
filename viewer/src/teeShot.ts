import type { Manifest } from "./geo";
import type { HoleShotResult } from "./shot";
import { localGroundYOffset } from "./shot";

/** One record from `data/processed/<course>/tee-shots.json` (shot 1 or 2). */
export interface StoredTeeShotRecord {
  assumptions: boolean;
  verified: boolean;
  shot: number;
  hole: number;
  note: string;
  launch_assumptions: {
    speed_m_s: number;
    launch_angle_deg: number;
    aim_azimuth_deg_from_east: number;
    aim_note?: string;
  };
  start: {
    easting: number;
    northing: number;
    surface_class: string;
  };
  carry_m: number;
  rest: {
    easting: number;
    northing: number;
    surface_class: string;
  };
  distance_to_green_m: number;
  tee_distance_to_green_m?: number;
  left_fairway?: boolean;
}

export interface TeeShotsFile {
  assumptions: boolean;
  verified: boolean;
  note: string;
  course_id: string;
  missing_holes: number[];
  shots: StoredTeeShotRecord[];
}

export interface StoredTeeShotMarkerPoint {
  xEast: number;
  zSouth: number;
  groundY: number;
}

export interface StoredTeeShotMarkerLayout {
  tee: StoredTeeShotMarkerPoint;
  aim: StoredTeeShotMarkerPoint;
  line: [number, number, number][] | null;
  distanceLabel: { position: [number, number, number]; text: string } | null;
}

export const STORED_TEE_SHOT_PANEL_NOTE =
  "Stored tee shot from tee-shots.json. Launch numbers are terrain physics assumptions, not measured flight.";

export function localToEastingNorthing(
  manifest: Manifest,
  localX: number,
  localZ: number,
): { easting: number; northing: number } {
  const origin = manifest.origin_pixel_center_m;
  return {
    easting: origin.easting + localX,
    northing: origin.northing - localZ,
  };
}

export function eastingNorthingToLocal(
  manifest: Manifest,
  easting: number,
  northing: number,
): { local_x_m: number; local_z_m: number } {
  const origin = manifest.origin_pixel_center_m;
  return {
    local_x_m: easting - origin.easting,
    local_z_m: origin.northing - northing,
  };
}

/** 0° east, positive turns toward south (matches Python `aim_azimuth_rad_from_projected_delta`). */
export function deltaFromAimAzimuthDeg(aimDeg: number, distanceM: number): { deltaE: number; deltaN: number } {
  const rad = (aimDeg * Math.PI) / 180;
  return {
    deltaE: distanceM * Math.cos(rad),
    deltaN: -distanceM * Math.sin(rad),
  };
}

export function teeShotsForHole(file: TeeShotsFile | null, hole: number): StoredTeeShotRecord[] {
  if (!file) return [];
  return file.shots.filter((entry) => entry.hole === hole).sort((a, b) => a.shot - b.shot);
}

export function teeShotForHole(file: TeeShotsFile | null, hole: number, shot = 1): StoredTeeShotRecord | null {
  return teeShotsForHole(file, hole).find((entry) => entry.shot === shot) ?? null;
}

export function parseTeeShotsPayload(text: string): TeeShotsFile | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return JSON.parse(trimmed) as TeeShotsFile;
}

export async function loadTeeShots(courseId: string): Promise<TeeShotsFile | null> {
  const response = await fetch(`/courses/${courseId}/tee-shots.json`);
  if (response.status === 404) return null;
  if (!response.ok) return null;
  const text = await response.text();
  return parseTeeShotsPayload(text);
}

/** Approximate first ground contact along the stored aim and carry for path drawing. */
export function firstContactFromStoredTeeShot(
  record: StoredTeeShotRecord,
  manifest: Manifest,
): { local_x_m: number; local_z_m: number; easting: number; northing: number } {
  const aimDeg = record.launch_assumptions.aim_azimuth_deg_from_east;
  const { deltaE, deltaN } = deltaFromAimAzimuthDeg(aimDeg, record.carry_m);
  const easting = record.start.easting + deltaE;
  const northing = record.start.northing + deltaN;
  const local = eastingNorthingToLocal(manifest, easting, northing);
  return { ...local, easting, northing };
}

export function teeShotToHoleShotResult(record: StoredTeeShotRecord, manifest: Manifest): HoleShotResult {
  const startLocal = eastingNorthingToLocal(manifest, record.start.easting, record.start.northing);
  const restLocal = eastingNorthingToLocal(manifest, record.rest.easting, record.rest.northing);
  const contact = firstContactFromStoredTeeShot(record, manifest);
  return {
    note: record.note,
    hole: record.hole,
    launch_assumptions: {
      speed_m_s: record.launch_assumptions.speed_m_s,
      launch_angle_deg: record.launch_assumptions.launch_angle_deg,
      aim_azimuth_deg_from_east: record.launch_assumptions.aim_azimuth_deg_from_east,
      aim_note: record.launch_assumptions.aim_note,
    },
    start: {
      ...startLocal,
      easting: record.start.easting,
      northing: record.start.northing,
    },
    first_contact: {
      local_x_m: contact.local_x_m,
      local_z_m: contact.local_z_m,
    },
    rest: {
      ...restLocal,
      easting: record.rest.easting,
      northing: record.rest.northing,
      surface_class: record.rest.surface_class,
    },
    carry_m: record.carry_m,
  };
}

export function aimPointFromStoredTeeShot(record: StoredTeeShotRecord): {
  easting: number;
  northing: number;
} {
  const dist = record.tee_distance_to_green_m ?? Math.max(record.carry_m, 25);
  const aimDeg = record.launch_assumptions.aim_azimuth_deg_from_east;
  const { deltaE, deltaN } = deltaFromAimAzimuthDeg(aimDeg, Math.max(dist, 1));
  return {
    easting: record.start.easting + deltaE,
    northing: record.start.northing + deltaN,
  };
}

export function buildStoredTeeShotMarkerLayout(
  record: StoredTeeShotRecord,
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
): StoredTeeShotMarkerLayout {
  const teeLocal = eastingNorthingToLocal(manifest, record.start.easting, record.start.northing);
  const aimCrs = aimPointFromStoredTeeShot(record);
  const aimLocal = eastingNorthingToLocal(manifest, aimCrs.easting, aimCrs.northing);
  const lift = 0.65;
  const tee: StoredTeeShotMarkerPoint = {
    xEast: teeLocal.local_x_m,
    zSouth: teeLocal.local_z_m,
    groundY: localGroundYOffset(manifest, elevation, mask, teeLocal.local_x_m, teeLocal.local_z_m) + lift,
  };
  const aim: StoredTeeShotMarkerPoint = {
    xEast: aimLocal.local_x_m,
    zSouth: aimLocal.local_z_m,
    groundY: localGroundYOffset(manifest, elevation, mask, aimLocal.local_x_m, aimLocal.local_z_m) + lift,
  };
  const line: [number, number, number][] = [
    [tee.xEast, tee.groundY, tee.zSouth],
    [aim.xEast, aim.groundY, aim.zSouth],
  ];
  const teeToGreenM = record.tee_distance_to_green_m;
  const distanceLabel =
    teeToGreenM != null && Number.isFinite(teeToGreenM)
      ? {
          position: [
            (tee.xEast + aim.xEast) / 2,
            (tee.groundY + aim.groundY) / 2 + 1.1,
            (tee.zSouth + aim.zSouth) / 2,
          ] as [number, number, number],
          text: `Aim ${(teeToGreenM / 0.9144).toFixed(0)} yd to green line`,
        }
      : null;
  return { tee, aim, line, distanceLabel };
}