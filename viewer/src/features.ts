import proj4 from "proj4";
import * as THREE from "three";
import { bilinear, type Manifest } from "./geo";

const WGS84 = "+proj=longlat +datum=WGS84 +no_defs";

/** Canonical class ids (underscore form per README). */
export const KNOWN_SURFACE_CLASSES = [
  "tee",
  "green",
  "fairway",
  "rough",
  "deep_rough",
  "bunker",
  "water",
  "tree_canopy",
  "cart_path",
  "unknown",
] as const;

export type KnownSurfaceClass = (typeof KNOWN_SURFACE_CLASSES)[number];

const CLASS_ALIASES: Record<string, KnownSurfaceClass> = {
  tee: "tee",
  green: "green",
  fairway: "fairway",
  rough: "rough",
  deep_rough: "deep_rough",
  "deep rough": "deep_rough",
  deeprough: "deep_rough",
  bunker: "bunker",
  water: "water",
  tree_canopy: "tree_canopy",
  "tree canopy": "tree_canopy",
  treecanopy: "tree_canopy",
  cart_path: "cart_path",
  "cart path": "cart_path",
  cartpath: "cart_path",
  unknown: "unknown",
};

export const SURFACE_COLORS: Record<KnownSurfaceClass, string> = {
  tee: "#64d8ab",
  green: "#48d679",
  fairway: "#7ae85f",
  rough: "#246e36",
  deep_rough: "#3f3b22",
  bunker: "#f7dc7e",
  water: "#38a3ff",
  tree_canopy: "#185229",
  cart_path: "#b4b8b5",
  unknown: "#c974c2",
};

/** When several polygons contain the same point, prefer the earlier class (matches Python lookup). */
export const SURFACE_OVERLAP_ORDER: KnownSurfaceClass[] = [
  "bunker",
  "water",
  "green",
  "tee",
  "fairway",
  "deep_rough",
  "rough",
  "tree_canopy",
];

const OVERLAP_RANK: Record<KnownSurfaceClass, number> = Object.fromEntries(
  SURFACE_OVERLAP_ORDER.map((name, rank) => [name, rank]),
) as Record<KnownSurfaceClass, number>;

export interface ParsedFeaturePolygon {
  id: string;
  canonicalClass: KnownSurfaceClass;
  /** Raw property value when not a known id; otherwise the canonical id. */
  displayClass: string;
  /** Hole number 1–18 when present on the feature; null when empty or not a playing hole. */
  hole: number | null;
  rings: { outer: THREE.Vector2[]; holes: THREE.Vector2[][] };
}

export interface SurfacePick {
  id: string;
  canonicalClass: KnownSurfaceClass;
  displayClass: string;
  hole: number | null;
}

interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

interface GeoJsonMultiPolygon {
  type: "MultiPolygon";
  coordinates: number[][][][];
}

interface GeoJsonFeature {
  type: "Feature";
  id?: string | number;
  properties?: Record<string, unknown>;
  geometry: GeoJsonPolygon | GeoJsonMultiPolygon | { type: string };
}

interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features?: GeoJsonFeature[];
}

