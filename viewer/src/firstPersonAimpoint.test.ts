import { describe, expect, it } from "vitest";
import { formatPuttAim } from "./CourseStudio";
import { classifyAimSurface, compassFromAzimuth } from "./FirstPersonAimpoint";

describe("compassFromAzimuth", () => {
  it("maps east/north/south/west azimuths to compass bearings", () => {
    expect(compassFromAzimuth(0)).toEqual({ deg: 90, cardinal: "E" });
    expect(compassFromAzimuth(-90)).toEqual({ deg: 0, cardinal: "N" });
    expect(compassFromAzimuth(90)).toEqual({ deg: 180, cardinal: "S" });
    expect(compassFromAzimuth(180)).toEqual({ deg: 270, cardinal: "W" });
    expect(compassFromAzimuth(-45)).toEqual({ deg: 45, cardinal: "NE" });
  });
});

describe("classifyAimSurface", () => {
  it("maps actual course surfaces into optimal / ok / avoid bands", () => {
    expect(classifyAimSurface("fairway")).toBe("optimal");
    expect(classifyAimSurface("green")).toBe("optimal");
    expect(classifyAimSurface("tee")).toBe("optimal");
    expect(classifyAimSurface("rough")).toBe("ok");
    expect(classifyAimSurface("deep_rough")).toBe("ok");
    expect(classifyAimSurface(null)).toBe("ok");
    expect(classifyAimSurface("bunker")).toBe("bad");
    expect(classifyAimSurface("water")).toBe("bad");
    expect(classifyAimSurface("wetland")).toBe("bad");
  });
});

describe("formatPuttAim", () => {
  it("converts break meters into golfer cues (center, edge, cups, feet)", () => {
    expect(formatPuttAim(0.01, 0.01, "straight")).toBe("Aim center");
    expect(formatPuttAim(0.045, 0.045, "right")).toBe("Aim right edge");
    expect(formatPuttAim(0.045, -0.045, "left")).toBe("Aim left edge");
    expect(formatPuttAim(0.1, -0.1, "left")).toBe("Aim 1 cup outside left");
    expect(formatPuttAim(0.18, 0.18, "right")).toBe("Aim 2 cups outside right");
    expect(formatPuttAim(0.26, -0.26, "left")).toBe("Aim 3 cups outside left");
    expect(formatPuttAim(0.46, 0.46, "right")).toBe("Aim 1.5 ft outside right");
  });
});
