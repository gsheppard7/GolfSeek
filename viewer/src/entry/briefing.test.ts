import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OptimalZonesResponse, PlanHoleResponse, SavedHoleStrategy, SavedStrategiesResponse } from "../plannerApi";
import type { Club } from "../round";
import { parseZoneMap } from "../strategyZones";
import { deriveBriefing, pickerItems, savedForHole, type BriefingInput } from "./briefing";
import { BriefingCard, HoleBriefing, type BriefingCardProps } from "./HoleBriefing";
import { spotCard } from "./spotView";
import { HolePicker } from "./HolePicker";
import { failedState, startLoad } from "./useHoleBriefing";

// Test-only geometry in local meters. Not course data.
const YD = 0.9144;
const box = (x: number, z: number) => [
  { x, z },
  { x: x + 10, z },
  { x: x + 10, z: z + 10 },
];
function target(id: string, kind: string, club: string, from: number, to: number, extra = {}) {
  return {
    id,
    kind,
    label: id,
    sublabel: `${id} target`,
    club_id: club,
    club_name: club.toUpperCase(),
    origin_xz: { x: 0, z: from },
    center_xz: { x: 0, z: to },
    distance_from_origin_yd: Math.abs(to - from) / YD,
    distance_to_pin_yd: (360 + to) / YD,
    polygons: [{ outer: box(20, to) }],
    ...extra,
  };
}
const optimal = {
  hole: 6,
  par: 4,
  mapped: true,
  distance_yd: 360 / YD,
  zones: [
    target("tee", "club_plan", "driver", 0, -220, { aim_point_xz: { x: 4, z: -220 } }),
    target("approach", "approach", "iron8", -220, -360),
    target("ring", "pin_inner", "iron8", -220, -360),
  ],
  routes: [],
} as unknown as OptimalZonesResponse;

const ring = [
  [0, 0],
  [6, 0],
  [6, 6],
  [0, 0],
];
const rawZone = (extra = {}) => ({
  kind: "best",
  side: null,
  point_xz: [0, -220],
  polygon_xz: [ring],
  distance_to_pin_m: 137.16,
  delta_strokes: -0.25,
  confidence: "estimated",
  reasons: [],
  ...extra,
});
const zoneMap = parseZoneMap(
  {
    hole: 6,
    par: 4,
    pin_xz: [0, -360],
    stages: [
      {
        stage: "tee",
        profile: "own",
        start_xz: [0, 0],
        best: [rawZone()],
        avoid: [
          rawZone({ kind: "water", side: "left", delta_strokes: null, confidence: "uncertain" }),
          rawZone({ kind: "costly", delta_strokes: 0.4 }),
        ],
      },
    ],
  },
  6,
);

const saved = {
  hole: 6,
  par: 4,
  label: "Plan A: Driver",
  source: "plan_a",
  shot_clubs: ["driver"],
  aim_mode: "fairway",
  expected_strokes: 4.25,
  penalty_rate: 0.125,
  wind_speed_m_s: 3,
  wind_from_deg: 270,
} as unknown as SavedHoleStrategy;

const plan = {
  hole: 6,
  count: 24,
  recommended: { key: "plan_b" },
  plans: [
    { label: "Plan A", name: "Driver", selected: 0, trials: [], stats: { mean: 5, penalty_holes: 0 } },
    {
      label: "Plan B",
      name: "3-wood",
      selected: 1,
      stats: { mean: 4.5, penalty_holes: 6 },
      trials: [
        { shots: [] },
        {
          shots: [
            {
              club: "3-wood",
              phase: "Tee",
              request: { aim_azimuth_deg: -90 },
              shot: {
                start: { local_x_m: 0, local_z_m: 0 },
                rest: { local_x_m: 9, local_z_m: -210, surface_class: "light_rough" },
                carry_m: 200,
                distance_remaining_m: 137.16,
              },
            },
          ],
        },
      ],
    },
  ],
} as unknown as PlanHoleResponse;

