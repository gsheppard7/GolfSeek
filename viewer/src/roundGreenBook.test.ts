import { describe, expect, it } from "vitest";

import type { RoundActionState } from "./roundHints";
import {
  formatGreenReadNote,
  formatHoleBookLine,
  formatHoleBookNote,
  formatHoleBookPanel,
  greenReadFailedOutcome,
  greenReadServerOfflineOutcome,
  holeBookFailedOutcome,
  holeBookServerOfflineOutcome,
  holesWithTeeToGreenDistance,
  HOLE_BOOK_EMPTY_MESSAGE,
  NOT_ON_GREEN_MESSAGE,
  shouldIgnoreGreenReadClick,
  shouldIgnoreHoleBookClick,
} from "./roundGreenBook";

const ready: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: false,
  playServerOk: true,
  busy: false,
};

describe("green read and hole book click guards", () => {
  it("ignores green read when aim or server is missing", () => {
    expect(shouldIgnoreGreenReadClick(ready)).toBe(false);
    expect(shouldIgnoreGreenReadClick({ ...ready, hasAim: false })).toBe(true);
    expect(shouldIgnoreGreenReadClick({ ...ready, playServerOk: false })).toBe(true);
  });

  it("ignores hole book only when the server is down", () => {
    expect(shouldIgnoreHoleBookClick(ready)).toBe(false);
    expect(shouldIgnoreHoleBookClick({ ...ready, hasAim: false })).toBe(false);
    expect(shouldIgnoreHoleBookClick({ ...ready, playServerOk: false })).toBe(true);
  });
});

describe("green read formatter", () => {
  it("shows drop along downhill azimuth on a green", () => {
    const text = formatGreenReadNote({
      note: "Grid measurement along the downhill azimuth to the polygon edge. Not a Stimpmeter reading.",
      drop_m: 1.25,
      downhill_azimuth_deg_from_north: 182,
    });
    expect(text).toContain("Stimpmeter");
    expect(text).toContain("1.25 m");
    expect(text).toContain("182°");
  });

  it("explains when the point is not on a green", () => {
    expect(
      formatGreenReadNote({
        note: NOT_ON_GREEN_MESSAGE,
        drop_m: null,
      }),
    ).toBe(NOT_ON_GREEN_MESSAGE);
  });
});

describe("hole book formatters", () => {
  const payload = {
    note: "Distances and counts from the playing polygons and the analysis grid. No invented yardage.",
    holes: [
      { hole: 1, tee_to_green_m: 352, elevation_change_m: 2, bunker_count: 3, water: false },
      { hole: 2, tee_to_green_m: null, bunker_count: 0, water: false },
      { hole: 3, tee_to_green_m: 410.5, elevation_change_m: -1, bunker_count: 1, water: true },
    ],
  };

  it("lists only holes with a tee-to-green distance", () => {
    const listed = holesWithTeeToGreenDistance(payload.holes);
    expect(listed.map((h) => h.hole)).toEqual([1, 3]);
    expect(formatHoleBookLine(listed[1])).toContain("water");
    const panel = formatHoleBookPanel(payload);
    expect(panel.holeLines).toHaveLength(2);
    expect(panel.holeLines[0]).toContain("H1 352");
    expect(formatHoleBookNote(payload)).toContain("No invented yardage");
    expect(formatHoleBookNote(payload)).not.toContain("H2");
  });

  it("does not invent holes when none have distance", () => {
    const empty = formatHoleBookPanel({
      note: "No invented yardage.",
      holes: [
        { hole: 10, tee_to_green_m: null, bunker_count: 0, water: false },
        { hole: 11, tee_to_green_m: null, bunker_count: 0, water: false },
      ],
    });
    expect(empty.holeLines).toHaveLength(0);
    expect(empty.preamble).toContain(HOLE_BOOK_EMPTY_MESSAGE);
  });

  it("keeps server error text for failures", () => {
    expect(greenReadFailedOutcome(new Error("green failed")).greenReadError).toBe("green failed");
    expect(holeBookFailedOutcome("book failed").holeBookError).toBe("book failed");
    expect(greenReadServerOfflineOutcome("sand-ridge").greenReadError).toBe("Shot simulation is offline.");
    expect(holeBookServerOfflineOutcome("mayfield").holeBookError).toBe("Shot simulation is offline.");
    expect(greenReadServerOfflineOutcome("sand-ridge").greenReadError).not.toContain("python");
  });
});