import { Line } from "@react-three/drei";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Grid } from "../DecisionMap";
import { OptimalZonesLayer } from "../OptimalZonesLayer";
import type { OptimalTargetZone, OptimalZonesResponse, SavedHoleStrategy } from "../plannerApi";
import { briefingOverlay, deriveBriefing } from "./briefing";
import hookSource from "./useHoleBriefing.ts?raw";

vi.mock("@react-three/drei", () => ({ Html: () => null, Line: () => null }));
vi.mock("../shot", async (original) => ({
  ...(await original<typeof import("../shot")>()),
  localGroundYOffset: () => 0,
}));

// Test-only geometry in local meters. Not course data.
const TEE = { x: 0, z: 0 };
const LANDING = { x: 20, z: -220 };
const AIM = { x: 24, z: -220 };
const PIN = { x: 0, z: -360 };
const zone = (id: string, kind: string, club: string, extra = {}) => ({
  id,
  kind,
  label: id,
  sublabel: id,
  club_id: club,
  club_name: club,
  origin_xz: LANDING,
  center_xz: { x: 3, z: -358 },
  distance_from_origin_yd: 150,
  distance_to_pin_yd: 4,
  polygons: [],
  ...extra,
});
const tee = zone("club_plan_a", "club_plan", "driver", {
  origin_xz: TEE,
  center_xz: LANDING,
  aim_point_xz: AIM,
  aim_offset_deg: 6.2,
  target_surface: "fairway",
});
const reply = (teeZone: object = tee) =>
  ({
    hole: 6,
    par: 4,
    mapped: true,
    distance_yd: 394,
    zones: [teeZone, zone("approach_pin", "approach", "iron8"), zone("approach_pin_10ft", "pin_inner", "iron8")],
    routes: [{ id: "aim_plan_a", label: "Plan A aim", color: "#fff", dashed: true, points_xz: [TEE, AIM] }],
  }) as unknown as OptimalZonesResponse;

function overlay(saved: Partial<SavedHoleStrategy> | null, data = reply()) {
  const optimal = { status: "ready", data } as const;
  const plan = { status: "idle" } as const;
  const model = deriveBriefing({
    hole: 6,
    scorecard: null,
    teeSet: null,
    mapped: true,
    online: true,
    clubs: [],
    saved: saved && ({ hole: 6, label: "Saved", shot_clubs: ["driver", "iron8"], ...saved } as SavedHoleStrategy),
    pin: PIN,
    optimal,
    zones: { status: "idle" },
    plan,
  });
  return { model, shown: briefingOverlay(model, optimal, plan)! };
}

function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  return [node, ...elements((node.props as { children?: ReactNode }).children)];
}
/** What the live map layer is asked to draw. */
function drawn(data: OptimalZonesResponse) {
  const all = elements(OptimalZonesLayer({ data, grid: {} as Grid }));
  return {
    zones: all.flatMap((item) => (item.props.zone ? [item.props.zone as OptimalTargetZone] : [])),
    routes: all.filter((item) => item.type === Line).map((item) => item.props.points as number[][]),
  };
}

describe("briefing map overlay", () => {
  it("draws no marker or route for a target that a pin-aim strategy rejects", () => {
    const { model, shown } = overlay({ aim_mode: "pin" });
    expect(model.steps.map((step) => step.line)).toEqual([null, { from: LANDING, to: PIN }]);
    const map = drawn(shown);
    expect(map.zones.map((item) => item.id)).toEqual(["approach_pin", "approach_pin_10ft"]);
    expect(map.zones.some((item) => item.aim_point_xz)).toBe(false);
    expect(map.routes).toEqual([]);
  });

  it("keeps the marker and route for a target the steps use", () => {
    const { model, shown } = overlay({ aim_mode: "fairway" });
    expect(model.steps[0].line).toEqual({ from: TEE, to: AIM });
    const map = drawn(shown);
    expect(map.zones).toHaveLength(3);
    expect(map.zones[0].aim_point_xz).toEqual(AIM);
    expect(map.routes).toHaveLength(1);
  });

  it("ends the marker and route at the pin when a pin-aim tee shot targets the green", () => {
    const green = { ...tee, aim_offset_deg: 0.1, target_surface: "green" };
    const { model, shown } = overlay({ aim_mode: "pin", shot_clubs: ["driver"] }, reply(green));
    expect(model.steps[0].line).toEqual({ from: TEE, to: PIN });
    expect(shown.zones.map((item) => item.aim_point_xz)).toEqual([PIN]);
    expect(shown.routes[0].points_xz).toEqual([TEE, PIN]);
  });

  it("draws the whole model when nothing is saved", () => {
    const data = reply();
    expect(overlay(null, data).shown).toBe(data);
  });

  it("is what the briefing sends to the map", () => {
    expect(hookSource).toContain("briefingOverlay(model, optimal, plan)");
    expect(hookSource).not.toContain("briefingOptimalZones");
  });
});