const clubs: Club[] = [{ id: "driver", name: "Driver" }];
const input: BriefingInput = {
  hole: 6,
  scorecard: { hole: 6, name: "Test Six", par: 4, yards: { back: 401 } },
  teeSet: { id: "back", name: "Back" },
  mapped: true,
  online: true,
  clubs,
  saved,
  optimal: { status: "ready", data: optimal },
  zones: { status: "ready", data: zoneMap },
  plan: { status: "idle" },
};
const offline = { status: "offline" } as const;
const derive = (extra: Partial<BriefingInput> = {}) => deriveBriefing({ ...input, ...extra });

/** Collect rendered elements by calling the hook-free components directly. */
function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  return [node, ...elements((node.props as { children?: ReactNode }).children)];
}
function press(tree: ReactNode, prop: string, value: unknown) {
  const button = elements(tree).find((item) => item.props[prop] === value);
  expect(button).toBeDefined();
  button!.props.onClick();
}

const noop = () => {};
function cardProps(extra: Partial<BriefingCardProps> = {}): BriefingCardProps {
  return {
    model: derive(),
    activeStep: null,
    stage: "tee",
    selectedZone: null,
    onStep: noop,
    onStage: noop,
    onZone: noop,
    onRunPlan: noop,
    onCancelPlan: noop,
    onRetry: noop,
    onPickHole: noop,
    onSelectHole: noop,
    onOpenPlanner: noop,
    onOpenSimulator: noop,
    onOpenSpotView: noop,
    onClose: noop,
    ...extra,
  };
}
const html = (extra: Partial<BriefingInput>) =>
  renderToStaticMarkup(createElement(BriefingCard, cardProps({ model: derive(extra) })));

describe("hole picker", () => {
  const list = { player_id: "p1", holes: { "6": saved } } as unknown as SavedStrategiesResponse;
  const props = {
    holes: [{ hole: 6, name: "Test Six", par: 4, yards: { back: 401 } }],
    teeSet: input.teeSet,
    selected: 6,
    mappedHoles: new Set([6]),
    savedStrategies: list,
    playerId: "p1",
    onSelectHole: noop,
  };

  it("always offers 18 holes and leaves unknown values empty", () => {
    const items = pickerItems(props.holes, "back", props.mappedHoles, list, "p1");
    expect(items).toHaveLength(18);
    expect(items[5]).toMatchObject({ hole: 6, par: 4, yards: 401, mapped: true, saved: true });
    expect(items[6]).toMatchObject({ hole: 7, par: null, yards: null, mapped: false, saved: false });
    expect(pickerItems([], "back", null, null, "p1")[0].mapped).toBeNull();
  });

  it("selects mapped and unmapped holes", () => {
    const onSelectHole = vi.fn();
    const tree = HolePicker({ ...props, onSelectHole });
    press(tree, "data-hole", 6);
    press(tree, "data-hole", 7);
    expect(onSelectHole.mock.calls).toEqual([[6], [7]]);
    const markup = renderToStaticMarkup(createElement(HolePicker, props));
    expect(markup.match(/Not mapped/g)).toHaveLength(17);
  });

  it("separates none saved from a list that is missing or belongs to another golfer", () => {
    expect(savedForHole(list, "p1", 6)).toBe(saved);
    expect(savedForHole(list, "p1", 7)).toBeNull();
    expect(savedForHole(list, "p2", 6)).toBeUndefined();
    expect(savedForHole(null, "p1", 6)).toBeUndefined();
  });
});

