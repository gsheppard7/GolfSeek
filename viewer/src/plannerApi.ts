import type { SimulationCard } from "./caddieMap";
import { fetchJson } from "./api";
import type { Club, GolferMiss } from "./round";
import type { HoleShotResult } from "./shot";
import type { XY } from "./outcomes";

export interface ProfileSummary {
  id: string;
  name: string;
  handicap: number | null;
  handedness: "right" | "left";
  skill_level: string;
  miss: GolferMiss;
  driver_carry_yd: number | null;
  club_count: number;
  verified: boolean;
}

export interface FullProfile extends ProfileSummary {
  clubs: Club[];
  note?: string;
}

export interface SkillPreset {
  label: string;
  execution_rate: number;
  spread_scale: number;
  mishit_scale: number;
}

export interface ProfilesResponse {
  profiles: ProfileSummary[];
  skill_presets: Record<string, SkillPreset>;
  verified: boolean;
}

export interface SavedHoleStrategy {
  hole: number;
  par: number | null;
  label: string;
  source: string;
  shot_clubs: string[];
  aim_mode: "fairway" | "pin";
  best_score?: number | null;
  p25_score?: number | null;
  expected_strokes: number | null;
  p75_score?: number | null;
  worst_score?: number | null;
  ideal_score: number | null;
  trial_count?: number | null;
  fairway_rate: number | null;
  water_rate: number | null;
  penalty_rate: number | null;
  wind_speed_m_s: number;
  wind_from_deg: number;
  note: string;
  updated_at: string;
}

export interface SavedStrategiesResponse {
  course_id: string;
  player_id: string;
  holes: Record<string, SavedHoleStrategy>;
  saved_count: number;
  saved_best_sum?: number | null;
  saved_p25_sum?: number | null;
  saved_expected_sum: number | null;
  saved_p75_sum?: number | null;
  saved_worst_sum?: number | null;
  saved_par_sum: number | null;
  saved_over_par?: number | null;
  verified: boolean;
}

export interface PlannerStep {
  shot: HoleShotResult;
  request: Record<string, unknown>;
  club: string;
  club_id?: string;
  lie: string;
  phase: string;
  offset_deg?: number;
  forced?: boolean;
}

export interface PlannerTrial {
  shots: PlannerStep[];
  penalties: number;
  putts: number | null;
  score: number | null;
}

export interface PlanStats {
  finished: number;
  unfinished: number;
  best?: number | null;
  p25?: number | null;
  mean: number | null;
  p75?: number | null;
  p90: number | null;
  worst: number | null;
  penalty_holes: number;
  over_par: number | null;
  scores: Record<string, number>;
  tee_surfaces: Record<string, number>;
}

export interface PlannedOption {
  caddie?: SimulationCard | null;
  label: string;
  name: string;
  shot_clubs: string[];
  aim_mode: "fairway" | "pin";
  offsets: (number | null)[];
  tee_aim: {
    offset_deg: number;
    target: (XY & { surface: string }) | null;
    seed: number;
    count: number;
    aim_azimuth_deg?: number;
  };
  stats: PlanStats;
  trials: PlannerTrial[];
  selected: number;
  best_index?: number;
  worst_index?: number;
  ideal_trial: PlannerTrial | null;
  ideal_score: number | null;
  optimal_opening?: {
    club_id: string;
    club_name: string;
    offset_deg: number;
    expected_strokes: number | null;
    water: number;
    unknown: number;
    green: number;
    fairway_rate: number;
    alternatives: {
      club_id: string;
      club_name: string;
      offset_deg: number;
      expected_strokes: number | null;
      water: number;
      unknown: number;
      fairway_rate: number;
    }[];
  };
}

