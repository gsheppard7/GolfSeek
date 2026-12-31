import * as THREE from "three";
import { fetchJson } from "./api";
import { percent, yard, type XY } from "./outcomes";
import type { Club, GolferMiss } from "./round";

/** Everything here stays in analysis meters. Yards appear only in display text. */

export const ZONE_STAGES = [
  ["tee", "Tee"],
  ["layup", "Layup"],
  ["approach", "Approach"],
  ["greenside", "Greenside"],
] as const;
export type ZoneStageId = (typeof ZONE_STAGES)[number][0];

export const ZONE_GOLFERS = [
  ["own", "My bag"],
  ["250", "250 yd"],
  ["275", "275 yd"],
  ["300", "300 yd"],
] as const;
export type ZoneGolfer = (typeof ZONE_GOLFERS)[number][0];

export interface ZonePolygon {
  outer: XY[];
  holes: XY[][];
}
export interface StrategyZone {
  id: string;
  group: "best" | "avoid";
  /** Position in the server's order, starting at 1 within its group. */
  rank: number;
  title: string;
  point: XY;
  polygons: ZonePolygon[];
  distanceToPinM: number;
  deltaStrokes: number | null;
  finishProbability: number | null;
  clubId: string | null;
  lowConfidence: boolean;
  reasons: string[];
}
export interface ZoneStage {
  id: ZoneStageId;
  startToPinM: number | null;
  typicalStrokes: number | null;
  reason: string | null;
  zones: StrategyZone[];
}
export interface ZoneMap {
  courseId?: string;
  hole: number;
  par: number | null;
  reason: string | null;
  assumptions: string[];
  stages: ZoneStage[];
}
export interface ZoneScene {
  hole: number;
  zones: StrategyZone[];
  selected: string | null;
  choose: (id: string) => void;
}

const STAGE_IDS: Record<string, ZoneStageId> = {
  tee: "tee",
  par3_tee: "tee",
  second_or_layup: "layup",
  approach: "approach",
  greenside: "greenside",
};
const KIND_TITLES: Record<string, string> = {
  best: "Favored position",
  water: "Water",
  bunker: "Bunker",
  unmapped: "Unmapped ground",
  miss: "Miss",
  costly: "Costly position",
};

function unreadable(): never {
  throw new Error("The strategy zones reply could not be read.");
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : unreadable();
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : unreadable();
}
function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : unreadable();
}
const optional = (value: unknown) => (value == null ? null : finite(value));
const text = (value: unknown) => (typeof value === "string" && value ? value : null);

function parsePoint(value: unknown): XY {
  const pair = list(value);
  return { x: finite(pair[0]), z: finite(pair[1]) };
}

function parseRing(value: unknown): XY[] {
  const points = list(value).map(parsePoint);
  const last = points[points.length - 1];
  if (points.length > 1 && points[0].x === last.x && points[0].z === last.z) points.pop();
  return points.length >= 3 ? points : unreadable();
}

/** Accept Polygon rings or a MultiPolygon list of them. */
export function parsePolygons(value: unknown): ZonePolygon[] {
  const top = list(value);
  if (!top.length) return unreadable();
  const firstPoint = list(list(top[0])[0]);
  const parts = Array.isArray(firstPoint[0]) ? top : [top];
  return parts.map((part) => {
    const [outer, ...holes] = list(part).map(parseRing);
    return outer ? { outer, holes } : unreadable();
  });
}

/** Room is measured at the pin along the next shot's direction. */
export function roomReasons(room: unknown, limit: unknown): string[] {
  if (room == null) return [];
  const values = record(room);
  const cap = finite(limit);
  const tight: string[] = [];
  for (const side of ["left", "right", "short", "long"]) {
    const meters = finite(values[side]);
    if (meters < 10)
      tight.push(
        `Next shot: little room ${side} of the pin, ${yard(meters)} yd before sand, water or unmapped ground.`,
      );
  }
  const left = finite(values.left);
  const right = finite(values.right);
  if (left >= 15 && right >= 15) {
    const label = (m: number) => yard(m) + (m >= cap ? "+" : "") + " yd";
    tight.push(`Next shot: room left (${label(left)}) and right (${label(right)}) of the pin.`);
  }
  return tight;
}

function parseZone(value: unknown, group: "best" | "avoid", rank: number, stage: ZoneStageId): StrategyZone {
  const zone = record(value);
  const factors = zone.factors == null ? {} : record(zone.factors);
  const title = KIND_TITLES[String(zone.kind)] ?? "Zone";
  const side = text(zone.side);
  return {
    id: `${stage}-${group}-${rank}`,
    group,
    rank,
    title: side ? `${title} ${side} of the pin` : title,
    point: parsePoint(zone.point_xz),
    polygons: parsePolygons(zone.polygon_xz),
    distanceToPinM: finite(zone.distance_to_pin_m),
    deltaStrokes: optional(zone.delta_strokes),
    finishProbability: optional(zone.finish_probability),
    clubId: text(zone.club_id),
    // Anything other than the server's explicit "estimated" is treated as weak.
    lowConfidence: zone.confidence !== "estimated",
    reasons: [
      // The stroke difference has its own line in the panel.
      ...list(zone.reasons ?? []).filter((r): r is string => typeof r === "string" && !r.includes("stage median")),
      ...roomReasons(factors.room_m, factors.room_limit_m),
    ],
  };
}