function readClassProperty(properties: Record<string, unknown> | undefined): string {
  if (!properties) return "unknown";
  for (const key of ["class", "surface_class", "surface"]) {
    const value = properties[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "unknown";
}

export function readHoleProperty(properties: Record<string, unknown> | undefined): number | null {
  if (!properties || !("hole" in properties)) return null;
  const value = properties.hole;
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(number) || number < 1 || number > 18 || Math.floor(number) !== number) {
    return null;
  }
  return number;
}

/** Panel label for GeoJSON hole; empty properties are unlabeled, not hole 0. */
export function formatHoleLabel(hole: number | null): string {
  return hole == null ? "unlabeled" : String(hole);
}

/** Hole picker value for surface overlay and assumed shot (T31). */
export type HoleOverlaySelection = number | "all";

/** Single-hole view shows only polygons with that hole; unlabeled polygons stay out. */
export function filterSurfacePolygonsForHoleView(
  polygons: ParsedFeaturePolygon[],
  selection: HoleOverlaySelection,
): ParsedFeaturePolygon[] {
  if (selection === "all") return polygons;
  return polygons.filter((polygon) => polygon.hole === selection);
}

export function normalizeSurfaceClass(raw: string): { canonical: KnownSurfaceClass; display: string } {
  const key = raw.trim().toLowerCase();
  const canonical = CLASS_ALIASES[key];
  if (canonical) return { canonical, display: canonical };
  return { canonical: "unknown", display: raw.trim() || "unknown" };
}

function isLonLatPair(manifest: Manifest, a: number, b: number): boolean {
  if (Math.abs(a) > 180 || Math.abs(b) > 90) return false;
  const { west, east, south, north } = manifest.bounds_wgs84;
  return a >= west - 0.5 && a <= east + 0.5 && b >= south - 0.5 && b <= north + 0.5;
}

export function projectedToLocal(
  manifest: Manifest,
  easting: number,
  northing: number,
): THREE.Vector2 {
  const xEast = easting - manifest.origin_pixel_center_m.easting;
  const zSouth = manifest.origin_pixel_center_m.northing - northing;
  return new THREE.Vector2(xEast, zSouth);
}

export function geoJsonPositionToLocal(manifest: Manifest, position: number[]): THREE.Vector2 | null {
  if (position.length < 2) return null;
  const [a, b] = position;
  if (isLonLatPair(manifest, a, b)) {
    const [easting, northing] = proj4(WGS84, manifest.crs_horizontal, [a, b]) as [number, number];
    return projectedToLocal(manifest, easting, northing);
  }
  return projectedToLocal(manifest, a, b);
}

function ringToLocal(manifest: Manifest, ring: number[][]): THREE.Vector2[] {
  const points: THREE.Vector2[] = [];
  for (const position of ring) {
    const local = geoJsonPositionToLocal(manifest, position);
    if (local) points.push(local);
  }
  return points;
}

function pushPolygonParts(
  manifest: Manifest,
  coordinates: number[][][],
  id: string,
  props: Record<string, unknown> | undefined,
  out: ParsedFeaturePolygon[],
): void {
  if (!coordinates.length || !coordinates[0]?.length) return;
  const rawClass = readClassProperty(props);
  const { canonical, display } = normalizeSurfaceClass(rawClass);
  const outer = ringToLocal(manifest, coordinates[0]);
  if (outer.length < 3) return;
  const holes = coordinates.slice(1).map((hole) => ringToLocal(manifest, hole)).filter((hole) => hole.length >= 3);
  out.push({
    id,
    canonicalClass: canonical,
    displayClass: display,
    hole: readHoleProperty(props),
    rings: { outer, holes },
  });
}

function contourWithoutClosingDuplicate(ring: THREE.Vector2[]): THREE.Vector2[] {
  if (ring.length > 2 && ring[0].equals(ring[ring.length - 1])) {
    return ring.slice(0, -1);
  }
  return ring;
}

/** Vertex order must match THREE.ShapeUtils.triangulateShape after duplicate-end removal. */
function triangulationVertices(feature: ParsedFeaturePolygon): THREE.Vector2[] {
  const vertices = [...contourWithoutClosingDuplicate(feature.rings.outer)];
  for (const hole of feature.rings.holes) {
    vertices.push(...contourWithoutClosingDuplicate(hole));
  }
  return vertices;
}

function pointInRing(ring: THREE.Vector2[], point: THREE.Vector2): boolean {
  const contour = contourWithoutClosingDuplicate(ring);
  let inside = false;
  for (let index = 0, previous = contour.length - 1; index < contour.length; previous = index++) {
    const a = contour[index];
    const b = contour[previous];
    const crossesLat = a.y > point.y !== b.y > point.y;
    if (!crossesLat) continue;
    const xIntersect = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (point.x < xIntersect) inside = !inside;
  }
  return inside;
}

function pointInFeaturePolygon(feature: ParsedFeaturePolygon, point: THREE.Vector2): boolean {
  if (!pointInRing(feature.rings.outer, point)) return false;
  for (const hole of feature.rings.holes) {
    if (pointInRing(hole, point)) return false;
  }
  return true;
}

function overlapRank(canonicalClass: KnownSurfaceClass): number {
  return OVERLAP_RANK[canonicalClass] ?? SURFACE_OVERLAP_ORDER.length;
}

/** Point-in-polygon pick in local east / south meters (same frame as the terrain mesh). */
export function pickSurfacePolygon(
  polygons: ParsedFeaturePolygon[],
  localEast: number,
  localSouth: number,
): SurfacePick | null {
  const point = new THREE.Vector2(localEast, localSouth);
  let best: ParsedFeaturePolygon | null = null;
  let bestRank = SURFACE_OVERLAP_ORDER.length + 1;
  for (const polygon of polygons) {
    if (!pointInFeaturePolygon(polygon, point)) continue;
    const rank = overlapRank(polygon.canonicalClass);
    if (rank < bestRank) {
      best = polygon;
      bestRank = rank;
    }
  }
  if (!best) return null;
  return {
    id: best.id,
    canonicalClass: best.canonicalClass,
    displayClass: best.displayClass,
    hole: best.hole,
  };
}

export function parseFeatureCollection(manifest: Manifest, doc: unknown): ParsedFeaturePolygon[] {
  if (!doc || typeof doc !== "object") return [];
  const collection = doc as GeoJsonFeatureCollection;
  if (collection.type !== "FeatureCollection" || !Array.isArray(collection.features)) return [];
  const polygons: ParsedFeaturePolygon[] = [];
  collection.features.forEach((feature, index) => {
    if (!feature || feature.type !== "Feature" || !feature.geometry) return;
    const featureId = feature.id != null ? String(feature.id) : `feature-${index}`;
    const geom = feature.geometry;
    if (geom.type === "Polygon" && "coordinates" in geom) {
      pushPolygonParts(manifest, geom.coordinates, featureId, feature.properties, polygons);
    } else if (geom.type === "MultiPolygon" && "coordinates" in geom) {
      geom.coordinates.forEach((part: number[][][], partIndex: number) => {
        pushPolygonParts(manifest, part, `${featureId}-${partIndex}`, feature.properties, polygons);
      });
    }
  });
  return polygons;
}

/** Builds a draped mesh geometry in the local X–Z frame (Y is elevation minus base). */
export function buildFeatureGeometry(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  feature: ParsedFeaturePolygon,
  liftM = 0.16,
): THREE.BufferGeometry | null {
  const outer = contourWithoutClosingDuplicate(feature.rings.outer);
  const holes = feature.rings.holes.map((hole) => contourWithoutClosingDuplicate(hole));
  const faces = THREE.ShapeUtils.triangulateShape(outer, holes);
  if (!faces.length) return null;
  const vertices2d = triangulationVertices(feature);

  // Subdivide long triangles (e.g. wide fairways/rough) so interiors hug hills and valleys.
  const tris: [number, number, number][] = [];
  const sampleY = (x: number, z: number) => {
    const col = x / manifest.spacing_m.x_east;
    const row = z / -manifest.spacing_m.y_north;
    const height = bilinear(elevation, mask, manifest.width, manifest.height, col, row) ?? manifest.base_elevation_m;
    return height - manifest.base_elevation_m + liftM;
  };
  const coords: [number, number][] = vertices2d.map((pt) => [pt.x, pt.y]);
  const maxEdgeSq = 12 * 12;

  function pushSubdivided(a: number, b: number, c: number, depth: number) {
    const pa = coords[a];
    const pb = coords[b];
    const pc = coords[c];
    const dab = (pb[0] - pa[0]) ** 2 + (pb[1] - pa[1]) ** 2;
    const dbc = (pc[0] - pb[0]) ** 2 + (pc[1] - pb[1]) ** 2;
    const dca = (pa[0] - pc[0]) ** 2 + (pa[1] - pc[1]) ** 2;
    if (depth >= 2 || Math.max(dab, dbc, dca) <= maxEdgeSq) {
      tris.push([a, b, c]);
      return;
    }
    if (dab >= dbc && dab >= dca) {
      const m = coords.length;
      coords.push([(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5]);
      pushSubdivided(a, m, c, depth + 1);
      pushSubdivided(m, b, c, depth + 1);
    } else if (dbc >= dca) {
      const m = coords.length;
      coords.push([(pb[0] + pc[0]) * 0.5, (pb[1] + pc[1]) * 0.5]);
      pushSubdivided(a, b, m, depth + 1);
      pushSubdivided(a, m, c, depth + 1);
    } else {
      const m = coords.length;
      coords.push([(pc[0] + pa[0]) * 0.5, (pc[1] + pa[1]) * 0.5]);
      pushSubdivided(a, b, m, depth + 1);
      pushSubdivided(m, b, c, depth + 1);
    }
  }

  for (const face of faces) {
    pushSubdivided(face[0], face[1], face[2], 0);
  }

  const positions = new Float32Array(tris.length * 9);
  let offset = 0;
  for (const [ia, ib, ic] of tris) {
    for (const idx of [ia, ib, ic]) {
      const [px, pz] = coords[idx];
      positions[offset++] = px;
      positions[offset++] = sampleY(px, pz);
      positions[offset++] = pz;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}