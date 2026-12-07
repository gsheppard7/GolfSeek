import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { aimDegreesFromEast, slopeAtCell } from "./lie";

describe("slope parity", () => {
  it("matches the Horn fixture shared with Python", () => {
    const path = join(dirname(fileURLToPath(import.meta.url)), "../../tests/fixtures/slope_parity.json");
    const fixture = JSON.parse(readFileSync(path, "utf8")) as {
      spacing_m: number;
      row: number;
      col: number;
      elevation: number[][];
      slope_rise_over_run: number;
      dz_deast: number;
      dz_dsouth: number;
    };
    const height = fixture.elevation.length;
    const width = fixture.elevation[0].length;
    const elevation = new Float32Array(fixture.elevation.flat());
    const mask = new Uint8Array(elevation.length).fill(1);
    const slope = slopeAtCell(elevation, mask, width, height, fixture.spacing_m, fixture.row, fixture.col);
    expect(slope).not.toBeNull();
    expect(slope!.slopeRiseOverRun).toBeCloseTo(fixture.slope_rise_over_run, 6);
  });
});

describe("aim", () => {
  it("treats east as 0 degrees and south as positive", () => {
    expect(aimDegreesFromEast(10, 0)).toBeCloseTo(0, 6);
    expect(aimDegreesFromEast(0, 10)).toBeCloseTo(90, 6);
  });
});