/** Keep the server's order. It ranks best zones by strokes and avoid zones by severity. */
export function parseZoneMap(raw: unknown, hole: number): ZoneMap {
  const body = record(raw);
  if (body.hole !== hole) throw new Error("The strategy zones reply is for a different hole.");
  const pin = body.pin_xz == null ? null : parsePoint(body.pin_xz);
  const stages: ZoneStage[] = [];
  for (const item of list(body.stages)) {
    const stage = record(item);
    const id = STAGE_IDS[String(stage.stage)];
    // Distance profiles arrive as their own requests with a scaled bag.
    if (!id || stage.profile !== "own") continue;
    const start = stage.start_xz == null ? null : parsePoint(stage.start_xz);
    stages.push({
      id,
      startToPinM: start && pin ? Math.hypot(start.x - pin.x, start.z - pin.z) : null,
      typicalStrokes: optional(stage.typical_strokes),
      reason: text(stage.reason),
      zones: (["best", "avoid"] as const).flatMap((group) =>
        list(stage[group]).map((zone, i) => parseZone(zone, group, i + 1, id)),
      ),
    });
  }
  return {
    hole,
    courseId: text(body.course_id) ?? undefined,
    par: optional(body.par),
    reason: text(body.reason),
    assumptions: list(body.assumptions ?? []).filter((s): s is string => typeof s === "string"),
    stages,
  };
}

const SCALED_KEYS = [
  "typical_carry_yd",
  "typical_total_yd",
  "max_carry_yd",
  "max_total_yd",
  "carry_std_yd",
  "lateral_std_yd",
] as const;

/**
 * Scale the whole bag by driver total, matching the server's profile rule.
 * Sending it as the golfer's bag gives every stage, not just the tee, its own zones.
 */
export function profileRanges(clubs: Club[], golfer: ZoneGolfer): Record<string, Record<string, number>> | null {
  let ratio = 1;
  if (golfer !== "own") {
    const total = clubs.find((club) => club.id === "driver")?.typical_total_yd;
    if (!total || total <= 0) return null;
    ratio = Number(golfer) / total;
  }
  const ranges: Record<string, Record<string, number>> = {};
  for (const club of clubs) {
    const entry: Record<string, number> = {};
    for (const key of SCALED_KEYS) {
      const value = club[key];
      if (typeof value === "number") entry[key] = value * ratio;
    }
    if (typeof club.mishit_probability === "number") entry.mishit_probability = club.mishit_probability;
    ranges[club.id] = entry;
  }
  return ranges;
}

/** Build the request body, or explain which input blocks it. */
export function zoneRequest(input: {
  hole: number;
  clubs: Club[];
  miss: GolferMiss;
  wind: string;
  windFrom: string;
  golfer: ZoneGolfer;
  playerId?: string;
  teeId?: string;
}): { payload: string | null; problem: string } {
  const speed = Number(input.wind);
  const from = Number(input.windFrom);
  if (!input.wind.trim() || !(speed >= 0 && speed <= 40))
    return { payload: null, problem: "Enter a wind speed from 0 to 40 m/s." };
  if (!input.windFrom.trim() || !Number.isFinite(from))
    return { payload: null, problem: "Enter the wind direction in degrees." };
  const ranges = profileRanges(input.clubs, input.golfer);
  if (!ranges) return { payload: null, problem: "Add a driver total to your bag to compare distance profiles." };
  return {
    payload: JSON.stringify({
      hole: input.hole,
      player_id: input.playerId,
      tee_id: input.teeId,
      club_ranges: ranges,
      miss: input.miss,
      wind_speed_m_s: speed,
      wind_from_deg: from,
      driver_totals_m: [],
    }),
    problem: "",
  };
}

export interface ZoneReply {
  key: string;
  map?: ZoneMap;
  error?: string;
}

/** A reply counts only for the exact inputs that requested it. */
export function currentReply(key: string, reply: ZoneReply | null): ZoneReply | null {
  return reply?.key === key ? reply : null;
}

function postZones(payload: string, signal: AbortSignal): Promise<unknown> {
  return fetchJson("/api/strategy-zones", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: payload,
  });
}

/** Start one request. The returned function cancels it and silences a late reply. */
export function startZoneLoad(
  key: string,
  hole: number,
  payload: string,
  done: (reply: ZoneReply) => void,
  send = postZones,
): () => void {
  const ctl = new AbortController();
  send(payload, ctl.signal)
    .then((raw): ZoneReply => ({ key, map: parseZoneMap(raw, hole) }))
    .catch((err: unknown): ZoneReply => ({ key, error: err instanceof Error ? err.message : String(err) }))
    .then((reply) => {
      if (!ctl.signal.aborted) done(reply);
    });
  return () => ctl.abort();
}

