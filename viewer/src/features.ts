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
  tee: "#5bd0a7",
  green: "#3ccb6f",
  fairway: "#5ca84a",
  rough: "#3f6b35",
  bunker: "#e8cf8e",
  water: "#3d7ee8",
  tree_canopy: "#2f5a32",
  cart_path: "#9a9a9a",
  unknown: "#d070c8",
};

export interface ParsedFeaturePolygon {
  id: string;
  canonicalClass: KnownSurfaceClass;
  /** Raw property value when not a known id; otherwise the canonical id. */
  displayClass: string;
  rings: { outer: THREE.Vector2[]; holes: THREE.Vector2[][] };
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
): THREE.BufferGeometry | null {
  const outer = contourWithoutClosingDuplicate(feature.rings.outer);
  const holes = feature.rings.holes.map((hole) => contourWithoutClosingDuplicate(hole));
  const faces = THREE.ShapeUtils.triangulateShape(outer, holes);
  if (!faces.length) return null;
  const vertices2d = triangulationVertices(feature);
  const positions = new Float32Array(faces.length * 9);
  // The drawn mesh is about 3 m. A smaller lift disappears under those triangles.
  const liftM = 2.5;
  let offset = 0;
  for (const face of faces) {
    for (const vertexIndex of face) {
      const point = vertices2d[vertexIndex];
      const col = point.x / manifest.spacing_m.x_east;
      const row = point.y / -manifest.spacing_m.y_north;
      const height =
        bilinear(elevation, mask, manifest.width, manifest.height, col, row) ?? manifest.base_elevation_m;
      positions[offset++] = point.x;
      positions[offset++] = height - manifest.base_elevation_m + liftM;
      positions[offset++] = point.y;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}