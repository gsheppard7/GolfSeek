import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  buildFeatureGeometry,
  filterSurfacePolygonsForHoleView,
  formatHoleLabel,
  KNOWN_SURFACE_CLASSES,
  normalizeSurfaceClass,
  parseFeatureCollection,
  pickSurfacePolygon,
  readHoleProperty,
  SURFACE_COLORS,
  type ParsedFeaturePolygon,
} from "./features";
import type { Manifest } from "./geo";

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "../../tests/fixtures/features_overlay.geojson");
const fixtureDoc = JSON.parse(readFileSync(fixturePath, "utf-8"));

const testManifest: Manifest = {
  course_id: "fixture",
  verified_extent: false,
  width: 20,
  height: 20,
  row_order: "north_to_south",
  pixel_convention: "center",
  origin_pixel_center_m: { easting: 10.5, northing: 29.5 },
  spacing_m: { x_east: 1, y_north: -1 },
  crs_horizontal: "EPSG:26917",
  vertical_datum: "NAVD88",
  vertical_units: "m",
  base_elevation_m: 200,
  bounds_wgs84: { west: -1, south: -1, east: 1, north: 1 },
  render_spacing_m: 3,
  output_resolution_m: 1,
  valid_fraction: 1,
  texture_coverage_fraction: 1,
  elevation_min_m: 200,
  elevation_max_m: 250,
  resampled_elevation: false,
  local_frame: { x: "east", y: "up", z: "south", origin: "nw_pixel_center" },
};

describe("normalizeSurfaceClass", () => {
  it("maps known ids and aliases", () => {
    expect(normalizeSurfaceClass("fairway").canonical).toBe("fairway");
    expect(normalizeSurfaceClass("tree canopy").canonical).toBe("tree_canopy");
    expect(normalizeSurfaceClass("deep rough").canonical).toBe("deep_rough");
  });

  it("keeps unknown labels visible", () => {
    const result = normalizeSurfaceClass("practice_area");
    expect(result.canonical).toBe("unknown");
    expect(result.display).toBe("practice_area");
  });
});

describe("parseFeatureCollection", () => {
  it("reads fixture polygons without dropping unknown classes", () => {
    const polygons = parseFeatureCollection(testManifest, fixtureDoc);
    expect(polygons).toHaveLength(2);
    expect(polygons[0].canonicalClass).toBe("fairway");
    expect(polygons[1].canonicalClass).toBe("unknown");
    expect(polygons[1].displayClass).toBe("practice_area");
    expect(polygons[0].rings.outer.length).toBeGreaterThanOrEqual(4);
  });
});

describe("buildFeatureGeometry", () => {
  it("builds a draped mesh for one polygon", () => {
    const polygons = parseFeatureCollection(testManifest, {
      type: "FeatureCollection",
      features: [fixtureDoc.features[0]],
    });
    const elevation = new Float32Array(20 * 20).fill(210);
    const mask = new Uint8Array(20 * 20).fill(1);
    const geometry = buildFeatureGeometry(testManifest, elevation, mask, polygons[0]);
    expect(geometry).not.toBeNull();
    const positions = geometry!.getAttribute("position");
    expect(positions.count).toBeGreaterThan(2);
    for (let index = 0; index < positions.count; index += 1) {
      const y = positions.getY(index);
      expect(y).toBeGreaterThan(10);
      expect(y).toBeLessThan(25);
    }
  });
});

describe("hole property", () => {
  it("returns null for empty or invalid hole values", () => {
    expect(readHoleProperty(undefined)).toBeNull();
    expect(readHoleProperty({ hole: "" })).toBeNull();
    expect(readHoleProperty({ hole: 0 })).toBeNull();
    expect(formatHoleLabel(null)).toBe("unlabeled");
  });

  it("reads hole numbers 1 through 18", () => {
    expect(readHoleProperty({ hole: 3 })).toBe(3);
    expect(readHoleProperty({ hole: "12" })).toBe(12);
    expect(formatHoleLabel(12)).toBe("12");
  });
});

