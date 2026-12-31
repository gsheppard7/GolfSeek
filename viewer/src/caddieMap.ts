import type { OptimalZonesResponse, PlanHoleResponse, RoundProjectionHole } from "./plannerApi";

export type Point = [number, number];
type WindowXZ = [Point, Point];
export type Risk = "balanced" | "conservative" | "aggressive";
const events = ["penalty", "water", "bunker", "fairway_or_green", "unfinished"] as const;
type EventName = typeof events[number];

export interface SimulationCard {
  version: "caddie.v1";
  units: "m";
  input_id: string;
  hole: number;
  club_id: string;
  draws: number;
  origin_xz: Point;
  aim_xz: Point;
  pin_xz: Point;
  rest_xz: Point;
  landing_window_xz: WindowXZ;
  fairway_green_window_xz: WindowXZ | null;
  carry_m: number;
  water_on_line: boolean;
  water_carry_m: number | null;
  danger_side: "left" | "right" | null;
  counts: Record<EventName, number>;
  probabilities: Record<EventName, number>;
  max_probability_se: number;
  expected_strokes: number;
  downside_strokes: number;
  assumptions: { wind_speed_m_s: number; wind_from_deg: number; gust_fraction_sd: number };
}

export interface Opening {
  card: SimulationCard;
  alternatives: SimulationCard[];
  source: "Plan" | "Calm guide" | "Round" | "Recommendation";
}

const point = (p: Point) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const box = (w: WindowXZ) => Array.isArray(w) && w.length === 2 && w.every(point)
  && w[0].every((v, i) => v <= w[1][i]);

export function validCard(c: SimulationCard | null | undefined, hole: number, club?: string | null): c is SimulationCard {
  return c?.version === "caddie.v1" && c.units === "m" && c.hole === hole &&
    typeof c.input_id === "string" && !!c.input_id && typeof c.club_id === "string" && !!c.club_id &&
    (!club || c.club_id === club) && Number.isInteger(c.draws) && c.draws > 0 && c.draws <= 64 &&
    [c.origin_xz, c.aim_xz, c.pin_xz, c.rest_xz].every(point) && box(c.landing_window_xz) &&
    (c.fairway_green_window_xz === null || box(c.fairway_green_window_xz)) &&
    [c.expected_strokes, c.downside_strokes, c.carry_m, c.assumptions?.wind_speed_m_s,
      c.assumptions?.wind_from_deg, c.assumptions?.gust_fraction_sd].every(Number.isFinite) &&
    c.carry_m >= 0 && typeof c.water_on_line === "boolean" &&
    (c.water_carry_m === null || (Number.isFinite(c.water_carry_m) && c.water_carry_m >= 0)) &&
    (c.danger_side === null || c.danger_side === "left" || c.danger_side === "right") &&
    Number.isFinite(c.max_probability_se) && Math.abs(c.max_probability_se - 0.5 / Math.sqrt(c.draws)) < 1e-6 &&
    events.every(k => Number.isInteger(c.counts?.[k]) && c.counts[k] >= 0 && c.counts[k] <= c.draws &&
      Number.isFinite(c.probabilities?.[k]) && Math.abs(c.probabilities[k] - c.counts[k] / c.draws) < 1e-6);
}

export function openingFor(hole: number, plan?: PlanHoleResponse | null, zones?: OptimalZonesResponse | null): Opening | null {
  if (plan) {
    if (plan.recommended?.key !== "plan_a" && plan.recommended?.key !== "plan_b") return null;
    const index = plan.recommended.key === "plan_a" ? 0 : 1;
    const option = plan.plans?.[index];
    const card = option?.caddie ?? plan.recommended.caddie;
    if (plan.hole !== hole || !option || !validCard(card, hole, option.shot_clubs?.[0])) return null;
    const alternatives = plan.plans.flatMap((p, i) =>
      i !== index && validCard(p.caddie, hole, p.shot_clubs?.[0]) ? [p.caddie] : []);
    return { card, alternatives, source: "Plan" };
  }
  const zone = zones?.zones.find(z => z.kind === "tee" || (zones.par === 3 && z.kind === "approach"));
  const card = zone?.caddie;
  return zones?.hole === hole && validCard(card, hole, zone?.club_id) && card.assumptions.wind_speed_m_s === 0
    ? { card, alternatives: [], source: "Calm guide" } : null;
}

