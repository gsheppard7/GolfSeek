import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Manifest } from "../geo";
import { AreaList, ShotProfile, SurfaceBar } from "../OutcomePanel";
import type { SavedHoleStrategy } from "../plannerApi";
import { ProfilesModal } from "../shell/ProfilesModal";
import { SHOT_ASSUMPTION_WARNING, type HoleShotResult } from "../shot";
import { RoundPanel } from "./RoundPanel";
import { HolePlannerPanel } from "./HolePlannerPanel";
import { InfoDisclosure } from "./InfoDisclosure";
import { ShotSimulatorPanel } from "./ShotSimulatorPanel";
import { StrategyMapPanel } from "./StrategyMapPanel";

const noop = () => {};
const clubs = [
  { id: "driver", name: "Driver", typical_carry_yd: 250, typical_total_yd: 270 },
  { id: "iron7", name: "7-iron", typical_carry_yd: 155, typical_total_yd: 160 },
];
const point = (easting: number) =>
  ({ easting, northing: 0 }) as unknown as NonNullable<ComponentProps<typeof ShotSimulatorPanel>["ball"]>;

function planner(over: Partial<ComponentProps<typeof HolePlannerPanel>> = {}) {
  return renderToStaticMarkup(
    createElement(HolePlannerPanel, {
      mode: "compare",
      onMode: noop,
      onReplay: noop,
      ball: null,
      pin: null,
      onBall: noop,
      golfer: null,
      dispersion: 1,
      hole: 4,
      par: 4,
      playerId: "default",
      playerName: "Test golfer",
      clubs,
      wind: "0",
      windFrom: "0",
      courseId: "test",
      preference: "balanced",
      ranges: {},
      miss: { lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 },
      online: false,
      onSelectHole: noop,
      onScene: noop,
      onOptimalZones: noop,
      onFit: noop,
      onFocus: noop,
      savedStrategies: null,
      onSavedChange: noop,
      ...over,
    }),
  );
}

function simulator(over: Partial<ComponentProps<typeof ShotSimulatorPanel>> = {}) {
  return renderToStaticMarkup(
    createElement(ShotSimulatorPanel, {
      hole: 4,
      par: 4,
      playerId: "default",
      playerName: "Test golfer",
      ball: null,
      target: null,
      targetMode: "pin",
      pickMode: "ball",
      onPickMode: noop,
      onTargetMode: noop,
      onUseTee: noop,
      onClearBall: noop,
      wind: "0",
      windFrom: "0",
      courseId: "test",
      preference: "balanced",
      ranges: {},
      miss: { lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 },
      online: false,
      onOverlay: noop,
      onOptimalZones: noop,
      onPreviewCloud: noop,
      ...over,
    }),
  );
}

function strategy(online: boolean) {
  return renderToStaticMarkup(
    createElement(StrategyMapPanel, {
      mode: "strategy",
      onMode: noop,
      ball: null,
      pin: null,
      onBall: noop,
      miss: { lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 },
      golfer: null,
      onWind: noop,
      onWindFrom: noop,
      clubs,
      hole: 4,
      online,
      onScene: noop,
      onZones: noop,
      wind: "0",
      windFrom: "0",
    } as ComponentProps<typeof StrategyMapPanel>),
  );
}

describe("InfoDisclosure", () => {
  it("keeps the full note in the page while closed", () => {
    const html = renderToStaticMarkup(
      createElement(InfoDisclosure, { badge: "Unverified", label: "Why", tone: "warn", children: "The whole note." }),
    );
    expect(html).toMatch(/^<details/);
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toMatch(/<summary>.*Unverified.*Why.*<\/summary>/);
    expect(html).toContain("The whole note.");
    expect(html).toContain('data-tone="warn"');
  });

  it("can start open", () => {
    const html = renderToStaticMarkup(
      createElement(InfoDisclosure, { badge: "Note", label: "More", defaultOpen: true, children: "Text" }),
    );
    expect(html).toMatch(/<details[^>]* open/);
  });
});