describe("briefing derivation", () => {
  it("combines the scorecard, saved club and zone model", () => {
    const model = derive();
    expect(model).toMatchObject({ status: "ready", par: 4, yards: 401, teeName: "Back", strategy: "saved" });
    expect(model.mappedLengthM).toBeCloseTo(360);
    expect(model.steps.map((step) => [step.title, step.club, step.source])).toEqual([
      ["Tee shot", "Driver", "saved"],
      ["Approach", "IRON8", "optimal"],
    ]);
    expect(model.steps[0].remainingM).toBeCloseTo(140);
    expect(model.cards.map((card) => card.id)).toEqual(["strategy", "favor", "avoid"]);
    expect(model.cards[0].body).toContain("4.25 strokes");
    expect(model.cards[0].body).toContain("12.5% of simulated holes had a penalty");
  });

  it("gives focus points and target lines in local meters", () => {
    const [tee] = derive().steps;
    expect(tee.line).toEqual({ from: { x: 0, z: 0 }, to: { x: 4, z: -220 } });
    expect(tee.points).toEqual([{ x: 0, z: 0 }, { x: 4, z: -220 }, ...box(20, -220)]);
    expect(tee.distanceM).toBeCloseTo(Math.hypot(4, 220));
  });

  it("does not attach a target when the zone model used another club", () => {
    const model = derive({ saved: { ...saved, shot_clubs: ["iron2", "iron8"] } });
    expect(model.steps).toHaveLength(2);
    expect(model.steps[0]).toMatchObject({ club: "iron2", target: null, line: null, distanceM: null, points: [] });
    expect(model.steps[1].line).not.toBeNull();
  });

  const holeZones = (par: number, length: number, zones: unknown[]) =>
    ({ status: "ready", data: { ...optimal, par, distance_yd: length / YD, zones } as unknown as OptimalZonesResponse }) as const;
  const par5 = [
    target("tee", "club_plan", "driver", 0, -230),
    target("layup", "layup", "iron7", -230, -380, { aim_point_xz: { x: 3, z: -380 } }),
    target("approach", "approach", "iron7", -380, -500),
  ];

  it("gives a repeated club the target for its own place in the order", () => {
    const { steps } = derive({
      saved: { ...saved, shot_clubs: ["driver", "iron7", "iron7", "iron7"] },
      optimal: holeZones(5, 500, par5),
    });
    expect(steps.map((step) => step.title)).toEqual(["Tee shot", "Layup", "Approach", "Shot 4"]);
    expect(steps[1].line).toEqual({ from: { x: 0, z: -230 }, to: { x: 3, z: -380 } });
    expect(steps[2].line).toEqual({ from: { x: 0, z: -380 }, to: { x: 0, z: -500 } });
    expect(steps[1].points).not.toEqual(steps[2].points);
    expect(steps[3]).toMatchObject({ target: null, line: null, distanceM: null, points: [] });
  });

  it("does not repeat a par 4 approach, and keeps the order past an automatic club", () => {
    const repeated = derive({ saved: { ...saved, shot_clubs: ["driver", "iron8", "iron8"] } }).steps;
    expect(repeated[1].line).not.toBeNull();
    expect(repeated[2]).toMatchObject({ target: null, line: null, points: [] });
    const auto = derive({
      saved: { ...saved, shot_clubs: ["driver", "", "iron7"] },
      optimal: holeZones(5, 500, par5),
    }).steps;
    expect(auto[1]).toMatchObject({ club: "Automatic club", line: null });
    expect(auto[2].title).toBe("Approach");
    expect(auto[2].detail).toContain("not from your previous shot");
  });

  it("leaves a later target out when the zone model does not settle which shot it is for", () => {
    // Test-only par 5 reply whose approach starts at a layup that the reply does not list.
    const unlisted = [par5[0], par5[2]];
    const shots = { ...saved, shot_clubs: ["driver", "iron7", "iron7"] };
    const steps = derive({ saved: shots, optimal: holeZones(5, 500, unlisted) }).steps;
    expect(steps.map((step) => step.line != null)).toEqual([true, false, false]);
    // Two different second-shot targets for one club.
    const split = [par5[0], target("go", "go_for_it", "iron7", -230, -500), par5[1], par5[2]];
    expect(derive({ saved: shots, optimal: holeZones(5, 500, split) }).steps[1].line).toBeNull();
  });

  it("never pairs a pin-aim strategy with an offset or landing-area target", () => {
    const pinAim: SavedHoleStrategy = { ...saved, aim_mode: "pin" };
    const offset = [{ ...par5[0], aim_offset_deg: 6.5 }, par5[1], par5[2]];
    const model = derive({
      pin: { x: 0, z: -500 },
      saved: { ...pinAim, shot_clubs: ["driver", "iron7", "iron7"] },
      optimal: holeZones(5, 500, offset),
    });
    expect(model.cards[0].body).toContain("Aim at the pin.");
    expect(model.steps.map((step) => step.line != null)).toEqual([false, false, true]);
    expect(model.steps[0]).toMatchObject({ target: null, distanceM: null, points: [] });
    expect(model.steps[0].detail).toContain("aims at the pin");
    // The model's landing-area route is not added after a lone pin-aim tee club.
    expect(derive({ saved: pinAim, optimal: holeZones(5, 500, offset) }).steps).toHaveLength(1);
    const straight = [{ ...par5[0], aim_offset_deg: 0.1 }, par5[1], par5[2]];
    expect(derive({ saved: pinAim, optimal: holeZones(5, 500, straight) }).steps[0].line).not.toBeNull();
  });

  it("draws a pin-aim approach to the pin, not to the center of a clipped zone", () => {
    const pin = { x: 0, z: -500 };
    // Test-only approach zone whose center sits 3 m right and 2 m short of the pin.
    const displaced = { ...par5[2], center_xz: { x: 3, z: -498 } };
    const extra = {
      saved: { ...saved, aim_mode: "pin", shot_clubs: ["driver", "iron7", "iron7"] } as SavedHoleStrategy,
      optimal: holeZones(5, 500, [par5[0], par5[1], displaced]),
    };
    const step = derive({ ...extra, pin }).steps[2];
    expect(step.line).toEqual({ from: { x: 0, z: -380 }, to: pin });
    expect(step.distanceM).toBeCloseTo(120);
    expect(step.points).toContainEqual(pin);
    expect(step.points).not.toContainEqual(displaced.center_xz);
    // Without the pin's own position there is no target to claim.
    expect(derive(extra).steps[2]).toMatchObject({ target: null, line: null, distanceM: null, points: [] });
  });

  it("shows one full shot on a par 3", () => {
    const zones = [
      target("tee", "club_plan", "driver", 0, -150, { target_surface: "green" }),
      target("approach", "approach", "driver", 0, -150),
    ];
    const data = { ...optimal, par: 3, distance_yd: 150 / YD, zones } as unknown as OptimalZonesResponse;
    expect(derive({ optimal: { status: "ready", data } }).steps).toHaveLength(1);
    expect(derive({ saved: null, optimal: { status: "ready", data } }).steps).toHaveLength(1);
  });

  it("keeps best and avoid zones apart and warns only about mapped hazards", () => {
    const model = derive();
    expect(model.best.map((item) => item.zone.id)).toEqual(["tee-best-1"]);
    expect(model.avoid.map((item) => item.zone.id)).toEqual(["tee-avoid-1", "tee-avoid-2"]);
    expect(model.hazards).toHaveLength(1);
    expect(model.hazards[0]).toMatchObject({ lowConfidence: true, source: "zones" });
    expect(model.hazards[0].text).toBe("Tee: Water left of the pin, 150 yd to the pin");
  });

  it("uses the recommended plan after an explicit run", () => {
    const model = derive({ saved: null, plan: { status: "ready", data: plan } });
    expect(model).toMatchObject({ strategy: "plan", canRunPlan: false });
    const [step] = model.steps;
    expect(step).toMatchObject({ club: "3-wood", distanceM: 200, source: "plan" });
    expect(step.line!.to.x).toBeCloseTo(0);
    expect(step.line!.to.z).toBeCloseTo(-200);
    expect(step.points).toHaveLength(3);
    expect(step.detail).toContain("light rough, 150 yd from the pin");
    expect(model.cards[0].body).toBe("Averaged 4.50 strokes over 24 simulated holes. 25% of simulated holes had a penalty.");
  });

  it("keeps the half that loaded when the other fails", () => {
    const model = derive({ zones: { status: "error", message: "Zone failure." } });
    expect(model.status).toBe("partial");
    expect(model.steps).toHaveLength(2);
    expect(model.problems).toEqual(["Best and avoid zones unavailable. Zone failure."]);
    expect(model.hazardNote).toContain("unavailable");
    const other = derive({ optimal: { status: "error", message: "No." } });
    expect(other.status).toBe("partial");
    expect(other.best).toHaveLength(1);
    expect(other.steps[0]).toMatchObject({ club: "Driver", distanceM: null });
  });

  it("reports offline, failed, loading and unmapped states", () => {
    expect(derive({ optimal: offline, zones: offline }).status).toBe("offline");
    expect(derive({ online: false }).status).toBe("offline");
    const error = { status: "error", message: "No." } as const;
    expect(derive({ optimal: error, zones: error }).status).toBe("error");
    expect(derive({ zones: { status: "loading" } }).status).toBe("loading");
    expect(derive({ mapped: false }).status).toBe("unmapped");
    const unmapped = { ...optimal, mapped: false, zones: [] };
    expect(derive({ mapped: null, optimal: { status: "ready", data: unmapped } }).status).toBe("unmapped");
  });

  it("ignores data for another hole and leaves missing scorecard values empty", () => {
    const model = derive({ hole: 7, plan: { status: "ready", data: plan } });
    expect(model).toMatchObject({ par: null, yards: null, name: null, strategy: "unknown" });
    expect(model.steps).toEqual([]);
    expect(model.best).toEqual([]);
    expect(derive({ scorecard: { hole: 6, par: 0, yards: {} } })).toMatchObject({ par: null, yards: null });
  });
});