export function roundOpening(row: RoundProjectionHole): Opening | null {
  if (row.using_saved || row.saved_strategy || !validCard(row.caddie, row.hole, row.best_club_id)) return null;
  return { source: "Round", card: row.caddie, alternatives: row.alternatives.flatMap(a =>
    validCard(a.caddie, row.hole, a.club_id) ? [a.caddie] : []) };
}

export const yards = (m: number) => Math.round(m / 0.9144);
export const share = (c: SimulationCard, k: EventName) =>
  `${Math.round(100 * c.probabilities[k])}% (${c.counts[k]}/${c.draws})`;
export const precision = (c: SimulationCard) =>
  `Max sampling SE ${(100 * c.max_probability_se).toFixed(1)} pp`;
export const warning = (c: SimulationCard) => [
  c.water_on_line && (c.water_carry_m == null ? "Far bank unknown" : `Water carry ≈${yards(c.water_carry_m)} yd`),
  c.danger_side && `More danger ${c.danger_side}`,
].filter(Boolean).join(" · ");

// North up. Reserve space for the aim label above the entire extent.
// Other labels live in normal document flow so coincident points cannot collide.
export function frame(c: SimulationCard, extra: Point[] = []) {
  const points = [c.origin_xz, c.aim_xz, c.rest_xz, c.pin_xz, ...c.landing_window_xz,
    ...(c.fairway_green_window_xz ?? []), ...extra];
  const bounds = (i: number) => {
    const values = points.map(p => p[i]);
    const min = Math.min(...values), max = Math.max(...values);
    return { mid: (min + max) / 2, span: Math.max(1, max - min) };
  };
  const x = bounds(0), z = bounds(1);
  const scale = Math.min(268 / x.span, 130 / z.span);
  const project = ([a,b]: Point): Point => [160 + (a - x.mid)*scale, 103 + (b - z.mid)*scale];
  return { project, labelX: Math.max(54, Math.min(266, project(c.aim_xz)[0])) };
}

/** Includes context that the server resolves implicitly, including pin overrides. */
export function briefingKey(input: {
  courseId?: string; hole: number | null; teeId?: string; playerId: string;
  pin?: { easting: number; northing: number } | null;
  pinLocal?: { x: number; z: number } | null;
  clubs: import("./round").Club[]; miss: import("./round").GolferMiss;
  wind: string; windFrom: string; dispersion: number; risk: Risk;
  saved?: import("./plannerApi").SavedHoleStrategy | null;
  active: boolean; attempt: number;
}) {
  return JSON.stringify(input);
}

/** A live strategy is for the selected lie, which may be beyond the tee. */
export function strategyOpening(hole: number, result?: {
  recommendation?: { club_id?: string; caddie?: SimulationCard } | null;
  alternatives?: { club_id?: string; caddie?: SimulationCard }[];
} | null): Opening | null {
  const pick = result?.recommendation;
  if (!pick?.club_id || !validCard(pick.caddie, hole, pick.club_id)) return null;
  const card = pick.caddie;
  const alternatives = (result?.alternatives ?? []).flatMap(a =>
    validCard(a.caddie, hole, a.club_id) && a.caddie.input_id !== card.input_id &&
    a.caddie.origin_xz.every((v,i) => v === card.origin_xz[i]) &&
    a.caddie.pin_xz.every((v,i) => v === card.pin_xz[i]) ? [a.caddie] : []);
  return { card, alternatives, source: "Recommendation" };
}
