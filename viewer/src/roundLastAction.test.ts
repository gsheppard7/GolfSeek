import { describe, expect, it } from "vitest";
import { formatRoundLastActionLine, formatStoredTeeOverrideLine } from "./roundLastAction";

describe("formatRoundLastActionLine", () => {
  it("describes a simulated shot without claiming a measured result", () => {
    const line = formatRoundLastActionLine({ kind: "fired" });
    expect(line).toMatch(/Last action:/i);
    expect(line).toMatch(/simulated shot/i);
    expect(line).toMatch(/assumption/i);
    expect(line).toMatch(/not a measured result/i);
  });

  it("describes a drop", () => {
    const line = formatRoundLastActionLine({ kind: "dropped" });
    expect(line).toContain("dropped");
    expect(line).not.toMatch(/measured/i);
  });

  it("describes server unavailable", () => {
    const line = formatRoundLastActionLine({ kind: "server_unavailable" });
    expect(line).toMatch(/shot simulation is offline/i);
  });

  it("describes a click outside the analysis grid", () => {
    const line = formatRoundLastActionLine({ kind: "click_outside_grid" });
    expect(line).toMatch(/missed the course/i);
    expect(line).toMatch(/analysis grid/i);
  });

  it("describes camera changes", () => {
    expect(formatRoundLastActionLine({ kind: "camera_changed", detail: "orbit" })).toMatch(/orbit/i);
    expect(formatRoundLastActionLine({ kind: "camera_changed", detail: "eye" })).toMatch(/eye height/i);
    expect(formatRoundLastActionLine({ kind: "camera_changed", detail: "replay" })).toMatch(/replay/i);
    expect(formatRoundLastActionLine({ kind: "camera_changed", detail: "reset_view" })).toMatch(/reset/i);
    expect(formatRoundLastActionLine({ kind: "camera_changed", detail: "hole_frame" })).toMatch(/framed/i);
  });

  it("returns null when there is no last action yet", () => {
    expect(formatRoundLastActionLine(null)).toBeNull();
  });

  it("describes loading a stored tee shot without firing", () => {
    const line = formatRoundLastActionLine({ kind: "stored_tee_loaded" });
    expect(line).toMatch(/stored tee shot copied/i);
    expect(line).toMatch(/not fired/i);
  });

  it("labels terrain overrides of the stored tee shot", () => {
    expect(formatStoredTeeOverrideLine("start")).toMatch(/override/i);
    expect(formatRoundLastActionLine({ kind: "stored_tee_override", part: "aim" })).toMatch(/override/i);
  });
});