describe("briefing card", () => {
  it("focuses the tapped step", () => {
    const onStep = vi.fn();
    const props = cardProps({ onStep });
    press(BriefingCard(props), "data-step", "saved-1");
    expect(onStep).toHaveBeenCalledWith(props.model.steps[0]);
    expect(onStep.mock.calls[0][0].points.length).toBeGreaterThan(2);
  });

  it("offers a plan run only when nothing is saved", () => {
    expect(html({})).not.toContain('data-action="run-plan"');
    const empty = html({ saved: null });
    expect(empty).toContain("No saved strategy for this hole.");
    expect(empty).toContain('data-action="run-plan"');
    expect(html({ saved: undefined })).toContain("Saved strategies are not available right now.");
    expect(html({ saved: null, online: false })).not.toContain('data-action="run-plan"');
    const onRunPlan = vi.fn();
    press(BriefingCard(cardProps({ model: derive({ saved: null }), onRunPlan })), "data-action", "run-plan");
    expect(onRunPlan).toHaveBeenCalledOnce();
  });

  it("renders each unavailable state plainly", () => {
    expect(html({ online: false })).toContain("Shot simulation is offline.");
    expect(html({ zones: { status: "loading" } })).toContain("Loading strategy");
    expect(html({ mapped: false })).toContain("not mapped yet");
    expect(html({ zones: { status: "error", message: "No." } })).toContain('data-action="retry"');
    expect(html({ scorecard: null }).match(/>Unavailable</g)).toHaveLength(2);
    expect(html({})).toContain("Model estimates on unverified mapping.");
  });

  it("opens on the picker, then on a loading briefing", () => {
    const props = {
      holes: [input.scorecard!],
      teeSet: input.teeSet,
      mappedHoles: new Set([6]),
      savedStrategies: null,
      online: true,
      playerId: "p1",
      clubs,
      miss: { lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 },
      wind: "0",
      windFrom: "0",
      onSelectHole: noop,
      onFocusStep: noop,
      onZones: noop,
      onOptimalZones: noop,
      onOpenPlanner: noop,
      onOpenSimulator: noop,
      onOpenSpotView: noop,
      onClose: noop,
    };
    const render = (hole: number | null) => renderToStaticMarkup(createElement(HoleBriefing, { ...props, hole }));
    expect(render(null)).toContain("Which hole is next?");
    expect(render(6)).toContain('data-status="loading"');
  });
});

