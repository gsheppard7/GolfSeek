import {
  playServerOfflineMessage,
  roundButtonDisabled,
  roundButtonHint,
  type RoundActionState,
} from "./roundHints";

export const GREEN_READ_BUTTON_LABEL = "Green read";
export const HOLE_BOOK_BUTTON_LABEL = "Hole book";

export const NOT_ON_GREEN_MESSAGE = "Point is not on a green polygon.";

export const HOLE_BOOK_EMPTY_MESSAGE =
  "No holes with a tee-to-green distance on the playing map.";

export interface GreenReadPayload {
  note: string;
  drop_m: number | null;
  downhill_azimuth_deg_from_north?: number;
}

export interface HoleBookEntry {
  hole: number;
  tee_to_green_m: number | null;
  elevation_change_m?: number | null;
  bunker_count: number;
  water: boolean;
}

export interface HoleBookPayload {
  note: string;
  holes: HoleBookEntry[];
}

export interface HoleBookPanelText {
  preamble: string;
  holeLines: string[];
}

export function shouldIgnoreGreenReadClick(state: RoundActionState): boolean {
  return roundButtonDisabled("greenRead", state);
}

export function shouldIgnoreHoleBookClick(state: RoundActionState): boolean {
  return roundButtonDisabled("holeBook", state);
}

export function greenReadBlockedExplanation(state: RoundActionState): string | null {
  return roundButtonHint("greenRead", state);
}

export function holeBookBlockedExplanation(state: RoundActionState): string | null {
  return roundButtonHint("holeBook", state);
}

export function greenReadFailedOutcome(error: unknown): { greenReadError: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { greenReadError: message };
}

export function greenReadServerOfflineOutcome(courseId: string): { greenReadError: string } {
  return { greenReadError: playServerOfflineMessage(courseId) };
}

export function holeBookFailedOutcome(error: unknown): { holeBookError: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { holeBookError: message };
}

export function holeBookServerOfflineOutcome(courseId: string): { holeBookError: string } {
  return { holeBookError: playServerOfflineMessage(courseId) };
}

/** Success note when the server returns a downhill drop on a green; otherwise explains why not. */
export function formatGreenReadNote(payload: GreenReadPayload): string {
  if (payload.drop_m == null) {
    return payload.note?.trim() || NOT_ON_GREEN_MESSAGE;
  }
  const downhill = payload.downhill_azimuth_deg_from_north;
  const azimuth =
    downhill == null ? "unknown azimuth" : `${downhill.toFixed(0)}° from north`;
  return `${payload.note} Drop ${payload.drop_m.toFixed(2)} m along ${azimuth}.`;
}

export function holesWithTeeToGreenDistance(holes: HoleBookEntry[]): HoleBookEntry[] {
  return holes
    .filter((entry) => entry.tee_to_green_m != null && Number.isFinite(entry.tee_to_green_m))
    .sort((a, b) => a.hole - b.hole);
}

export function formatHoleBookLine(entry: HoleBookEntry): string {
  const distance = entry.tee_to_green_m!.toFixed(0);
  const waterSuffix = entry.water ? ", water" : "";
  return `H${entry.hole} ${distance} m tee–green, bunkers ${entry.bunker_count}${waterSuffix}`;
}

/** Lists only holes that have a measured tee-to-green distance; does not invent missing holes. */
export function formatHoleBookPanel(payload: HoleBookPayload): HoleBookPanelText {
  const listed = holesWithTeeToGreenDistance(payload.holes);
  const preamble =
    listed.length === 0
      ? `${payload.note?.trim() || ""} ${HOLE_BOOK_EMPTY_MESSAGE}`.trim()
      : payload.note?.trim() || "";
  return {
    preamble,
    holeLines: listed.map(formatHoleBookLine),
  };
}

export function formatHoleBookNote(payload: HoleBookPayload): string {
  const panel = formatHoleBookPanel(payload);
  if (panel.holeLines.length === 0) {
    return panel.preamble;
  }
  return `${panel.preamble} ${panel.holeLines.join("; ")}`.trim();
}
/** Snapshot the map sample. Exploration never holds the round's mutable pin. */
export function greenBookPoint(sample?: {xEast:number; zSouth:number} | null): [number,number] | undefined {
  if (sample && Number.isFinite(sample.xEast) && Number.isFinite(sample.zSouth)) {
    return [sample.xEast, sample.zSouth];
  }
}
