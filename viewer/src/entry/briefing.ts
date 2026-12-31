import { openingFor, type Opening } from "../caddieMap";
import { percent, yard, type XY } from "../outcomes";
import type {
  OptimalTargetZone,
  OptimalZonesResponse,
  PlanHoleResponse,
  PlannedOption,
  SavedHoleStrategy,
  SavedStrategiesResponse,
} from "../plannerApi";
import type { Club } from "../round";
import {
  pinDistanceText,
  strokesText,
  ZONE_STAGES,
  type StrategyZone,
  type ZoneMap,
  type ZoneStageId,
} from "../strategyZones";
import { positive, type EntryHole, type EntryTeeSet } from "./landing";

/**
 * Turns existing API replies into a short briefing. Geometry stays in local meters
 * (x east, z south). Yards appear only in text and in the scorecard's own numbers.
 */

export type SourceState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "offline" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

export type BriefingSource = "saved" | "optimal" | "zones" | "plan";
export const SOURCE_LABELS: Record<BriefingSource, string> = {
  saved: "Saved strategy · model estimate",
  optimal: "Target zones · model estimate",
  zones: "Strategy zones · model estimate",
  plan: "Simulated plan · model estimate",
};
export const MODEL_ESTIMATE_NOTE =
  "Model estimates on unverified mapping. Check wind, lie and hazards yourself before you swing.";

export interface BriefingLine {
  from: XY;
  to: XY;
}
export interface BriefingStep {
  id: string;
  title: string;
  optional: boolean;
  stage: ZoneStageId;
  club: string | null;
  target: string | null;
  distanceM: number | null;
  remainingM: number | null;
  line: BriefingLine | null;
  /** What the camera should frame. Empty when the inputs give no position. */
  points: XY[];
  detail: string | null;
  source: BriefingSource;
  /** The target zone this step plays to, when it uses one. */
  zoneId?: string;
}
export interface BriefingZone {
  stage: ZoneStageId;
  zone: StrategyZone;
  source: BriefingSource;
}
export interface BriefingHazard {
  id: string;
  text: string;
  lowConfidence: boolean;
  source: BriefingSource;
}
export interface CaddieCard {
  id: "strategy" | "favor" | "avoid";
  title: string;
  body: string;
  source: BriefingSource;
}
export interface HoleBriefingModel {
  opening?: Opening | null;
  hole: number;
  name: string | null;
  par: number | null;
  yards: number | null;
  teeName: string | null;
  mappedLengthM: number | null;
  status: "loading" | "ready" | "partial" | "offline" | "error" | "unmapped";
  problems: string[];
  /** "unknown" means the saved list has not loaded, which is not the same as none saved. */
  strategy: "plan" | "saved" | "none" | "unknown";
  steps: BriefingStep[];
  best: BriefingZone[];
  avoid: BriefingZone[];
  hazards: BriefingHazard[];
  hazardNote: string | null;
  cards: CaddieCard[];
  planStatus: SourceState<unknown>["status"];
  planProblem: string | null;
  canRunPlan: boolean;
}
export interface BriefingInput {
  weather?: { speed: number; from: number; guide: boolean };
  hole: number;
  scorecard: EntryHole | null;
  teeSet: EntryTeeSet | null;
  mapped: boolean | null;
  online: boolean | null;
  clubs: Club[];
  /** Null means none saved. Undefined means the saved list is not available. */
  saved: SavedHoleStrategy | null | undefined;
  /** The pin itself in local meters. Zone centers can sit away from it. */
  pin?: XY | null;
  optimal: SourceState<OptimalZonesResponse>;
  zones: SourceState<ZoneMap>;
  plan: SourceState<PlanHoleResponse>;
}

const YARD_M = 0.9144;
const finite = (p: XY) => Number.isFinite(p.x) && Number.isFinite(p.z);
const apart = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.z - b.z);
const spaced = (text: string) => text.replaceAll("_", " ");
const dataFor = <T extends { hole: number }>(state: SourceState<T>, hole: number): T | null =>
  state.status === "ready" && state.data.hole === hole ? state.data : null;

