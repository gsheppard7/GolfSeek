export type RoundButtonId =
  | "fire"
  | "playFromRest"
  | "drop"
  | "cloud"
  | "guide"
  | "greenRead"
  | "holeBook"
  | "orbit"
  | "resetView"
  | "eye"
  | "replay";

export interface RoundActionState {
  hasStart: boolean;
  hasAim: boolean;
  hasFiredShot: boolean;
  /** false when the play server was checked and is not responding; null while unknown */
  playServerOk: boolean | null;
  busy: boolean;
}

/** Golfer-facing copy when the shot server cannot be reached. No shell commands. */
export function playServerOfflineMessage(_courseId = "sand-ridge"): string {
  return "Shot simulation is offline.";
}

/** Developer diagnostics only. Not shown in the normal golfer layout. */
export function playServerDeveloperHint(courseId = "sand-ridge"): string {
  return `python -m golfseek.dev --course ${courseId} starts the viewer and the shot server. The server alone is python -m golfseek.play_server --course ${courseId}.`;
}

export const PLAY_SERVER_HINT = playServerOfflineMessage("sand-ridge");

const NEEDS_START: RoundButtonId[] = ["fire", "cloud", "guide", "eye"];
const NEEDS_AIM: RoundButtonId[] = ["fire", "cloud", "guide", "drop", "greenRead", "eye"];
const NEEDS_SHOT: RoundButtonId[] = ["playFromRest", "replay"];
const NEEDS_SERVER: RoundButtonId[] = ["fire", "drop", "cloud", "guide", "greenRead", "holeBook"];
const RESPECTS_BUSY: RoundButtonId[] = ["fire", "cloud", "guide"];

function needs(id: RoundButtonId, group: RoundButtonId[]): boolean {
  return group.includes(id);
}

export function roundButtonDisabled(id: RoundButtonId, state: RoundActionState): boolean {
  if (id === "orbit" || id === "resetView") return false;
  if (needs(id, RESPECTS_BUSY) && state.busy) return true;
  if (needs(id, NEEDS_SERVER) && state.playServerOk === false) return true;
  if (needs(id, NEEDS_START) && !state.hasStart) return true;
  if (needs(id, NEEDS_AIM) && !state.hasAim) return true;
  if (needs(id, NEEDS_SHOT) && !state.hasFiredShot) return true;
  return false;
}

export function roundButtonHint(id: RoundButtonId, state: RoundActionState): string | null {
  if (!roundButtonDisabled(id, state)) return null;

  const parts: string[] = [];
  if (needs(id, NEEDS_SERVER) && state.playServerOk === false) {
    parts.push(PLAY_SERVER_HINT);
  }
  if (needs(id, NEEDS_START) && !state.hasStart) {
    parts.push("Set a start on the terrain.");
  }
  if (needs(id, NEEDS_AIM) && !state.hasAim) {
    parts.push("Set an aim on the terrain.");
  }
  if (needs(id, NEEDS_SHOT) && !state.hasFiredShot) {
    parts.push("Fire a shot first.");
  }
  if (needs(id, RESPECTS_BUSY) && state.busy && parts.length === 0) {
    parts.push("Wait for the current request to finish.");
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

/** One line summarizing why round actions are still blocked (for the control group). */
export function roundControlsSummaryHint(state: RoundActionState): string | null {
  const ids: RoundButtonId[] = [
    "fire",
    "playFromRest",
    "drop",
    "cloud",
    "guide",
    "greenRead",
    "holeBook",
    "eye",
    "replay",
  ];
  const hints = new Set<string>();
  for (const id of ids) {
    const hint = roundButtonHint(id, state);
    if (hint) hints.add(hint);
  }
  if (hints.size === 0) return null;
  return Array.from(hints).join(" ");
}