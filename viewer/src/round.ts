import type { SimulationCard } from "./caddieMap";
import { fetchJson } from "./api";
import type { HoleShotCloud, HoleShotResult } from "./shot";
import { playServerOfflineMessage } from "./roundHints";

export interface Club {
  id: string;
  name: string;
  carry_m?: number;
  speed_m_s?: number;
  launch_angle_deg?: number;
  typical_carry_yd?: number | null;
  typical_total_yd?: number | null;
  max_carry_yd?: number | null;
  max_total_yd?: number | null;
  carry_std_yd?: number | null;
  lateral_std_yd?: number | null;
  mishit_probability?: number | null;
  source?: string;
  flight?: string;
}

export interface GolferMiss {
  lateral_bias_yd: number;
  distance_bias_yd: number;
  execution_rate: number;
}

export interface BagFile {
  clubs: Club[];
  assumptions?: boolean;
  verified?: boolean;
  note?: string;
  lie_adjustments?: { enabled?: boolean };
}

export interface NextTee {
  hole: number | null;
  tee: { easting: number; northing: number } | null;
  note: string;
}

export interface PlayedShot extends HoleShotResult {
  origin?: string;
  club_id?: string | null;
  assumptions?: boolean;
  next_tee?: NextTee | null;
  rest: HoleShotResult["rest"] & {
    elevation_m?: number | null;
    vertical_datum?: string;
    slope?: {
      slope_deg: number;
      slope_percent: number;
      downhill_azimuth_deg_from_north: number;
    } | null;
  };
}

export interface SurfaceMix {
  counts: Record<string, number>;
  higher_search_uncertainty: number;
  note: string;
}

export interface AimRank {
  aim_azimuth_deg_from_east: number;
  score: number;
  counts: Record<string, number>;
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export function loadBag(courseId = "sand-ridge"): Promise<BagFile> {
  return fetchJson<BagFile>("/api/bag").catch((reason: unknown) => {
    if (reason instanceof Error && reason.message) throw new Error(playServerOfflineMessage(courseId));
    throw new Error(playServerOfflineMessage(courseId));
  });
}

export function loadRound(): Promise<{ shots: PlayedShot[]; assumptions: boolean; verified: boolean }> {
  return fetchJson("/api/round");
}

export function recordShot(body: Record<string, unknown>, signal?: AbortSignal): Promise<PlayedShot> {
  return postJson("/api/shot", { ...body, record: true }, signal);
}

export function previewShot(body: Record<string, unknown>, signal?: AbortSignal): Promise<PlayedShot> {
  return postJson("/api/shot", body, signal);
}

export function requestCloud(body: Record<string, unknown>, signal?: AbortSignal): Promise<HoleShotCloud & { surface_mix: SurfaceMix; search_region: string }> {
  return postJson("/api/cloud", body, signal);
}

export function requestGuide(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ score_definition: string; aims: AimRank[] }> {
  return postJson("/api/guide", body, signal);
}

export function requestGreen(easting: number, northing: number, signal?: AbortSignal): Promise<{ drop_m: number | null; note: string; downhill_azimuth_deg_from_north?: number }> {
  return postJson("/api/green-read", { easting, northing }, signal);
}

export function requestHoleBook(courseId = "sand-ridge"): Promise<{
  note: string;
  holes: {
    hole: number;
    tee_to_green_m: number | null;
    elevation_change_m: number | null;
    bunker_count: number;
    water: boolean;
  }[];
}> {
  return fetchJson<{
    note: string;
    holes: {
      hole: number;
      tee_to_green_m: number | null;
      elevation_change_m: number | null;
      bunker_count: number;
      water: boolean;
    }[];
  }>("/api/hole-book").catch(() => {
    throw new Error(playServerOfflineMessage(courseId));
  });
}

export function recordDrop(body: Record<string, unknown>, signal?: AbortSignal): Promise<PlayedShot> {
  return postJson("/api/drop", body, signal);
}

export function clearHole(hole: number, signal?: AbortSignal): Promise<{ shots: PlayedShot[] }> {
  return postJson("/api/round/clear", { hole }, signal);
}

export interface PinRecord {
  hole: number;
  easting: number | null;
  northing: number | null;
  source: string | null;
}

export function loadPlayer(): Promise<{ id: string; name: string; clubs: Club[]; note?: string; miss?: GolferMiss }> {
  return fetchJson("/api/player");
}

export function loadPins(): Promise<{ pins: PinRecord[]; note?: string }> {
  return fetchJson("/api/pins");
}

export function savePin(hole: number, easting: number, northing: number): Promise<{ pins: PinRecord[] }> {
  return fetchJson("/api/pins", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hole, easting, northing }),
  });
}

export function resetPin(hole: number): Promise<{ pins: PinRecord[] }> {
  return fetchJson("/api/pins", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hole, reset: true }),
  });
}

export function savePlayerRanges(clubs: Club[], miss?: GolferMiss, playerId = "default"): Promise<{ clubs: Club[]; miss?: GolferMiss }> {
  return fetchJson("/api/player", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: playerId, clubs, ...(miss ? { miss } : {}) }),
  });
}

export function requestStrategy(body: Record<string, unknown>, signal?: AbortSignal) {
  return postJson<{
    formula?: string;
    note?: string;
    recommendation?: {
      caddie?: SimulationCard;
      club_id?: string;
      club_name?: string;
      target_label?: string;
      aim_azimuth_deg?: number;
      target_distance_m?: number;
      carry_target_yd?: number;
      partial_swing?: boolean;
      expected_cost?: number;
      fairway_rate?: number;
      green_rate?: number;
      rough_rate?: number;
      water_rate?: number;
    } | null;
    alternatives?: {
      caddie?: SimulationCard;
      club_id?: string;
      club_name?: string;
      target_label?: string;
      aim_azimuth_deg?: number;
      expected_cost?: number;
      fairway_rate?: number;
      green_rate?: number;
      rough_rate?: number;
      water_rate?: number;
    }[];
  }>("/api/strategy", body, signal);
}

export function requestFind(body: Record<string, unknown>, signal?: AbortSignal): Promise<HoleShotCloud> {
  return postJson("/api/find", body, signal);
}

export function confirmFind(body: Record<string, unknown>): Promise<{ saved: boolean }> {
  return postJson("/api/find/confirm", body);
}

export function requestAim(startEasting: number, startNorthing: number, aimEasting: number, aimNorthing: number) {
  return postJson<{ distance_m: number; aim_azimuth_deg_from_east: number }>("/api/aim", {
    start_easting: startEasting,
    start_northing: startNorthing,
    aim_easting: aimEasting,
    aim_northing: aimNorthing,
  });
}