describe("briefing requests", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("aborts and silences a request when the hole or golfer changes", async () => {
    let finish: (value: { hole: number }) => void = noop;
    let signal: AbortSignal | undefined;
    const done = vi.fn();
    const cancel = startLoad(
      6,
      (given) => {
        signal = given;
        return new Promise<{ hole: number }>((resolve) => (finish = resolve));
      },
      done,
    );
    cancel();
    finish({ hole: 6 });
    await settle();
    expect(signal!.aborted).toBe(true);
    expect(done).not.toHaveBeenCalled();
  });

  it("reports success, failure, offline and a reply for the wrong hole", async () => {
    const done = vi.fn();
    startLoad(6, () => Promise.resolve({ hole: 6 }), done);
    startLoad(6, () => Promise.resolve({ hole: 7 }), done);
    startLoad(6, () => Promise.reject(new Error("Broken.")), done);
    await settle();
    const states = done.mock.calls.map(([state]) => state);
    expect(states).toContainEqual({ status: "ready", data: { hole: 6 } });
    expect(states).toContainEqual({ status: "error", message: "The reply is for a different hole." });
    expect(states).toContainEqual({ status: "error", message: "Broken." });
    expect(failedState("Shot simulation is offline.")).toEqual(offline);
  });
});

it("shows the opening denominator and median in the briefing and Spot View only for current conditions", () => {
  const caddie = {
    version: "caddie.v1", units: "m", input_id: "test-only", club_id: "wood3", hole: 6,
    draws: 16, counts: { penalty: 4, water: 3, bunker: 1, fairway_or_green: 8, unfinished: 2 },
    probabilities: { penalty: .25, water: 3/16, bunker: 1/16, fairway_or_green: .5, unfinished: .125 },
    max_probability_se: .125, danger_side: "right", water_on_line: true, water_carry_m: 91.44,
    origin_xz: [0,0], aim_xz: [0,-180], pin_xz: [0,-340], rest_xz: [1,-190], carry_m: 180,
    landing_window_xz: [[-10,-190],[10,-170]], fairway_green_window_xz: null,
    assumptions: { wind_speed_m_s: 3, wind_from_deg: 90, gust_fraction_sd: .12 },
    expected_strokes: 4.2, downside_strokes: 1.5,
  };
  const data = { ...plan, plans: [plan.plans[0], { ...plan.plans[1], shot_clubs: ["wood3"], caddie }] } as PlanHoleResponse;
  const current: Partial<BriefingInput> = {
    saved: null, weather: { speed: 3, from: 90, guide: true }, plan: { status: "ready", data },
  };
  const model = derive(current);
  expect(model.steps[0].distanceM).toBe(180);
  expect(html(current)).toContain("25% (4/16)");
  expect(html(current)).toContain("12.5 pp");
  expect(spotCard(model, 0).advice[0].body).toContain("25% (4/16)");
  expect(derive({ ...current, online: false }).opening).toBeNull();
  expect(derive({ ...current, pin: { x: 0, z: -330 } }).opening).toBeNull();
  expect(derive({ ...current, weather: { speed: 4, from: 90, guide: true } }).opening).toBeNull();
  expect(derive({ ...current, saved }).opening).toBeNull();
  expect(derive({ ...current, saved: undefined }).opening).toBeNull();
});