export function zoneStyle(zone: StrategyZone) {
  return {
    color: zone.lowConfidence ? "#cdd2d6" : zone.group === "best" ? "#7ff7ff" : "#ff7a66",
    dashed: zone.lowConfidence,
    hatched: zone.group === "avoid",
    label: (zone.group === "best" ? "✓" : "✕") + zone.rank + (zone.lowConfidence ? "?" : ""),
  };
}

export function strokesText(delta: number | null): string {
  if (delta == null) return "No stroke estimate";
  const size = Math.abs(delta).toFixed(2);
  if (size === "0.00") return "Same strokes as a typical position";
  return `${size} ${delta < 0 ? "fewer" : "more"} strokes than a typical position`;
}
export const pinDistanceText = (zone: StrategyZone) => `${yard(zone.distanceToPinM)} yd to the pin`;

export function reachText(zone: StrategyZone, clubs: Club[]): string | null {
  if (zone.finishProbability == null || !zone.clubId) return null;
  const club = clubs.find((item) => item.id === zone.clubId)?.name ?? zone.clubId;
  return `${percent(zone.finishProbability)} of modeled ${club} shots finish here on the most likely aim line.`;
}

function insideRing(ring: XY[], x: number, z: number): boolean {
  let inside = false;
  ring.forEach((a, i) => {
    const b = ring[(i + ring.length - 1) % ring.length];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  });
  return inside;
}

/** Resolve a terrain click in analysis coordinates, whatever mesh the ray hit first. */
export function zoneAt(zones: StrategyZone[], x: number, z: number): StrategyZone | null {
  return (
    zones.find((zone) =>
      zone.polygons.some(
        ({ outer, holes }) => insideRing(outer, x, z) && !holes.some((hole) => insideRing(hole, x, z)),
      ),
    ) ?? null
  );
}

// Long triangles would cut through hills. Splitting at midpoints keeps shared edges matched.
const MAX_EDGE_M = 8;
const HATCH_SPACING_M = 5;
const length = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.z - b.z);
const middle = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });

function splitTriangle(a: XY, b: XY, c: XY, out: XY[]): void {
  const ab = length(a, b);
  const bc = length(b, c);
  const ca = length(c, a);
  const longest = Math.max(ab, bc, ca);
  if (longest <= MAX_EDGE_M) {
    out.push(a, b, c);
  } else if (ab === longest) {
    const m = middle(a, b);
    splitTriangle(a, m, c, out);
    splitTriangle(m, b, c, out);
  } else if (bc === longest) {
    const m = middle(b, c);
    splitTriangle(a, b, m, out);
    splitTriangle(a, m, c, out);
  } else {
    const m = middle(c, a);
    splitTriangle(a, b, m, out);
    splitTriangle(m, b, c, out);
  }
}

/** Points from a up to, but not including, b. */
function splitEdge(a: XY, b: XY): XY[] {
  if (length(a, b) <= MAX_EDGE_M) return [a];
  const m = middle(a, b);
  return [...splitEdge(a, m), ...splitEdge(m, b)];
}

/** Flat triangle corners, three per face, covering concave parts and leaving holes open. */
export function zoneTriangles(polygons: ZonePolygon[]): XY[] {
  const out: XY[] = [];
  for (const { outer, holes } of polygons) {
    const vector = (ring: XY[]) => ring.map((p) => new THREE.Vector2(p.x, p.z));
    const points = [outer, ...holes].flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(vector(outer), holes.map(vector)))
      splitTriangle(points[a], points[b], points[c], out);
  }
  return out;
}

export function zoneOutlines(polygons: ZonePolygon[]): XY[][] {
  return polygons.flatMap(({ outer, holes }) =>
    [outer, ...holes].map((ring) => [...ring.flatMap((p, i) => splitEdge(p, ring[(i + 1) % ring.length])), ring[0]]),
  );
}

/** Diagonal hatch as consecutive point pairs, clipped to the zone with the even-odd rule. */
export function zoneHatch(polygons: ZonePolygon[], spacing = HATCH_SPACING_M): XY[] {
  const out: XY[] = [];
  for (const { outer, holes } of polygons) {
    const rings = [outer, ...holes];
    const levels = outer.map((p) => p.x + p.z);
    const step = spacing * Math.SQRT2;
    const end = Math.max(...levels);
    for (let level = (Math.floor(Math.min(...levels) / step) + 0.5) * step; level < end; level += step) {
      const hits: XY[] = [];
      for (const ring of rings)
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          const p = a.x + a.z;
          const q = b.x + b.z;
          if (p > level === q > level) return;
          const t = (level - p) / (q - p);
          hits.push({ x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) });
        });
      hits.sort((a, b) => a.x - b.x);
      for (let i = 0; i + 1 < hits.length; i += 2) {
        const line = [...splitEdge(hits[i], hits[i + 1]), hits[i + 1]];
        line.slice(1).forEach((p, j) => out.push(line[j], p));
      }
    }
  }
  return out;
}

/** Put flat points on the ground. The scene scales this height, never x or z. */
export function drape(points: XY[], ground: (p: XY) => number, lift: number): [number, number, number][] {
  return points.map((p) => [p.x, ground(p) + lift, p.z]);
}