function lineBetween(from: XY, to: XY): BriefingLine | null {
  return finite(from) && finite(to) ? { from, to } : null;
}

export const stageName = (id: ZoneStageId) => ZONE_STAGES.find(([stage]) => stage === id)?.[1] ?? id;

export function savedForHole(
  saved: SavedStrategiesResponse | null,
  playerId: string,
  hole: number,
): SavedHoleStrategy | null | undefined {
  // The list belongs to one golfer and can lag behind a profile switch.
  if (!saved || saved.player_id !== playerId) return undefined;
  return saved.holes[String(hole)] ?? null;
}

export interface PickerItem {
  hole: number;
  name: string | null;
  par: number | null;
  yards: number | null;
  /** Null until the course map has loaded. */
  mapped: boolean | null;
  saved: boolean;
}

export function pickerItems(
  holes: EntryHole[],
  teeSetId: string,
  mapped: ReadonlySet<number> | null,
  saved: SavedStrategiesResponse | null,
  playerId: string,
): PickerItem[] {
  return Array.from({ length: 18 }, (_, i) => {
    const hole = i + 1;
    const card = holes.find((item) => item.hole === hole);
    return {
      hole,
      name: card?.name || null,
      par: positive(card?.par),
      yards: positive(card?.yards?.[teeSetId]),
      mapped: mapped ? mapped.has(hole) : null,
      saved: !!savedForHole(saved, playerId, hole),
    };
  });
}

/** A finished plan carries zones for its own clubs, so prefer those on the map. */
export function briefingOptimalZones(
  hole: number,
  optimal: SourceState<OptimalZonesResponse>,
  plan: SourceState<PlanHoleResponse>,
): OptimalZonesResponse | null {
  const planned = dataFor(plan, hole)?.target_zones;
  if (planned?.hole === hole) return planned;
  return dataFor(optimal, hole);
}

/**
 * Target zones to draw. With a saved strategy the map shows only the targets its steps use,
 * so it never draws an aim that the briefing reports as unavailable.
 */
export function briefingOverlay(
  model: HoleBriefingModel,
  optimal: SourceState<OptimalZonesResponse>,
  plan: SourceState<PlanHoleResponse>,
): OptimalZonesResponse | null {
  const targets = briefingOptimalZones(model.hole, optimal, plan);
  if (!targets || model.strategy !== "saved") return targets;
  const used = targets.zones.flatMap(({ caddie: _card, finish_probability: _share, ...zone }) => {
    const line = model.steps.find((step) => step.zoneId === zone.id)?.line;
    return line ? [{ zone, line }] : [];
  });
  const approach = used.some(({ zone }) => zone.kind === "approach");
  return {
    ...targets,
    zones: [
      ...used.map(({ zone, line }) => (zone.aim_point_xz ? { ...zone, aim_point_xz: line.to } : zone)),
      ...targets.zones.filter((zone) => zone.kind === "pin_inner" && approach),
    ],
    routes: targets.routes.flatMap((route) => {
      const [from, to] = route.points_xz.slice(-2);
      if (!from || !to) return [];
      const match = used.find(
        ({ zone }) => apart(from, zone.origin_xz) < 0.1 && apart(to, zone.aim_point_xz ?? zone.center_xz) < 0.1,
      );
      return match ? [{ ...route, points_xz: [...route.points_xz.slice(0, -1), match.line.to] }] : [];
    }),
  };
}

function recommendedOption(plan: PlanHoleResponse): PlannedOption | null {
  return plan.plans[plan.recommended.key === "plan_a" ? 0 : 1] ?? null;
}

