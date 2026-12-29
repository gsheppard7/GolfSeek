import type { Manifest } from "../geo";
import type { SavedStrategiesResponse } from "../plannerApi";

/** Scorecard shapes. Yardages are the scorecard's own display yards. */
export interface EntryHole {
  hole: number;
  name?: string | null;
  par?: number | null;
  yards?: Partial<Record<string, number>>;
}
export interface EntryTeeSet {
  id: string;
  name: string;
}
export interface EntryScorecard {
  name?: string;
  tee_sets?: EntryTeeSet[];
  holes: EntryHole[];
}

export const UNAVAILABLE = "Unavailable";

/** The viewer's fallback scorecard uses 0 for an unknown par, so only positive numbers count. */
export function positive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
export const shown = (value: number | null) => (value == null ? UNAVAILABLE : value.toLocaleString("en-US"));

export interface LandingInput {
  scorecard: EntryScorecard | null;
  manifest: Pick<Manifest, "course_id" | "course_name" | "verified_extent" | "verification_note"> | null;
  teeSetId: string;
  /** Null until the course map has loaded. */
  mappedHoles: ReadonlySet<number> | null;
  savedStrategies: SavedStrategiesResponse | null;
  playerId: string;
}

export interface LandingSummary {
  courseName: string;
  par: number | null;
  yards: number | null;
  teeName: string | null;
  holeCount: number | null;
  mappedCount: number | null;
  savedCount: number | null;
  verification: "unverified" | "extent-verified" | "unavailable";
  verificationText: string;
  verificationNote: string | null;
}

/** A total with a missing hole would look like a real course total, so report nothing instead. */
function completeSum(values: (number | null)[]): number | null {
  let sum = 0;
  for (const value of values) {
    if (value == null) return null;
    sum += value;
  }
  return values.length ? sum : null;
}

export function landingSummary(input: LandingInput): LandingSummary {
  const { scorecard, manifest, teeSetId, mappedHoles, savedStrategies, playerId } = input;
  const holes = scorecard?.holes ?? [];
  const verification = !manifest ? "unavailable" : manifest.verified_extent ? "extent-verified" : "unverified";
  return {
    courseName: manifest?.course_name || scorecard?.name || manifest?.course_id || "Course name unavailable",
    par: completeSum(holes.map((hole) => positive(hole.par))),
    yards: completeSum(holes.map((hole) => positive(hole.yards?.[teeSetId]))),
    teeName: scorecard?.tee_sets?.find((tee) => tee.id === teeSetId)?.name ?? null,
    holeCount: holes.length || null,
    mappedCount: mappedHoles ? mappedHoles.size : null,
    savedCount: savedStrategies?.player_id === playerId ? savedStrategies.saved_count : null,
    verification,
    verificationText: {
      unverified: "Unverified course map",
      "extent-verified": "Extent marked verified",
      unavailable: "Map status unavailable",
    }[verification],
    verificationNote: manifest?.verification_note || null,
  };
}

export type LaunchId = "play" | "plan" | "simulate" | "profile";

export const LAUNCH_CARDS: { id: LaunchId; title: string; text: string }[] = [
  { id: "play", title: "Play a Hole", text: "Pick your next hole and get a quick briefing over the map." },
  { id: "plan", title: "Plan a Hole", text: "Compare two club plans from tee to green." },
  { id: "simulate", title: "Simulate a Shot", text: "Place a ball anywhere and see modeled finishes." },
  { id: "profile", title: "Golfer Profile", text: "Set your clubs, distances and usual miss." },
];

export const LEAVE_MS = 220;

/** The profile opens over the landing view, so only the map destinations fade it out. */
export function launchDelay(id: LaunchId, reducedMotion: boolean): number {
  return id === "profile" || reducedMotion ? 0 : LEAVE_MS;
}