export interface PlanHoleResponse {
  course_id: string;
  player_id: string;
  player_name: string;
  hole: number;
  par: number | null;
  distance_m: number;
  seed: number;
  count: number;
  pin: XY;
  start: { x: number; z: number; easting: number; northing: number };
  green_m2: number;
  wind: { wind_speed_m_s: number; wind_from_deg: number };
  plans: PlannedOption[]; // [plan_a, plan_b, optimal]
  recommended: {
    caddie?: SimulationCard | null;
    key: "plan_a" | "plan_b";
    label: string;
    name: string;
    mean: number | null;
    best?: number | null;
    p25?: number | null;
    p75?: number | null;
    worst?: number | null;
    a_vs_b: {
      pairs: number;
      gained: number | null;
      standard_error: number | null;
      a_wins: number;
      b_wins: number;
    };
  };
  target_zones?: OptimalZonesResponse;
  default_clubs: { plan_a: string[]; plan_b: string[] };
  saved_strategy: SavedHoleStrategy | null;
  assumptions: boolean;
  verified: boolean;
}

export interface RoundProjectionHole {
  caddie?: SimulationCard | null;
  hole: number;
  par: number | null;
  mapped: boolean;
  distance_m: number | null;
  best_club_id: string | null;
  best_club_name: string | null;
  best_offset_deg: number | null;
  best_score?: number | null;
  p25_score?: number | null;
  optimal_expected_strokes: number | null;
  p75_score?: number | null;
  worst_score?: number | null;
  ideal_score?: number | null;
  fairway_rate: number | null;
  water_rate: number | null;
  saved_strategy: SavedHoleStrategy | null;
  using_saved?: boolean;
  trial_count?: number;
  seed?: number;
  alternatives: {
    caddie?: SimulationCard | null;
    club_id: string;
    club_name: string;
    offset_deg: number;
    expected_strokes: number | null;
    fairway_rate: number | null;
    water_rate: number | null;
  }[];
}

export interface RoundProjectionResponse {
  course_id: string;
  player_id: string;
  player_name: string;
  wind: { wind_speed_m_s: number; wind_from_deg: number };
  seed?: number;
  count?: number;
  holes: RoundProjectionHole[];
  summary: {
    total_par: number | null;
    mapped_holes: number;
    best_round_total?: number | null;
    p25_round_total?: number | null;
    optimal_round_total: number | null;
    optimal_over_par: number | null;
    p75_round_total?: number | null;
    worst_round_total?: number | null;
    ideal_round_total?: number | null;
    saved_round_total: number | null;
    saved_count: number;
  };
  assumptions: boolean;
  verified: boolean;
}

export interface BrowsedClub {
  club_id: string;
  club_name: string;
  is_partial: boolean;
  carry_target_yd: number | null;
  typical_carry_yd: number;
  aim_azimuth_deg: number;
  offset_deg: number;
  aim_point: XY;
  median_target: XY & { surface: string };
  expected_strokes: number | null;
  median_carry_m: number | null;
  median_total_m: number | null;
  median_remaining_m: number | null;
  green_rate: number | null;
  fairway_rate: number | null;
  rough_rate: number | null;
  bunker_rate: number | null;
  water_rate: number | null;
  unknown_rate: number | null;
  physics_scored: boolean;
  optimal: boolean;
  request: Record<string, unknown>;
}

export interface BrowseClubsResponse {
  course_id: string;
  player_id: string;
  player_name: string;
  hole: number;
  start: { easting: number; northing: number; x: number; z: number; elevation_m: number };
  target: {
    easting: number;
    northing: number;
    x: number;
    z: number;
    elevation_m: number | null;
    source: "pin" | "custom";
  };
  distance_m: number;
  elevation_change_m: number | null;
  lie: string;
  detected_lie: string;
  lie_note: string | null;
  slope: {
    slope_deg: number;
    slope_percent: number;
    downhill_azimuth_deg_from_north: number;
  } | null;
  wind: { wind_speed_m_s: number; wind_from_deg: number };
  aim_mode: "fairway" | "pin";
  clubs: BrowsedClub[];
  optimal: BrowsedClub & { ideal_shot: HoleShotResult | null };
  optimal_zones?: OptimalZonesResponse;
  assumptions: boolean;
  verified: boolean;
}

export interface OptimalZonePolygon {
  outer: XY[];
  holes?: XY[][];
}