function planSteps(option: PlannedOption): BriefingStep[] {
  // The server picks this trial as the one closest to the plan's average score.
  return (option.trials[option.selected]?.shots ?? []).map((item, i): BriefingStep => {
    const { shot } = item;
    const from = { x: shot.start.local_x_m, z: shot.start.local_z_m };
    const rest = { x: shot.rest.local_x_m, z: shot.rest.local_z_m };
    // Server azimuth runs from east toward south, which matches local x and z.
    const aim = item.request.aim_azimuth_deg;
    const rad = typeof aim === "number" ? (aim * Math.PI) / 180 : Number.NaN;
    const line = lineBetween(from, {
      x: from.x + shot.carry_m * Math.cos(rad),
      z: from.z + shot.carry_m * Math.sin(rad),
    });
    const left = shot.distance_remaining_m;
    return {
      id: `plan-${i + 1}`,
      title: item.phase === "Tee" ? "Tee shot" : item.phase,
      optional: false,
      stage: i === 0 ? "tee" : item.phase === "Chip" ? "greenside" : "approach",
      club: item.club || null,
      target: line ? "Modeled aim line, drawn to the carry distance" : null,
      distanceM: Number.isFinite(shot.carry_m) ? shot.carry_m : null,
      remainingM: null,
      line,
      points: [from, ...(line ? [line.to] : []), rest].filter(finite),
      detail: `In one typical simulated hole this finished on ${spaced(shot.rest.surface_class)}${
        left == null ? "" : `, ${yard(left)} yd from the pin`
      }.`,
      source: "plan",
    };
  });
}

function isTeeShot(zone: OptimalTargetZone, zones: OptimalZonesResponse): boolean {
  if (zone.kind === "tee" || zone.kind === "club_plan" || zones.par === 3) return true;
  // With no fairway landing zone the server measures the approach from the tee.
  return zones.distance_yd != null && zone.distance_from_origin_yd > zones.distance_yd - 5;
}

const ZONE_TITLES: Partial<Record<OptimalTargetZone["kind"], string>> = {
  layup: "Layup",
  go_for_it: "Go for the green",
  approach: "Approach",
};

function zoneStep(
  zone: OptimalTargetZone,
  zones: OptimalZonesResponse,
  previous: OptimalTargetZone | null,
  aimAt: XY = zone.aim_point_xz ?? zone.center_xz,
): BriefingStep {
  const tee = isTeeShot(zone, zones);
  const line = lineBetween(zone.origin_xz, aimAt);
  const toGreen = zone.kind === "approach" || zone.kind === "go_for_it" || zone.target_surface === "green";
  return {
    id: `zone-${zone.id}`,
    title: tee ? "Tee shot" : (ZONE_TITLES[zone.kind] ?? "Shot"),
    optional: zone.kind === "go_for_it",
    stage: tee ? "tee" : zone.kind === "approach" ? "approach" : "layup",
    club: zone.club_name,
    target: zone.sublabel || zone.label || null,
    distanceM: line ? apart(line.from, line.to) : null,
    remainingM: toGreen || !Number.isFinite(zone.distance_to_pin_yd) ? null : zone.distance_to_pin_yd * YARD_M,
    line,
    points: [zone.origin_xz, line?.to ?? zone.center_xz, ...zone.polygons.flatMap((part) => part.outer)].filter(finite),
    detail:
      previous && apart(previous.center_xz, zone.origin_xz) > 5
        ? "Measured from the model's default landing spot, not from the previous target."
        : null,
    source: "optimal",
    zoneId: zone.id,
  };
}

const PLAY_ORDER: OptimalTargetZone["kind"][] = ["club_plan", "tee", "go_for_it", "layup", "approach"];

function zoneSteps(zones: OptimalZonesResponse | null): BriefingStep[] {
  if (!zones) return [];
  const steps: BriefingStep[] = [];
  let previous: OptimalTargetZone | null = null;
  for (const kind of PLAY_ORDER)
    for (const zone of zones.zones.filter((item) => item.kind === kind)) {
      // A tee shot that already targets the green has no second full shot to show.
      if (previous && (previous.target_surface === "green" || isTeeShot(zone, zones))) continue;
      steps.push(zoneStep(zone, zones, previous));
      if (kind !== "go_for_it") previous = zone;
    }
  return steps;
}

/** Zones share a landing spot when one starts within this distance of where the other ends. */
const SAME_SPOT_M = 5;