describe("filterSurfacePolygonsForHoleView", () => {
  const stub = (hole: number | null, id: string): ParsedFeaturePolygon => ({
    id,
    canonicalClass: "fairway",
    displayClass: "fairway",
    hole,
    rings: { outer: [], holes: [] },
  });

  it("returns every polygon for all holes including unlabeled", () => {
    const polygons = [stub(1, "a"), stub(null, "b"), stub(2, "c")];
    expect(filterSurfacePolygonsForHoleView(polygons, "all")).toHaveLength(3);
  });

  it("keeps only matching hole numbers in single-hole view", () => {
    const polygons = [stub(1, "a"), stub(null, "b"), stub(2, "c"), stub(1, "d")];
    const hole1 = filterSurfacePolygonsForHoleView(polygons, 1);
    expect(hole1.map((polygon) => polygon.id)).toEqual(["a", "d"]);
  });
});

describe("pickSurfacePolygon", () => {
  const overlapManifest: Manifest = {
    ...testManifest,
    origin_pixel_center_m: { easting: 100, northing: 200 },
    bounds_wgs84: { west: -81.5, south: 41.0, east: -81.0, north: 41.6 },
  };

  const overlapDoc = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: "fairway",
        properties: { class: "fairway", hole: 1 },
        geometry: {
          type: "Polygon",
          coordinates: [[[100, 190], [110, 190], [110, 200], [100, 200], [100, 190]]],
        },
      },
      {
        type: "Feature",
        id: "bunker",
        properties: { class: "bunker", hole: 1 },
        geometry: {
          type: "Polygon",
          coordinates: [[[104, 194], [106, 194], [106, 196], [104, 196], [104, 194]]],
        },
      },
      {
        type: "Feature",
        id: "unlabeled-rough",
        properties: { class: "rough" },
        geometry: {
          type: "Polygon",
          coordinates: [[[112, 188], [114, 188], [114, 190], [112, 190], [112, 188]]],
        },
      },
    ],
  };

  it("prefers bunker over fairway when both contain the point", () => {
    const polygons = parseFeatureCollection(overlapManifest, overlapDoc);
    const hit = pickSurfacePolygon(polygons, 5, 5);
    expect(hit?.canonicalClass).toBe("bunker");
    expect(hit?.hole).toBe(1);
  });

  it("returns fairway on fairway-only points", () => {
    const polygons = parseFeatureCollection(overlapManifest, overlapDoc);
    const hit = pickSurfacePolygon(polygons, 2, 2);
    expect(hit?.canonicalClass).toBe("fairway");
  });

  it("returns null outside every polygon", () => {
    const polygons = parseFeatureCollection(overlapManifest, overlapDoc);
    expect(pickSurfacePolygon(polygons, 50, 50)).toBeNull();
  });

  it("reports unlabeled hole when the property is missing", () => {
    const polygons = parseFeatureCollection(overlapManifest, overlapDoc);
    const hit = pickSurfacePolygon(polygons, 13, 11);
    expect(hit?.canonicalClass).toBe("rough");
    expect(hit?.hole).toBeNull();
    expect(formatHoleLabel(hit?.hole ?? null)).toBe("unlabeled");
  });
});

describe("surface colors", () => {
  it("covers every known class id", () => {
    for (const id of KNOWN_SURFACE_CLASSES) {
      expect(SURFACE_COLORS[id]).toMatch(/^#/);
    }
  });
});

describe("sand-ridge hole 1 trace", () => {
  const manifestPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../data/processed/sand-ridge/manifest.json",
  );
  const featuresPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../courses/sand-ridge/features.geojson",
  );

  it("parses numbered hole 1 surfaces inside the working extent", () => {
    if (!existsSync(manifestPath) || !existsSync(featuresPath)) {
      return;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Manifest;
    const holeDoc = JSON.parse(readFileSync(featuresPath, "utf-8"));
    const polygons = parseFeatureCollection(manifest, holeDoc);
    const holeOne = polygons.filter((polygon) => polygon.hole === 1);
    expect(holeOne.length).toBeGreaterThan(0);
    expect(holeOne.some((polygon) => polygon.canonicalClass === "fairway")).toBe(true);
    expect(holeOne.every((polygon) => polygon.hole === 1)).toBe(true);
    for (const polygon of holeOne) {
      for (const point of polygon.rings.outer) {
        expect(point.x).toBeGreaterThan(0);
        expect(point.y).toBeGreaterThan(0);
        expect(point.x).toBeLessThan(manifest.width * manifest.spacing_m.x_east);
        expect(point.y).toBeLessThan(manifest.height * -manifest.spacing_m.y_north);
      }
    }
  });
});