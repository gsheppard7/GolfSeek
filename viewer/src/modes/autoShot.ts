import { fetchJson } from "../api";
import type { Replay } from "../courseReplay";
import type { PlanBall, PlanProps, Trial } from "./PlanPanel";
import type { playOutcome, XY } from "../outcomes";

export interface Simulation {
  shot_number?: number;
  projected_score?: number;
  trial: Trial;
  pin: XY;
  par: number | null;
  seed: number;
}

export type SimulationProps = Omit<PlanProps, "onMode" | "onZones" | "onWind" | "onWindFrom"> &
  Partial<Pick<PlanProps, "onWind" | "onWindFrom">> & {
    playerId?: string;
    playerName?: string;
    preference?: string;
    dispersion?: number;
    ranges?: Record<string, Record<string, number>>;
    onReplay?: (replay: Replay) => void;
  };

export function shotIssue(ball: PlanBall | null, number: number, hole: number) {
  if (!ball) return "Tap your ball’s location on the map.";
  if (![ball.point.elevation, ball.point.easting, ball.point.northing].every(Number.isFinite))
    return "Pick a position on valid terrain.";
  if (["water", "wetland", "wetlands"].includes(ball.lie))
    return "Pick your replay or drop position outside the water.";
  if (ball.lie === "green" && ball.greenHole != null && ball.greenHole !== hole)
    return "That green belongs to another hole. Pick a playable lie.";
  if (ball.lie === "unknown") return "Unmapped ground. Pick a mapped lie or drop position.";
  if (!Number.isSafeInteger(number) || number < 1) return "Enter a positive whole shot number.";
  return "";
}

export function simulationInputs(props: SimulationProps, stroke: string) {
  const { ball, mode, hole, playerId, preference, clubs, ranges, miss, wind, windFrom } = props;
  const single = mode === "shot";
  const body = {
    hole,
    player_id: playerId,
    preference,
    club_ranges: ranges ?? Object.fromEntries(clubs.map((club) => [club.id, club])),
    miss,
    wind_speed_m_s: Number(wind),
    wind_from_deg: Number(windFrom),
    ...(single && ball ? {
      easting: ball.point.easting, northing: ball.point.northing, shot_number: Number(stroke),
    } : {}),
  };
  // The shell rebuilds the range record on every render, including cloud updates.
  const key = JSON.stringify([mode, body, wind, windFrom, stroke, props.online, props.dispersion, props.pin, ball]);
  return { key, body, path: single ? "/api/simulate-shot" : "/api/simulate-hole" };
}

export function simulate(inputs: ReturnType<typeof simulationInputs>, seed: number, signal: AbortSignal) {
  return fetchJson<Simulation>(inputs.path, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...inputs.body, seed }),
  });
}

// Both the execution and its optional cloud may finish after cancellation.
export async function publishIfCurrent<T>(
  request: Promise<T>, signal: AbortSignal, publish: (value: T) => void, fail: (message: string) => void,
) {
  try {
    const value = await request;
    if (!signal.aborted) publish(value);
  } catch (err) {
    if (!signal.aborted) fail(String(err));
  }
}

export function shotReplay(step: Trial["shots"][number], number: number): Replay {
  return { title: "Shot " + number, shotNumber: number, fullHole: false, strokes: [step] };
}

export function continuation(trial: Trial, number: number, outcome: ReturnType<typeof playOutcome>) {
  const nextNumber = number + 1 + trial.penalties;
  if (trial.score != null || !Number.isSafeInteger(nextNumber)) return null;
  if (outcome.replay) return { label: "Re-hit", number: nextNumber, point: null };
  const point = outcome.next;
  // A valid finish on the selected green already has a score. Never play
  // from another green or substitute the raw endpoint for a missing drop.
  if (!point || point.surface_class === "green" ||
      !Number.isFinite(point.easting) || !Number.isFinite(point.northing)) return null;
  return { label: trial.penalties ? "Use drop" : "Use finish", number: nextNumber, point };
}