/** Which shot the approach zone is for, counting the tee shot as 0. Null when the reply does not settle it. */
function approachShot(later: OptimalTargetZone[], tee: OptimalTargetZone | undefined, par: number | null): number | null {
  if (later.some((zone) => zone.kind === "layup")) return 2;
  if (par !== 5) return 1;
  // The server can measure a par 5 approach from a layup that it left out of the reply.
  const approach = later.find((zone) => zone.kind === "approach");
  const go = later.find((zone) => zone.kind === "go_for_it");
  const landing = go?.origin_xz ?? tee?.center_xz;
  if (approach && landing && apart(landing, approach.origin_xz) <= SAME_SPOT_M) return 1;
  return go ? 2 : null;
}

/** Zones that can be the target of one numbered shot. Later shots never reuse an earlier shot's zone. */
function zonesForShot(shot: number, zones: OptimalZonesResponse): OptimalTargetZone[] {
  const full = zones.zones.filter((zone) => zone.kind !== "pin_inner");
  const tee = PLAY_ORDER.flatMap((kind) => full.filter((zone) => zone.kind === kind && isTeeShot(zone, zones)));
  if (shot === 0) return tee;
  const later = full.filter((zone) => !isTeeShot(zone, zones));
  const approachAt = approachShot(later, tee[0], zones.par ?? null);
  return later.filter((zone) => shot === (zone.kind === "approach" ? approachAt : 1));
}

/**
 * Where a saved shot aims within a zone, or null when the zone does not fit the saved aim.
 * The planner's pin aim is a straight line at the pin, so offset and landing-area targets do not fit it.
 */
function aimIn(zone: OptimalTargetZone, aim: SavedHoleStrategy["aim_mode"], pin: XY | null): XY | null {
  const modeled = zone.aim_point_xz ?? zone.center_xz;
  if (aim !== "pin") return modeled;
  // An approach zone is clipped to the green, so its center can sit away from the pin.
  if (zone.kind === "approach") return pin;
  // The server labels anything under 0.2° as "aim at pin".
  if (zone.aim_offset_deg == null || Math.abs(zone.aim_offset_deg) >= 0.2) return null;
  return zone.target_surface === "green" ? pin : modeled;
}

function savedSteps(
  saved: SavedHoleStrategy,
  clubs: Club[],
  zones: OptimalZonesResponse | null,
  pin: XY | null,
): BriefingStep[] {
  let previous: OptimalTargetZone | null = null;
  let atGreen = false;
  const steps = saved.shot_clubs.map((clubId, i): BriefingStep => {
    // Borrow a target only when the zone model used the same club and aim for this shot in the order.
    const found =
      clubId && zones && !atGreen
        ? zonesForShot(i, zones).filter((zone) => zone.club_id === clubId && aimIn(zone, saved.aim_mode, pin))
        : [];
    // Tee zones are listed best first. For a later shot, two matches mean the choice is unknown.
    const zone = i === 0 || found.length === 1 ? found[0] : undefined;
    const match = zone && zones ? zoneStep(zone, zones, null, aimIn(zone, saved.aim_mode, pin) ?? undefined) : null;
    const follows = i === 0 || (!!zone && !!previous && apart(previous.center_xz, zone.origin_xz) <= SAME_SPOT_M);
    // No full shot follows one that already targets the green.
    if (zone && (zone.target_surface === "green" || zone.kind === "approach" || zone.kind === "go_for_it")) atGreen = true;
    previous = zone ?? null;
    return {
      id: `saved-${i + 1}`,
      title: match?.title ?? (i === 0 ? "Tee shot" : `Shot ${i + 1}`),
      optional: false,
      stage: match?.stage ?? (i === 0 ? "tee" : "approach"),
      club: clubId ? (clubs.find((club) => club.id === clubId)?.name ?? clubId) : "Automatic club",
      target: match?.target ?? null,
      distanceM: match?.distanceM ?? null,
      remainingM: match?.remainingM ?? null,
      line: match?.line ?? null,
      points: match?.points ?? [],
      detail: match
        ? `Club from your saved strategy. Target from the zone model for that club.${
            follows ? "" : " Measured from the model's default landing spot, not from your previous shot."
          }`
        : saved.aim_mode === "pin"
          ? "Your saved strategy aims at the pin. The zone model has no matching target for this shot."
          : "Your saved strategy lists this club without a position.",
      source: "saved",
      zoneId: match?.zoneId,
    };
  });
  // The model's route plays to landing areas, so it never fills in for a pin-aim plan.
  if (saved.aim_mode === "pin") return steps;
  if (!steps.length) return zoneSteps(zones);
  // A saved tee club says nothing about later shots. Fill those in from the zone model.
  return steps.length === 1 ? [...steps, ...zoneSteps(zones).filter((step) => step.stage !== "tee")] : steps;
}

