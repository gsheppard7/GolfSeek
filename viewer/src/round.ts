import type { HoleShotCloud, HoleShotResult } from "./shot";

export interface Club {
  id: string;
  name: string;
  carry_m: number;
  speed_m_s: number;
  launch_angle_deg: number;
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

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}

export function loadBag(): Promise<BagFile> {
  return fetch("/api/bag").then((response) => {
    if (!response.ok) throw new Error("Bag request failed. Start python -m golfseek.play_server --course sand-ridge");
    return response.json() as Promise<BagFile>;
  });
}

export function loadRound(): Promise<{ shots: PlayedShot[]; assumptions: boolean; verified: boolean }> {
  return fetch("/api/round").then((response) => response.json());
}

export function recordShot(body: Record<string, unknown>): Promise<PlayedShot> {
  return postJson("/api/shot", { ...body, record: true });
}

export function previewShot(body: Record<string, unknown>): Promise<PlayedShot> {
  return postJson("/api/shot", body);
}

export function requestCloud(body: Record<string, unknown>): Promise<HoleShotCloud & { surface_mix: SurfaceMix; search_region: string }> {
  return postJson("/api/cloud", body);
}

export function requestGuide(body: Record<string, unknown>): Promise<{ score_definition: string; aims: AimRank[] }> {
  return postJson("/api/guide", body);
}

export function requestGreen(easting: number, northing: number): Promise<{ drop_m: number | null; note: string; downhill_azimuth_deg_from_north?: number }> {
  return postJson("/api/green-read", { easting, northing });
}

export function requestHoleBook(): Promise<{ note: string; holes: { hole: number; tee_to_green_m: number | null; elevation_change_m: number | null; bunker_count: number; water: boolean }[] }> {
  return fetch("/api/hole-book").then((response) => response.json());
}

export function recordDrop(body: Record<string, unknown>): Promise<PlayedShot> {
  return postJson("/api/drop", body);
}

export function clearHole(hole: number): Promise<{ shots: PlayedShot[] }> {
  return postJson("/api/round/clear", { hole });
}

export function requestAim(startEasting: number, startNorthing: number, aimEasting: number, aimNorthing: number) {
  return postJson<{ distance_m: number; aim_azimuth_deg_from_east: number }>("/api/aim", {
    start_easting: startEasting,
    start_northing: startNorthing,
    aim_easting: aimEasting,
    aim_northing: aimNorthing,
  });
}
