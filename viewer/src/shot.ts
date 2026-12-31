import type { Area } from "./outcomes";
import * as THREE from "three";
import { bilinear, type Manifest } from "./geo";

export const SHOT_ASSUMPTION_WARNING =
  "Launch speed, angle, and aim are assumptions for terrain physics tests, not calibrated ball flight.";

export interface ShotPointLocal {
  local_x_m: number;
  local_z_m: number;
}

export interface ShotTrajectoryPoint {
  t?: number;
  x: number;
  y: number;
  z: number;
}

export interface DropPoint extends ShotPointLocal {
  elevation_m?: number;
  easting: number;
  northing: number;
  surface_class: string;
  distance_m: number;
}

export interface HoleShotResult {
  drop?: DropPoint | null;
  sample_index?: number;
  endpointOnly?: boolean;
  bounces?: { x: number; z: number }[];
  note: string;
  hole: number;
  launch_assumptions: {
    speed_m_s: number;
    launch_angle_deg: number;
    aim_azimuth_deg_from_east: number;
    aim_note?: string;
  };
  start: ShotPointLocal & { easting: number; northing: number };
  first_contact: ShotPointLocal;
  rest: ShotPointLocal & { easting: number; northing: number; surface_class: string };
  carry_m: number;
  total_m?: number;
  roll_m?: number;
  roll_start_t?: number | null;
  green_stimp_ft?: number;
  apex_m?: number;
  flight_time_s?: number;
  landing_angle_deg?: number;
  distance_remaining_m?: number | null;
  trajectory?: ShotTrajectoryPoint[];
  warnings?: string[];
  limit_exceeded?: boolean;
  model?: string;
  model_id?: string;
  mode?: string;
}

export interface ShotCloudMode {
  mode_index: number;
  point_count: number;
  fraction_of_total: number;
  disk_containing_50: { center_local_x_m: number; center_local_z_m: number; radius_m: number };
  disk_containing_90: { center_local_x_m: number; center_local_z_m: number; radius_m: number };
}

export interface ShotRegion {
  fraction: number;
  group?: number;
  kind?: string;
  points: { x: number; z: number }[];
  label?: string;
  label_x?: number;
  label_z?: number;
  inner_radius_m?: number;
  outer_radius_m?: number;
}

export interface HoleShotCloud {
  drops?: Record<number, DropPoint | null>;
  areas?: Area[];
  completed_draws?: number;
  resampled_count?: number;
  path_indexes?: number[];
  highlight_index?: number;
  sample_launches?: HoleShotResult["launch_assumptions"][];
  note: string;
  hole: number;
  resting_local_x_m: number[];
  resting_local_z_m: number[];
  resting_surface?: string[];
  resting_carry_m?: number[];
  landing_local_x_m?: number[];
  landing_local_z_m?: number[];
  modes: ShotCloudMode[];
  trajectory_count_completed: number;
  regions?: { rest?: ShotRegion[]; landing?: ShotRegion[] };
  sample_trajectories?: ShotTrajectoryPoint[][];
  highlight?: HoleShotResult;
  seed?: number;
  carry_m?: { p10: number; p50: number; p90: number };
  total_m?: { p10: number; p50: number; p90: number };
  surface_mix?: { counts: Record<string, number> };
  uncertainty?: string;
  most_likely_surface?: string | null;
  distance_to_search_m?: number;
  model?: string;
}

/** Finder's legend and the terrain rings must use the same bands and colors. */
export function visibleRestBands(cloud: HoleShotCloud | null) {
  return (cloud?.regions?.rest ?? [])
    .filter((region) => region.fraction === 0.5 || region.fraction === 0.8)
    .map((region) => ({
      region,
      key: `rest-${region.group ?? 0}-${region.fraction}`,
      color: region.fraction === 0.5 ? "#9ad7ff" : "#f0d48a",
    }));
}

export function localGroundYOffset(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  xEast: number,
  zSouth: number,
): number {
  const spacingX = manifest.spacing_m.x_east;
  const spacingY = manifest.spacing_m.y_north;
  const col = xEast / spacingX;
  const row = zSouth / -spacingY;
  const elev = bilinear(elevation, mask, manifest.width, manifest.height, col, row);
  if (elev == null || !Number.isFinite(elev)) return 0;
  return elev - manifest.base_elevation_m;
}