const penaltyText = (rate: number) => `${percent(rate)} of simulated holes had a penalty.`;

function strategyCard(
  saved: SavedHoleStrategy | null | undefined,
  plan: PlanHoleResponse | null,
): CaddieCard | null {
  const option = plan && recommendedOption(plan);
  if (plan && option) {
    const { mean, penalty_holes } = option.stats;
    return {
      id: "strategy",
      title: `${option.label}: ${option.name}`,
      body: [
        mean == null
          ? `No average. The ${plan.count} simulated holes did not finish.`
          : `Averaged ${mean.toFixed(2)} strokes over ${plan.count} simulated holes.`,
        ...(plan.count > 0 ? [penaltyText(penalty_holes / plan.count)] : []),
      ].join(" "),
      source: "plan",
    };
  }
  if (!saved) return null;
  return {
    id: "strategy",
    title: saved.label,
    body: [
      saved.expected_strokes == null
        ? "No average was saved."
        : `Averaged ${saved.expected_strokes.toFixed(2)} strokes when simulated.`,
      saved.aim_mode === "pin" ? "Aim at the pin." : "Aim for the safe side.",
      ...(saved.penalty_rate == null ? [] : [penaltyText(saved.penalty_rate)]),
      `Saved for wind ${saved.wind_speed_m_s} m/s from ${saved.wind_from_deg}°.`,
    ].join(" "),
    source: "saved",
  };
}

function zoneCard(id: "favor" | "avoid", item: BriefingZone | undefined): CaddieCard | null {
  if (!item) return null;
  const { zone, stage } = item;
  const next = zone.reasons.find((reason) => reason.startsWith("Next shot:"));
  return {
    id,
    title: `${id === "favor" ? "Favor" : "Avoid"} · ${stageName(stage)}`,
    body: `${zone.title}. ${pinDistanceText(zone)}. ${strokesText(zone.deltaStrokes)}.${
      zone.lowConfidence ? " Low confidence." : ""
    }${next ? ` ${next}` : ""}`,
    source: "zones",
  };
}

function problemText(name: string, state: SourceState<unknown>): string[] {
  if (state.status === "offline") return [`${name} unavailable. Shot simulation is offline.`];
  if (state.status === "error") return [`${name} unavailable. ${state.message}`];
  return [];
}

function briefingStatus(input: BriefingInput): HoleBriefingModel["status"] {
  const { mapped, online, optimal, zones } = input;
  if (mapped === false || dataFor(optimal, input.hole)?.mapped === false) return "unmapped";
  if (online === false) return "offline";
  const states = [optimal.status, zones.status];
  if (online == null || states.includes("loading")) return "loading";
  const ready = states.filter((status) => status === "ready").length;
  if (ready) return ready === states.length ? "ready" : "partial";
  return states.every((status) => status === "offline") ? "offline" : "error";
}

