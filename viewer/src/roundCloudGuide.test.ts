import { describe, expect, it } from "vitest";

import type { HoleShotCloud } from "./shot";
import type { AimRank, SurfaceMix } from "./round";
import type { RoundActionState } from "./roundHints";
import {
  CLOUD_DRAW_DISCLAIMER,
  cloudButtonLabel,
  cloudFailedOutcome,
  cloudGuideBlockedExplanation,
  formatCloudSummary,
  formatGuidePanel,
  formatSurfaceMixNote,
  guideButtonLabel,
  guideFailedOutcome,
  shouldIgnoreCloudClick,
  shouldIgnoreGuideClick,
} from "./roundCloudGuide";

const ready: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: false,
  playServerOk: true,
  busy: false,
};

const sampleCloud: Pick<HoleShotCloud, "trajectory_count_completed" | "modes"> & { search_region: string } = {
  search_region: "Monte Carlo rest sample",
  trajectory_count_completed: 80,
  modes: [
    {
      mode_index: 0,
      point_count: 40,
      fraction_of_total: 0.5,
      disk_containing_50: { center_local_x_m: 1, center_local_z_m: 2, radius_m: 3 },
      disk_containing_90: { center_local_x_m: 1, center_local_z_m: 2, radius_m: 6 },
    },
    {
      mode_index: 1,
      point_count: 40,
      fraction_of_total: 0.5,
      disk_containing_50: { center_local_x_m: 10, center_local_z_m: 20, radius_m: 4 },
      disk_containing_90: { center_local_x_m: 10, center_local_z_m: 20, radius_m: 8 },
    },
  ],
};

const sampleMix: SurfaceMix = {
  counts: { fairway: 50, water: 5, bunker: 3 },
  higher_search_uncertainty: 8,
  note: "test",
};

const sampleAims: AimRank[] = [
  { aim_azimuth_deg_from_east: 12.5, score: 0.82, counts: { fairway: 4 } },
  { aim_azimuth_deg_from_east: -3.0, score: 0.61, counts: { rough: 2 } },
  { aim_azimuth_deg_from_east: 45.0, score: 0.4, counts: { water: 1 } },
];

describe("cloud and guide click guards", () => {
  it("ignores cloud and guide when start, aim, server, or busy block them", () => {
    expect(shouldIgnoreCloudClick(ready)).toBe(false);
    expect(shouldIgnoreGuideClick(ready)).toBe(false);
    expect(shouldIgnoreCloudClick({ ...ready, hasStart: false })).toBe(true);
    expect(shouldIgnoreGuideClick({ ...ready, hasAim: false })).toBe(true);
    expect(shouldIgnoreCloudClick({ ...ready, playServerOk: false })).toBe(true);
    expect(shouldIgnoreGuideClick({ ...ready, busy: true })).toBe(true);
  });

  it("explains missing start or aim through the shared hint helper", () => {
    expect(cloudGuideBlockedExplanation({ ...ready, hasStart: false }, "cloud")).toContain("start");
    expect(cloudGuideBlockedExplanation({ ...ready, hasAim: false }, "guide")).toContain("aim");
  });

  it("shows busy labels only for the active request", () => {
    expect(cloudButtonLabel(true, "cloud")).toContain("Drawing");
    expect(cloudButtonLabel(true, "guide")).toBe("Dispersion cloud");
    expect(guideButtonLabel(true, "guide")).toContain("Comparing");
    expect(guideButtonLabel(true, "fire")).toBe("Compare aims");
  });
});

describe("cloud and guide formatters", () => {
  it("summarizes draws, separate mode disks, and the not-measured disclaimer", () => {
    const text = formatCloudSummary(sampleCloud);
    expect(text).toContain("80 draws");
    expect(text).toContain("2 modes");
    expect(text).toContain("not merged");
    expect(text).toContain(CLOUD_DRAW_DISCLAIMER);
  });

  it("formats surface mix and every ranked aim line", () => {
    expect(formatSurfaceMixNote(sampleMix)).toContain("water 5");
    expect(formatSurfaceMixNote(sampleMix)).toContain("8");

    const guide = formatGuidePanel({
      score_definition: "fraction of rests on green or fairway minus water penalty",
      aims: sampleAims,
    });
    expect(guide.scoreDefinition).toContain("green or fairway");
    expect(guide.aimLines).toHaveLength(3);
    expect(guide.aimLines[0]).toBe("12.5° score 0.82");
    expect(guide.aimLines[2]).toContain("45.0°");
  });

  it("keeps server error text for cloud and guide failures", () => {
    expect(cloudFailedOutcome(new Error("cloud failed")).cloudError).toBe("cloud failed");
    expect(guideFailedOutcome("guide failed").guideError).toBe("guide failed");
  });
});