function densifyCarry(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  spacingM: number,
  apexM: number,
): THREE.Vector3[] {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(length / spacingM));
  const points: THREE.Vector3[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const height = 4 * apexM * t * (1 - t);
    points.push(new THREE.Vector3(ax + dx * t, height, az + dz * t));
  }
  return points;
}

export function carryApexMeters(shot: HoleShotResult): number {
  const angle = (shot.launch_assumptions.launch_angle_deg * Math.PI) / 180;
  const vertical = shot.launch_assumptions.speed_m_s * Math.sin(angle);
  return (vertical * vertical) / (2 * 9.81);
}

export function metersToYards(meters: number): number {
  return meters / 0.9144;
}

function densifySegment(ax: number, az: number, bx: number, bz: number, spacingM: number): THREE.Vector3[] {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(length / spacingM));
  const points: THREE.Vector3[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    points.push(new THREE.Vector3(ax + dx * t, 0, az + dz * t));
  }
  return points;
}

export function buildShotPathPoints(shot: HoleShotResult, spacingM = 6): THREE.Vector3[] {
  if (shot.trajectory && shot.trajectory.length > 1) {
    return shot.trajectory.map((point) => new THREE.Vector3(point.x, point.y, point.z));
  }
  if (shot.endpointOnly) return [];
  const segments = [
    densifyCarry(
      shot.start.local_x_m,
      shot.start.local_z_m,
      shot.first_contact.local_x_m,
      shot.first_contact.local_z_m,
      spacingM,
      carryApexMeters(shot),
    ),
    densifySegment(
      shot.first_contact.local_x_m,
      shot.first_contact.local_z_m,
      shot.rest.local_x_m,
      shot.rest.local_z_m,
      spacingM,
    ),
  ];
  const out: THREE.Vector3[] = [];
  segments.forEach((segment, index) => {
    segment.forEach((point, pointIndex) => {
      if (index > 0 && pointIndex === 0) return;
      out.push(point);
    });
  });
  return out;
}

export function applyTerrainHeights(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  points: THREE.Vector3[],
): Float32Array {
  const heights = new Float32Array(points.length);
  points.forEach((point, index) => {
    heights[index] = localGroundYOffset(manifest, elevation, mask, point.x, point.z) + 0.35 + point.y;
  });
  return heights;
}

export interface CourseShotsFile {
  note: string;
  course_id: string;
  missing_holes: number[];
  launch_assumptions: {
    speed_m_s: number;
    launch_angle_deg: number;
    aim_note?: string;
    coefficients_note?: string;
  };
  shots: HoleShotResult[];
}

export function shotForHole(courseShots: CourseShotsFile | null, hole: number): HoleShotResult | null {
  if (!courseShots) return null;
  return courseShots.shots.find((entry) => entry.hole === hole) ?? null;
}

export async function loadCourseShots(courseId: string): Promise<CourseShotsFile | null> {
  const response = await fetch(`/courses/${courseId}/shots.json`);
  if (response.status === 404) return null;
  if (!response.ok) return null;
  const text = await response.text();
  if (!text.trim()) return null;
  return JSON.parse(text) as CourseShotsFile;
}

export async function loadHoleShot(courseId: string, hole: number): Promise<HoleShotResult | null> {
  const suffix = String(hole).padStart(2, "0");
  const response = await fetch(`/courses/${courseId}/shot-hole-${suffix}.json`);
  if (response.status === 404) return null;
  if (!response.ok) return null;
  const text = await response.text();
  if (!text.trim()) return null;
  return JSON.parse(text) as HoleShotResult;
}

export async function loadHoleShotCloud(courseId: string, hole: number): Promise<HoleShotCloud | null> {
  const suffix = String(hole).padStart(2, "0");
  const response = await fetch(`/courses/${courseId}/shot-hole-${suffix}-cloud.json`);
  if (response.status === 404) return null;
  if (!response.ok) return null;
  const text = await response.text();
  if (!text.trim()) return null;
  return JSON.parse(text) as HoleShotCloud;
}