export function deriveBriefing(input: BriefingInput): HoleBriefingModel {
  const { hole, scorecard, teeSet, clubs, online } = input;
  const card = scorecard?.hole === hole ? scorecard : null;
  const saved = input.saved && input.saved.hole !== hole ? undefined : input.saved;
  const plan = dataFor(input.plan, hole);
  const option = plan && recommendedOption(plan);
  const targets = briefingOptimalZones(hole, input.optimal, input.plan);
  const zoneMap = dataFor(input.zones, hole);
  const status = briefingStatus(input);

  const listed = (group: "best" | "avoid"): BriefingZone[] =>
    (zoneMap?.stages ?? []).flatMap((stage) =>
      stage.zones
        .filter((zone) => zone.group === group)
        .map((zone) => ({ stage: stage.id, zone, source: "zones" as const })),
    );
  const best = listed("best");
  const avoid = listed("avoid");
  const hazards = avoid
    .filter(({ zone }) => /^(Water|Bunker|Unmapped ground)/.test(zone.title))
    .map(({ stage, zone, source }) => ({
      id: zone.id,
      text: `${stageName(stage)}: ${zone.title}, ${pinDistanceText(zone)}`,
      lowConfidence: zone.lowConfidence,
      source,
    }));

  const weather = input.weather;
  const candidate = online && status !== "unmapped" && saved === null && input.plan.status !== "loading"
    ? openingFor(hole, plan, !weather || (weather.guide && weather.speed === 0) ? targets : null)
    : null;
  const matches = (c: Opening["card"]) =>
    (!input.pin || Math.hypot(c.pin_xz[0]-input.pin.x, c.pin_xz[1]-input.pin.z) < 0.1) &&
    (!weather || (c.assumptions.wind_speed_m_s === weather.speed &&
      (!weather.speed || (c.assumptions.wind_from_deg-weather.from) % 360 === 0)));
  const opening = candidate && matches(candidate.card)
    ? { ...candidate, alternatives: candidate.alternatives.filter(matches) } : null;
  const steps = option
    ? planSteps(option)
    : saved
      ? savedSteps(saved, clubs, targets, input.pin && finite(input.pin) ? input.pin : null)
      : zoneSteps(targets);
  // The selected trial remains useful context, but its individual carry is
  // not the median aim displayed on the opening card or in Spot View.
  if (opening && steps[0]?.stage === "tee") {
    const { card } = opening;
    const from = { x: card.origin_xz[0], z: card.origin_xz[1] };
    const to = { x: card.aim_xz[0], z: card.aim_xz[1] };
    steps[0] = {
      ...steps[0], distanceM: card.carry_m, line: { from, to },
      club: clubs.find(c => c.id === card.club_id)?.name ?? steps[0].club ?? card.club_id,
      points: [from, to, ...card.landing_window_xz.map(([x,z]) => ({x,z}))],
      target: "Modeled aim at median carry",
    };
  }
  const strategy = option ? "plan" : saved ? "saved" : saved === null ? "none" : "unknown";
  return {
    hole,
    opening,
    name: card?.name || null,
    par: positive(card?.par),
    yards: teeSet ? positive(card?.yards?.[teeSet.id]) : null,
    teeName: teeSet?.name ?? null,
    mappedLengthM: targets?.distance_yd == null ? null : targets.distance_yd * YARD_M,
    status,
    problems:
      status === "unmapped" || online === false
        ? []
        : [
            ...problemText("Target zones", input.optimal),
            ...problemText("Best and avoid zones", input.zones),
            ...(zoneMap?.reason ? [`${zoneMap.reason}.`] : []),
          ],
    strategy,
    steps,
    best,
    avoid,
    hazards,
    hazardNote: hazards.length
      ? null
      : zoneMap?.stages.length
        ? "The model listed no water, sand or unmapped ground here. That does not mean the hole is clear."
        : "Hazard warnings are unavailable for this hole.",
    cards: [strategyCard(saved, plan), zoneCard("favor", best[0]), zoneCard("avoid", avoid[0])].filter(
      (item): item is CaddieCard => item != null,
    ),
    planStatus: input.plan.status,
    planProblem: problemText("Plan", input.plan)[0] ?? null,
    canRunPlan: strategy === "none" && online === true && status !== "unmapped" && input.plan.status !== "loading",
  };
}