export interface OptimalTargetZone {
  finish_probability?: number | null;
  caddie?: SimulationCard | null;
  id: string;
  kind: "tee" | "layup" | "go_for_it" | "approach" | "pin_inner" | "club_plan";
  label: string;
  sublabel: string;
  color: string;
  dashed: boolean;
  club_id: string | null;
  club_name: string | null;
  range_yd: [number, number] | null;
  radius_ft: [number, number] | null;
  area_m2: number;
  origin_xz: XY;
  center_xz: XY;
  aim_point_xz?: XY;
  aim_offset_deg?: number;
  target_surface?: string;
  slot?: string;
  center_easting: number;
  center_northing: number;
  distance_from_origin_yd: number;
  distance_to_pin_yd: number;
  polygons: OptimalZonePolygon[];
}

export interface OptimalRoute {
  id: string;
  label: string;
  color: string;
  dashed: boolean;
  points_xz: XY[];
}

export interface OptimalZonesResponse {
  course_id?: string;
  player_id?: string;
  hole: number;
  par?: number | null;
  mapped?: boolean;
  distance_yd?: number;
  drivable?: boolean;
  go_for_it_reachable?: boolean;
  optimal_score?: number | null;
  optimal_score_label?: string | null;
  score_note?: string;
  zones: OptimalTargetZone[];
  routes: OptimalRoute[];
  verified?: boolean;
}

export interface OptimalZonesSummary {
  course_id: string;
  player_id: string;
  player_name: string;
  holes: Record<string, OptimalZonesResponse>;
  total_par: number | null;
  best_possible_total: number | null;
  best_possible_vs_par: number | null;
  verified: boolean;
}

export interface ShotBrowserOverlay {
  start: XY;
  target: XY;
  clubs: { label: string; color: string; aim: XY; target: XY; isOptimal?: boolean }[];
  idealShot: HoleShotResult | null;
}

function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return fetchJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export function fetchProfiles(): Promise<ProfilesResponse> {
  return fetchJson("/api/profiles");
}

export function fetchProfile(id: string): Promise<FullProfile> {
  return fetchJson(`/api/profiles/${encodeURIComponent(id)}`);
}

export function saveProfileApi(body: Record<string, unknown>): Promise<FullProfile> {
  return post("/api/profiles", body);
}

export function deleteProfileApi(id: string): Promise<{ deleted: string } & ProfilesResponse> {
  return fetchJson(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function fetchSavedStrategies(playerId: string): Promise<SavedStrategiesResponse> {
  return fetchJson(`/api/saved-strategies?player_id=${encodeURIComponent(playerId)}`);
}

export function saveHoleStrategyApi(body: Record<string, unknown>): Promise<SavedStrategiesResponse> {
  return post("/api/saved-strategies", body);
}

export function deleteHoleStrategyApi(hole: number, playerId: string): Promise<SavedStrategiesResponse> {
  return fetchJson(`/api/saved-strategies/${hole}?player_id=${encodeURIComponent(playerId)}`, { method: "DELETE" });
}

export function planHoleApi(body: Record<string, unknown>, signal?: AbortSignal): Promise<PlanHoleResponse> {
  return post("/api/plan-hole", body, signal);
}

export function roundProjectionApi(
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<RoundProjectionResponse> {
  return post("/api/round-projection", body, signal);
}

export function browseClubsApi(body: Record<string, unknown>, signal?: AbortSignal): Promise<BrowseClubsResponse> {
  return post("/api/browse-clubs", body, signal);
}

export function fetchOptimalZones(
  hole: number,
  playerId: string,
  signal?: AbortSignal,
  clubs?: { clubA?: string; clubB?: string },
): Promise<OptimalZonesResponse> {
  const qs = new URLSearchParams({ hole: String(hole), player_id: playerId });
  if (clubs?.clubA) qs.set("club_a", clubs.clubA);
  if (clubs?.clubB) qs.set("club_b", clubs.clubB);
  return fetchJson(`/api/optimal-zones?${qs.toString()}`, { signal });
}

export function fetchAllOptimalZones(playerId: string, signal?: AbortSignal): Promise<OptimalZonesSummary> {
  return fetchJson(`/api/optimal-zones?player_id=${encodeURIComponent(playerId)}`, { signal });
}
