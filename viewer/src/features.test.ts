import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  buildFeatureGeometry,
  KNOWN_SURFACE_CLASSES,
  normalizeSurfaceClass,
  parseFeatureCollection,
  SURFACE_COLORS,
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

  it("parses tee, fairway, and green inside the working extent", () => {
    if (!existsSync(manifestPath) || !existsSync(featuresPath)) {
      return;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Manifest;
    const holeDoc = JSON.parse(readFileSync(featuresPath, "utf-8"));
    const polygons = parseFeatureCollection(manifest, holeDoc);
    expect(polygons).toHaveLength(3);
    const classes = polygons.map((p) => p.canonicalClass).sort();
    expect(classes).toEqual(["fairway", "green", "tee"]);
    for (const polygon of polygons) {
      for (const point of polygon.rings.outer) {
        expect(point.x).toBeGreaterThan(0);
        expect(point.y).toBeGreaterThan(0);
        expect(point.x).toBeLessThan(manifest.width * manifest.spacing_m.x_east);
        expect(point.y).toBeLessThan(manifest.height * -manifest.spacing_m.y_north);
      }
    }
  });
});