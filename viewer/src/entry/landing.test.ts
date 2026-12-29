import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SavedStrategiesResponse } from "../plannerApi";
import { LandingView } from "./LandingView";
import { landingSummary, LAUNCH_CARDS, LEAVE_MS, launchDelay, type LandingInput } from "./landing";

// Test-only course. Not real scorecard data.
const input: LandingInput = {
  scorecard: {
    name: "Test Links",
    tee_sets: [
      { id: "back", name: "Back" },
      { id: "front", name: "Front" },
    ],
    holes: [
      { hole: 1, name: "One", par: 4, yards: { back: 1400, front: 300 } },
      { hole: 2, name: "Two", par: 3, yards: { back: 150 } },
    ],
  },
  manifest: { course_id: "test", course_name: "Test Course", verified_extent: false, verification_note: "Check it." },
  teeSetId: "back",
  mappedHoles: new Set([1]),
  savedStrategies: { player_id: "p1", saved_count: 1, holes: {} } as unknown as SavedStrategiesResponse,
  playerId: "p1",
};
const noop = () => {};
const render = (extra: Partial<LandingInput> = {}) =>
  renderToStaticMarkup(
    createElement(LandingView, {
      ...input,
      ...extra,
      onPlayHole: noop,
      onPlanHole: noop,
      onSimulateShot: noop,
      onOpenProfile: noop,
    }),
  );

describe("landing summary", () => {
  it("totals the supplied scorecard for the selected tee", () => {
    expect(landingSummary(input)).toMatchObject({
      courseName: "Test Course",
      par: 7,
      yards: 1550,
      teeName: "Back",
      holeCount: 2,
      mappedCount: 1,
      savedCount: 1,
      verification: "unverified",
    });
  });

  it("reports no total when any hole is missing", () => {
    expect(landingSummary({ ...input, teeSetId: "front" }).yards).toBeNull();
    const holes = [{ hole: 1, par: 0, yards: {} }];
    expect(landingSummary({ ...input, scorecard: { holes } }).par).toBeNull();
  });

  it("keeps missing inputs unavailable", () => {
    const empty = landingSummary({
      ...input,
      scorecard: null,
      manifest: null,
      mappedHoles: null,
      savedStrategies: null,
    });
    expect(empty).toMatchObject({ par: null, yards: null, mappedCount: null, savedCount: null });
    expect(empty.verification).toBe("unavailable");
  });

  it("ignores saved strategies from another golfer", () => {
    expect(landingSummary({ ...input, playerId: "p2" }).savedCount).toBeNull();
  });
});

describe("landing view", () => {
  it("shows the summary, map status and all four launch cards", () => {
    const html = render();
    for (const text of ["Test Course", "1,550", "1 / 2", "Unverified course map", "Check it."])
      expect(html).toContain(text);
    expect(LAUNCH_CARDS.map((card) => card.title)).toEqual([
      "Play a Hole",
      "Plan a Hole",
      "Simulate a Shot",
      "Golfer Profile",
    ]);
    for (const card of LAUNCH_CARDS) expect(html).toContain(`data-launch="${card.id}"`);
  });

  it("says unavailable instead of guessing", () => {
    const html = render({ scorecard: null, mappedHoles: null, savedStrategies: null });
    expect(html.match(/>Unavailable</g)).toHaveLength(4);
  });

  it("skips the exit fade for reduced motion and for the profile", () => {
    expect(launchDelay("play", false)).toBe(LEAVE_MS);
    expect(launchDelay("play", true)).toBe(0);
    expect(launchDelay("profile", false)).toBe(0);
  });
});
