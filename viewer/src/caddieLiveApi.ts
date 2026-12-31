import type { BrowsedClub, OptimalZonesResponse } from "./plannerApi";
import type { HoleShotResult } from "./shot";

export interface CaddiePlanB {
  club_id: string;
  club_name: string;
  is_partial: boolean;
  carry_target_yd: number | null;
  carry_yd: number | null;
  expected_strokes: number | null;
  green_rate: number | null;
  fairway_rate: number | null;
  bunker_rate: number | null;
  water_rate: number | null;
  aim_text: string;
  aim_point: { x: number; z: number };
  median_target: { x: number; z: number; surface: string };
  why?: string[];
  avoid?: string[];
  best_case?: string;
  next_shot_preview?: string | null;
  ideal_shot?: HoleShotResult | null;
  summary: string;
}

export interface CaddieAdviceResponse {
  course_id: string;
  player_id: string;
  player_name: string;
  hole: number;
  location_mode: "tee" | "distance" | "map";
  location_note: string | null;
  start: { easting: number; northing: number; x: number; z: number; elevation_m: number };
  target: { easting: number; northing: number; x: number; z: number; elevation_m: number | null; source: string };
  distance_yd: number;
  elevation_change_yd: number;
  elevation_note: string;
  lie: string;
  wind: { wind_speed_m_s: number; wind_from_deg: number; green_stimp_ft: number };
  headline: string;
  aim_text: string;
  why: string[];
  avoid: string[];
  best_case: string;
  next_shot_preview: string | null;
  optimal: BrowsedClub & { ideal_shot?: HoleShotResult | null };
  plan_b: CaddiePlanB | null;
  optimal_zones?: OptimalZonesResponse | null;
  logged_shots_count: number;
  calibration_ready: boolean;
}

export interface CalibrationClub {
  club_id: string;
  club_name: string;
  shots_logged: number;
  clean_shots: number;
  observed_median_total_yd: number;
  current_carry_yd: number;
  current_total_yd: number;
  suggested_carry_yd: number;
  suggested_total_yd: number;
  delta_carry_yd: number;
  suggested_carry_std_yd: number | null;
  ready: boolean;
}

export interface CalibrationSummary {
  total_shots: number;
  followed_caddie_count: number;
  penalty_count: number;
  lateral_samples: number;
  current_lateral_bias_yd: number;
  suggested_lateral_bias_yd: number;
  bias_ready: boolean;
  clubs: CalibrationClub[];
  has_suggestions: boolean;
  min_club_shots: number;
  min_bias_shots: number;
  note: string;
}

export interface LoggedShotEntry {
  ts: number;
  hole: number;
  shot_number: number;
  club_id: string;
  club_name: string;
  planned_club_id: string;
  followed_caddie: boolean;
  start_lie: string;
  end_lie: string;
  distance_yd: number | null;
  lateral_miss_yd: number | null;
  mishit: boolean;
}

export interface ShotLogResponse {
  course_id?: string;
  player_id?: string;
  count: number;
  recent: LoggedShotEntry[];
  removed?: LoggedShotEntry | null;
  calibration: CalibrationSummary;
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || `Request failed (${res.status})`);
  return body as T;
}

export function fetchCaddieAdvice(body: Record<string, unknown>, signal?: AbortSignal) {
  return jsonRequest<CaddieAdviceResponse>("/api/caddie/advise", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export function fetchShotLog(playerId: string, signal?: AbortSignal) {
  return jsonRequest<ShotLogResponse>(`/api/caddie/log?player_id=${encodeURIComponent(playerId)}`, { signal });
}

export function logOnCourseShot(body: Record<string, unknown>) {
  return jsonRequest<{ logged: LoggedShotEntry; count: number; calibration: CalibrationSummary }>(
    "/api/caddie/log-shot",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

export function undoOnCourseShot(playerId: string) {
  return jsonRequest<ShotLogResponse>("/api/caddie/log/undo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: playerId }),
  });
}

export function applyCaddieCalibration(playerId: string) {
  return jsonRequest<{ applied: boolean; calibration: CalibrationSummary; profile: { id: string; clubs?: unknown[]; miss?: unknown } }>(
    "/api/caddie/calibrate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: playerId, apply: true }),
    },
  );
}