describe("hole planner", () => {
  it("mounts both automatic modes in the production planner with shared conditions", () => {
    const tee = planner({ mode: "hole", online: true });
    expect(tee).toContain("Auto plan · mapped tee");
    expect(tee).toContain("Simulate hole");
    expect(tee).not.toContain("shot-number");
    const empty = planner({ mode: "shot", online: true });
    expect(empty).toContain('aria-label="Hole planning"');
    expect(empty).toContain('aria-pressed="true">Auto shot');
    expect(empty).toContain('for="shot-number"');
    expect(empty).toContain('aria-label="Previous shot number"');
    expect(empty).toContain('aria-label="Next shot number"');
    expect(empty).toMatch(/<button[^>]*disabled=""[^>]*>Simulate auto shot/);
    expect(empty).not.toContain("Plan A shot");
    expect(empty).not.toContain("Wind · m/s");
    const placed = planner({
      mode: "shot", online: true, golfer: "Test bag",
      ball: { point: { ...point(0), elevation: 10 }, lie: "fairway" }, pin: point(91.44),
    });
    expect(placed).toContain("Test bag");
    expect(placed).toContain("fairway · 100 yd to pin");
    expect(placed).toContain("Clear ball");
    expect(placed).toMatch(/<button class="primary">Simulate auto shot/);
  });

  it("renders offline with both plans, the round tab and the shot warning", () => {
    const html = planner();
    expect(html).toContain("Connect the matching course server to run simulations.");
    expect(html).toContain("see a recommendation and expected score");
    expect(html).toContain('aria-label="Plan A shot 1 club"');
    expect(html).toContain('aria-label="Plan B shot 1 club"');
    expect(html).toContain("18-hole round (0/18)");
    expect(html).toContain('aria-label="Trials per plan"');
    expect(html).toContain(SHOT_ASSUMPTION_WARNING);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Compare plans/);
  });

  it("leads with a saved plan and lets the golfer clear it", () => {
    const saved = { hole: 4, label: "Plan A: Driver", shot_clubs: ["driver"], expected_strokes: 4.62 };
    const html = planner({
      savedStrategies: {
        course_id: "test",
        player_id: "default",
        holes: { "4": saved as SavedHoleStrategy },
        saved_count: 1,
        saved_expected_sum: 4.62,
        saved_par_sum: 4,
        verified: false,
      },
    });
    expect(html).toContain("Avg 4.62");
    expect(html).toContain(">Clear</button>");
    expect(html).toContain("18-hole round (1/18)");
    expect(html.indexOf("Avg 4.62")).toBeLessThan(html.indexOf("Plan A shot 1 club"));
  });
});

describe("shot simulator", () => {
  it("renders offline with no ball", () => {
    const html = simulator();
    expect(html).toContain("Not placed");
    expect(html).toContain("to place your ball.");
    expect(html).toContain("Connect the matching course server to run simulations.");
    expect(html).not.toContain("shot-context");
  });

  it("shows meters as display yards once the ball is placed", () => {
    const html = simulator({ ball: point(0), target: point(91.44) });
    expect(html).toContain("<strong>100 yd</strong> to pin");
    expect(html).toContain("Move ball");
  });
});

describe("strategy map", () => {
  it("keeps the unverified-mapping text word for word", () => {
    const html = strategy(false);
    expect(html).toContain(
      "Model estimates based on unverified mapping. Trees add no strokes. They may be unmapped and heights are unknown, so check for a clear line yourself.",
    );
    expect(html).toContain(
      "Best areas have low estimated strokes to finish. Avoid areas include water, sand, unmapped ground and costly positions. Compare strokes within one shot, not between shots. Selecting a zone shows its representative point. Small differences can be model noise. This is not measured course data.",
    );
  });

  it("keeps its state and stage hooks", () => {
    const offline = strategy(false);
    expect(offline).toContain('data-state="offline"');
    expect(offline).toContain("Connect the matching course server to see strategy zones.");
    for (const stage of ["tee", "layup", "approach", "greenside"]) expect(offline).toContain(`data-stage="${stage}"`);
    expect(strategy(true)).toContain('data-state="loading"');
  });
});

