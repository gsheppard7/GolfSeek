import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { bilinear, type Manifest, sampleGrid } from "./geo";

interface ParityCase {
  id: string;
  expected_m: number | null;
  easting_m?: number;
  northing_m?: number;
  col?: number;
  row?: number;
  x_east_m?: number;
  z_south_m?: number;
}

interface ParityFixture {
  label: string;
  grid: {
    crs: string;
    width: number;
    height: number;
    origin_pixel_center_m: { easting: number; northing: number };
    spacing_m: { x_east: number; y_north: number };
  };
  elevation_m: number[];
  valid: number[];
  cases: ParityCase[];
}

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), "../../tests/fixtures/sampling_parity.json");
const fixture: ParityFixture = JSON.parse(readFileSync(fixturePath, "utf-8"));

function loadArrays() {
  const { width, height } = fixture.grid;
  const elevation = new Float32Array(fixture.elevation_m);
  const mask = new Uint8Array(fixture.valid);
  return { elevation, mask, width, height };
}

function minimalManifest(): Manifest {
  const g = fixture.grid;
  return {
    course_id: "parity-fixture",
    verified_extent: false,
    width: g.width,
    height: g.height,
    row_order: "north_to_south",
    pixel_convention: "center",
    origin_pixel_center_m: g.origin_pixel_center_m,
    spacing_m: g.spacing_m,
    crs_horizontal: g.crs,
    vertical_datum: "NAVD88",
    vertical_units: "m",
    base_elevation_m: 0,
    bounds_wgs84: { west: 0, south: 0, east: 0, north: 0 },
    render_spacing_m: 3,
    output_resolution_m: 1,
    valid_fraction: 1,
    texture_coverage_fraction: 1,
    elevation_min_m: 100,
    elevation_max_m: 122,
    resampled_elevation: false,
    local_frame: { x: "east", y: "up", z: "south", origin: "northwest_pixel_center" },
  };
}

describe("sampling parity fixture", () => {
  it("is labeled test-only", () => {
    expect(fixture.label).toMatch(/^test-only/);
  });

  it("matches Python sample_height cases in bilinear()", () => {
    const { elevation, mask, width, height } = loadArrays();
    for (const parityCase of fixture.cases) {
      let got: number | null;
      if (parityCase.col !== undefined && parityCase.row !== undefined) {
        got = bilinear(elevation, mask, width, height, parityCase.col, parityCase.row);
      } else if (parityCase.easting_m !== undefined && parityCase.northing_m !== undefined) {
        const spacingX = fixture.grid.spacing_m.x_east;
        const spacingY = fixture.grid.spacing_m.y_north;
        const col =
          (parityCase.easting_m - fixture.grid.origin_pixel_center_m.easting) / spacingX;
        const row =
          (parityCase.northing_m - fixture.grid.origin_pixel_center_m.northing) / spacingY;
        got = bilinear(elevation, mask, width, height, col, row);
      } else {
        continue;
      }
      if (parityCase.expected_m === null) {
        expect(got, parityCase.id).toBeNull();
      } else {
        expect(got, parityCase.id).toBeCloseTo(parityCase.expected_m, 6);
      }
    }
  });

  it("matches sampleGrid() for the local-frame case", () => {
    const viewerCase = fixture.cases.find((item) => item.id === "viewer_local_frame");
    expect(viewerCase).toBeDefined();
    const { elevation, mask } = loadArrays();
    const manifest = minimalManifest();
    const sample = sampleGrid(
      manifest,
      elevation,
      mask,
      viewerCase!.x_east_m!,
      viewerCase!.z_south_m!,
    );
    expect(sample.elevation).toBeCloseTo(viewerCase!.expected_m!, 6);
  });
});