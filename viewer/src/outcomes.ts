import type { Manifest } from "./geo";
import { bilinear } from "./geo";
import type { HoleShotCloud, HoleShotResult } from "./shot";
import { localToEastingNorthing } from "./teeShot";

export interface XY {
  x: number;
  z: number;
}
export interface Area {
  count: number;
  share: number;
  near_m: number;
  far_m: number;
  center: XY;
  surfaces: Record<string, number>;
  sparse: boolean;
  bands: { target: number; inside: number; coverage: number; points: XY[] }[];
}

export function rangeError(low: string, high: string) {
  const values = [low, high].map((s) => (s.trim() ? Number(s) : null));
  if (values.some((n) => n !== null && (!Number.isFinite(n) || n < 0))) return "Enter nonnegative carry distances.";
  if (values[0] != null && values[1] != null && values[0] > values[1]) return "Minimum carry exceeds maximum carry.";
  return null;
}

export function dotIndexes(length: number) {
  const stride = Math.max(1, Math.ceil(length / 350));
  return Array.from({ length: Math.ceil(length / stride) }, (_, i) => i * stride);
}

export function selectedRest(
  shot: HoleShotResult,
  cloud: HoleShotCloud,
  index: number,
  manifest: Manifest,
  pin?: { easting: number; northing: number } | null,
): HoleShotResult {
  if (cloud.highlight_index === index) return shot;
  const point = (x: number, z: number) => ({ ...localToEastingNorthing(manifest, x, z), local_x_m: x, local_z_m: z });
  const rest = {
    ...point(cloud.resting_local_x_m[index], cloud.resting_local_z_m[index]),
    surface_class: cloud.resting_surface?.[index] ?? "unknown",
  };
  const landing = point(cloud.landing_local_x_m![index], cloud.landing_local_z_m![index]);
  const pathIndex = cloud.path_indexes?.indexOf(index) ?? -1;
  const trajectory = cloud.sample_trajectories?.[pathIndex];
  return {
    hole: shot.hole,
    start: shot.start,
    first_contact: landing,
    rest,
    sample_index: index,
    drop: cloud.drops?.[index],
    trajectory,
    endpointOnly: !trajectory?.length,
    launch_assumptions: cloud.sample_launches?.[index] ?? shot.launch_assumptions,
    carry_m:
      cloud.resting_carry_m?.[index] ??
      Math.hypot(landing.easting - shot.start.easting, landing.northing - shot.start.northing),
    total_m: Math.hypot(rest.easting - shot.start.easting, rest.northing - shot.start.northing),
    distance_remaining_m: pin ? Math.hypot(rest.easting - pin.easting, rest.northing - pin.northing) : null,
    note: "Selected simulated rest",
    warnings: trajectory?.length ? [] : ["Endpoint only. This sample has no saved flight path."],
  };
}

export function elevationProfile(shot: HoleShotResult, m: Manifest, elevation: Float32Array, mask: Uint8Array) {
  const path = shot.trajectory;
  if (!path?.length || shot.endpointOnly) return [];
  const result: (XY & { distance: number; ground: number | null; height: number })[] = [];
  let distance = 0;
  path.forEach((b, i) => {
    const a = path[i - 1] ?? b;
    const step = Math.hypot(b.x - a.x, b.z - a.z);
    const parts = Math.max(1, Math.ceil(step / m.spacing_m.x_east));
    for (let j = 1; j <= parts; j++) {
      const t = j / parts,
        x = a.x + t * (b.x - a.x),
        z = a.z + t * (b.z - a.z);
      distance += step / parts;
      const ground = bilinear(elevation, mask, m.width, m.height, x / m.spacing_m.x_east, -z / m.spacing_m.y_north);
      result.push({ x, z, distance, ground, height: m.base_elevation_m + a.y + t * (b.y - a.y) });
    }
  });
  return result;
}

export function surfaceShares(counts: Record<string, number>) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
    .map(([name, n]) => ({ name, share: n / total, n }));
}
export const percent = (n: number) => (100 * n).toFixed(1).replace(/\.0$/, "") + "%";
export const yard = (m: number) => Math.round(m / 0.9144);
export const planColors = ["#76f7dc", "#ffb966", "#a7f760"];
export const areaColors = ["#a7f760", "#61dfff", "#ffb966", "#eeb5ff"];

// Exclusive portions of the selected group, using actual outline counts.
export function areaShares(area: Area) {
  const [core, outer] = area.bands;
  return [core.inside, outer.inside - core.inside, area.count - outer.inside].map((n) => n / area.count);
}

/** Always preserve the actual result. Only the following stroke uses the drop. */
export function playOutcome(shot: HoleShotResult) {
  const surface = shot.rest.surface_class;
  const water = ["water", "wetland", "wetlands"].includes(surface);
  const unmapped = surface === "unknown";
  return {
    penalty: water || unmapped ? 1 : 0,
    replay: water,
    next: water ? null : unmapped ? (shot.drop ?? null) : shot.rest,
  };
}

export function dropLabel(shot?: HoleShotResult | null) {
  if (shot?.rest.surface_class !== "unknown") return "";
  return shot.drop
    ? `+1 · drop ${yard(shot.drop.distance_m)} yd to ${shot.drop.surface_class.replaceAll("_", " ")}`
    : "+1 · no playable drop available";
}