describe("golfer profiles", () => {
  const modal = (open: boolean) =>
    renderToStaticMarkup(
      createElement(ProfilesModal, { open, activeId: "default", onClose: noop, onSelect: noop }),
    );

  it("renders nothing when closed and a usable empty dialog when open", () => {
    expect(modal(false)).toBe("");
    const html = modal(true);
    expect(html).toContain('role="dialog"');
    expect(html).toContain("+ New golfer");
    expect(html).toContain("Loading golfer profiles…");
    expect(html).toContain('aria-label="Close profiles"');
  });
});

describe("outcome readouts", () => {
  it("renders surface shares and an empty mix", () => {
    const html = renderToStaticMarkup(createElement(SurfaceBar, { counts: { fairway: 3, deep_rough: 1 } }));
    expect(html).toContain("<b>75%</b>");
    expect(html).toContain("deep rough");
    expect(renderToStaticMarkup(createElement(SurfaceBar, { counts: {} }))).not.toContain("NaN");
  });

  it("keeps the search-share note", () => {
    const html = renderToStaticMarkup(createElement(AreaList, { areas: [], active: 0, onSelect: noop }));
    expect(html).toContain(
      "Each share uses all weighted draws. The outer outline includes the core. Percentages describe the model only.",
    );
  });

  it("keeps the assumed-path note on the shot profile", () => {
    // Synthetic flat grid, for this test only.
    const manifest = { width: 2, height: 2, spacing_m: { x_east: 100, y_north: 100 }, base_elevation_m: 0 };
    const shot = {
      trajectory: [
        { x: 0, y: 0, z: 0 },
        { x: 91.44, y: 0, z: 0 },
      ],
      first_contact: { local_x_m: 91.44, local_z_m: 0 },
    };
    const html = renderToStaticMarkup(
      createElement(ShotProfile, {
        shot: shot as unknown as HoleShotResult,
        grid: {
          manifest: manifest as unknown as Manifest,
          elevation: new Float32Array(4),
          mask: new Uint8Array(4).fill(1),
        },
        onHover: noop,
      }),
    );
    expect(html).toContain("100 yd");
    expect(html).toContain("Assumed path, elevation in meters.");
  });
});

describe("panels.css", () => {
  it("keeps the switch, number controls and disclosures at 44 px and wraps Clear ball at 390 px", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "panels.css"), "utf-8");
    for (const selector of [".planner-modes button", ".simulator :is(button, input, select, summary)"]) {
      const rule = css.split(selector + " {")[1].split("}")[0];
      expect(rule).toContain("min-width: 44px");
      expect(rule).toContain("min-height: 44px");
    }
    expect(css.split("@media (max-width: 390px)")[1]).toMatch(/\.clear-ball\s*\{\s*grid-column: 1 \/ -1/);
  });

  it("gives every shell token a fallback", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "panels.css"), "utf-8");
    expect(css).toContain("var(--gs-pine-950, ");
    expect(css.match(/var\(--gs-[\w-]+\s*\)/g)).toBeNull();
  });
});

it("offers explicit putt scoring only on completed simulated holes", () => {
  const hole = {hole: 1, par: 4, shots: [], penalties: 0, putts: 2, score: 4, unfinished: false};
  const html = renderToStaticMarkup(createElement(RoundPanel, {
    holes: [hole, {...hole, hole: 2, unfinished: true, score: null, putts: null}],
    busy: false, serverOnline: true, status: null, selected: null, error: null,
    onPlay: noop, onCancel: noop, onSelectShot: noop, onScore: noop,
  }));
  expect(html.match(/Update simulated score/g)).toHaveLength(1);
  expect(html).toContain("2 assumed putts");
});
