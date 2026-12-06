import proj4 from "proj4";

proj4.defs("EPSG:26917", "+proj=utm +zone=17 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");

const WGS84 = "+proj=longlat +datum=WGS84 +no_defs";

export interface Manifest {
  course_id: string;
  course_name?: string;
  verified_extent: boolean;
  verification_note?: string;
  width: number;
  height: number;
  row_order: string;
  pixel_convention: string;
  origin_pixel_center_m: { easting: number; northing: number };
  spacing_m: { x_east: number; y_north: number };
  crs_horizontal: string;
  vertical_datum: string;
  vertical_units: string;
  vertical_datum_note?: string;
  base_elevation_m: number;
  bounds_wgs84: { west: number; south: number; east: number; north: number };
  wgs84_transform_note?: string;
  render_spacing_m: number;
  output_resolution_m: number;
  valid_fraction: number;
  texture_coverage_fraction: number;
  elevation_min_m: number;
  elevation_max_m: number;
  resampled_elevation: boolean;
  local_frame: { x: string; y: string; z: string; origin: string };
  sources?: {
    dem?: { name: string; method: string }[];
    imagery?: { name: string; method: string }[];
  };
}

export interface Sample {
  easting: number;
  northing: number;
  longitude: number;
  latitude: number;
  elevation: number | null;
  xEast: number;
  zSouth: number;
  row: number;
  col: number;
}

export function projectToWgs84(crs: string, easting: number, northing: number): [number, number] {
  const [lon, lat] = proj4(crs, WGS84, [easting, northing]);
  return [lon, lat];
}

export function sampleGrid(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  xEast: number,
  zSouth: number,
): Sample {
  const spacingX = manifest.spacing_m.x_east;
  const spacingY = manifest.spacing_m.y_north;
  const col = xEast / spacingX;
  const row = zSouth / -spacingY;
  const easting = manifest.origin_pixel_center_m.easting + col * spacingX;
  const northing = manifest.origin_pixel_center_m.northing + row * spacingY;
  const [longitude, latitude] = projectToWgs84(manifest.crs_horizontal, easting, northing);
  return {
    easting,
    northing,
    longitude,
    latitude,
    elevation: bilinear(elevation, mask, manifest.width, manifest.height, col, row),
    xEast,
    zSouth,
    row,
    col,
  };
}

export function bilinear(
  elevation: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  col: number,
  row: number,
): number | null {
  if (col < -1e-8 || row < -1e-8 || col > width - 1 + 1e-8 || row > height - 1 + 1e-8) return null;
  const clampedCol = Math.min(Math.max(col, 0), width - 1);
  const clampedRow = Math.min(Math.max(row, 0), height - 1);
  const c0 = Math.floor(clampedCol);
  const r0 = Math.floor(clampedRow);
  let tc = clampedCol - c0;
  let tr = clampedRow - r0;
  let c1 = c0;
  let r1 = r0;
  if (tc < 1e-8) tc = 0;
  else c1 = c0 + 1;
  if (tr < 1e-8) tr = 0;
  else r1 = r0 + 1;
  if (c1 > width - 1 || r1 > height - 1) return null;
  const needed = [r0 * width + c0];
  if (tc > 0) needed.push(r0 * width + c1);
  if (tr > 0) needed.push(r1 * width + c0);
  if (tc > 0 && tr > 0) needed.push(r1 * width + c1);
  if (needed.some((index) => mask[index] !== 1 || !Number.isFinite(elevation[index]))) return null;
  return (
    elevation[r0 * width + c0] * (1 - tc) * (1 - tr) +
    elevation[r0 * width + c1] * tc * (1 - tr) +
    elevation[r1 * width + c0] * (1 - tc) * tr +
    elevation[r1 * width + c1] * tc * tr
  );
}

export function metersToYards(meters: number): number {
  return meters / 0.9144;
}

export function metersToFeet(meters: number): number {
  return meters / 0.3048;
}
