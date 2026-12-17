import { describe, expect, it } from "vitest";
import { finderView } from "./finder";
import { visibleRestBands, type HoleShotCloud } from "./shot";

// Test-only local rests, independent of any stored or simulated shot.
const cloud: HoleShotCloud = {
  hole: 1,
  note: "Assumed search",
  uncertainty: "Model-weighted",
  resting_local_x_m: [35, 40],
  resting_local_z_m: [15, 20],
  modes: [],
  trajectory_count_completed: 2,
};

describe("Ball Finder presentation", () => {
  it("uses the search alone for both map and drawer", () => {
    const view = finderView("tee", { key: "tee", cloud });
    expect(view.layers).toEqual({ holeShot: null, holeShotCloud: cloud, storedTeeShot: null, roundShots: [] });
    expect(view.drawer).toEqual({ shot: null, cloud, comparisons: [] });
    expect(view.note).toBe(cloud.uncertainty);
  });

  it("keeps a delayed pin from changing a pending or displayed search aim", () => {
    expect(finderView("tee", { key: "tee" }).keepAim).toBe(true);
    expect(finderView("tee", { key: "tee", cloud }).keepAim).toBe(true);
    expect(finderView("new lie", { key: "tee", cloud }).keepAim).toBe(false);
    expect(finderView("tee", null).keepAim).toBe(false);
  });

  it("keeps split groups distinct and the legend in sync with visible rings", () => {
    const rest = [0, 1].flatMap((group) =>
      [0.5, 0.8, 0.95].map((fraction) => ({ group, fraction, points: [] })),
    );
    const bands = visibleRestBands({ ...cloud, regions: { rest } });
    expect(bands.map(({ region }) => region.fraction)).toEqual([0.5, 0.8, 0.5, 0.8]);
    expect(new Set(bands.map((band) => band.key)).size).toBe(4);
    expect(bands[0].color).not.toBe(bands[1].color);
    expect(bands[0].color).toBe(bands[2].color);
    expect(visibleRestBands(null)).toEqual([]);
  });

  it("ignores earlier responses after the inputs change", () => {
    const fresh = finderView("new lie", null);
    expect(finderView("new lie", { key: "tee", cloud })).toEqual(fresh);
    expect(finderView("new lie", { key: "tee", error: "Earlier failure" })).toEqual(fresh);
    expect(fresh.layers.holeShotCloud).toBeNull();
    expect(fresh.drawer.cloud).toBeNull();
  });

  it("shows empty and failed search messages without zero-yard results", () => {
    const empty = finderView("tee", {
      key: "tee",
      cloud: { ...cloud, trajectory_count_completed: 0, resting_local_x_m: [], resting_local_z_m: [], uncertainty: "No draws" },
    });
    expect(empty.note).toBe("No draws");
    expect(empty.layers.holeShotCloud).toBeNull();
    expect(empty.drawer.cloud).toBeNull();
    const failed = finderView("tee", { key: "tee", error: "Offline" });
    expect(failed.error).toBe("Offline");
    expect(failed.layers.holeShotCloud).toBeNull();
  });
});
