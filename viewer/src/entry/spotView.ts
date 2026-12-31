import { precision, share, warning, yards } from "../caddieMap";
import { yard, type XY } from "../outcomes";
import { SOURCE_LABELS, type BriefingLine, type HoleBriefingModel } from "./briefing";
import { UNAVAILABLE } from "./landing";

/**
 * State and extension points for Spot View. The photo is held only as an in-memory
 * object URL. Nothing here sends or stores it.
 */

export const SPOT_LOCALIZATION_NOTICE = "Photo-based GPS/AR localization is not yet enabled.";
export const SPOT_DIAGRAM_NOTICE = "The target line is a diagram. It is not aligned to your photo.";
export const SPOT_PRIVACY_NOTICE = "Your photo stays on this device. GolfSeek does not upload or save it.";

export type SpotCaptureKind = "library" | "camera";

/** Replaces the browser's file inputs, for example with a native camera. Null means canceled. */
export interface SpotCaptureSource {
  capture(kind: SpotCaptureKind): Promise<Blob | null>;
}

export type SpotPose =
  | { status: "unavailable"; reason: string }
  | {
      status: "available";
      /** Projected meters in the course CRS. */
      easting: number;
      northing: number;
      accuracyM: number;
      headingDegFromNorth: number | null;
      source: string;
    };

/** A future CoreLocation or ARKit layer implements this. */
export interface SpotPoseProvider {
  getPose(request: { hole: number; signal: AbortSignal }): Promise<SpotPose>;
}

export const POSE_UNAVAILABLE: SpotPose = { status: "unavailable", reason: SPOT_LOCALIZATION_NOTICE };
export const unavailablePoseProvider: SpotPoseProvider = { getPose: async () => POSE_UNAVAILABLE };

export interface SpotPhoto {
  url: string;
  kind: SpotCaptureKind;
}
export interface SpotState {
  status: "empty" | "selected" | "closed";
  photo: SpotPhoto | null;
  error: string | null;
}
export type SpotAction =
  | { type: "open" }
  | { type: "select"; photo: SpotPhoto }
  | { type: "reject"; message: string }
  | { type: "unreadable" }
  | { type: "close" };

export const EMPTY_SPOT: SpotState = { status: "empty", photo: null, error: null };

export function spotReducer(state: SpotState, action: SpotAction): SpotState {
  if (action.type === "open") return state.status === "closed" ? EMPTY_SPOT : state;
  if (state.status === "closed") return state;
  switch (action.type) {
    case "select":
      return { status: "selected", photo: action.photo, error: null };
    case "reject":
      // Keep a good photo when its replacement is rejected.
      return { ...state, error: action.message };
    case "unreadable":
      return { ...EMPTY_SPOT, error: "This browser cannot show that photo. Try a JPEG or PNG." };
    case "close":
      return { status: "closed", photo: null, error: null };
  }
}

export interface ObjectUrls {
  create(blob: Blob): string;
  revoke(url: string): void;
}
const browserUrls: ObjectUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
};

export interface SpotSession {
  getState(): SpotState;
  subscribe(listener: () => void): () => void;
  select(blob: Blob, kind: SpotCaptureKind): void;
  dispatch(action: Exclude<SpotAction, { type: "select" }>): void;
}

/** Owns the object URL. Any change that drops a photo also revokes its URL. */
export function createSpotSession(urls: ObjectUrls = browserUrls): SpotSession {
  let state = EMPTY_SPOT;
  const listeners = new Set<() => void>();
  function apply(action: SpotAction) {
    const previous = state;
    state = spotReducer(previous, action);
    if (previous.photo && previous.photo.url !== state.photo?.url) urls.revoke(previous.photo.url);
    if (state !== previous) listeners.forEach((listener) => listener());
  }
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    select(blob, kind) {
      // A native capture can finish after the view closed.
      if (state.status === "closed") return;
      if (!blob.type.startsWith("image/") || blob.size === 0) {
        apply({ type: "reject", message: "That file is not a photo. Choose an image." });
        return;
      }
      apply({ type: "select", photo: { url: urls.create(blob), kind } });
    },
    dispatch: apply,
  };
}

export interface SpotCard {
  title: string;
  yardage: string;
  shot: string;
  distance: string;
  target: string;
  source: string | null;
  advice: { title: string; body: string; source: string }[];
}

/** The overlay repeats the briefing. It adds nothing about where the golfer stands. */
export function spotCard(briefing: HoleBriefingModel, stepIndex: number): SpotCard {
  const step = briefing.steps[stepIndex];
  const opening = stepIndex === 0 ? briefing.opening : null;
  const c = opening?.card;
  const tee = briefing.teeName ? `${briefing.teeName} tees` : "selected tee";
  return {
    title: `Hole ${briefing.hole} · ${briefing.par == null ? "par unavailable" : `par ${briefing.par}`}`,
    yardage: briefing.yards == null ? "Scorecard yardage unavailable" : `${briefing.yards} yd from the ${tee}, scorecard`,
    shot: step ? `${step.title} · ${step.club ?? "club unavailable"}` : "No shot plan available",
    distance: step?.distanceM == null ? UNAVAILABLE : `${yard(step.distanceM)} yd`,
    target: step?.target ?? "Target line unavailable",
    source: step ? SOURCE_LABELS[step.source] : null,
    advice: [
      ...(opening && c ? [{
        title: opening.source + " · " + c.club_id + " · " + yards(c.carry_m) + " yd carry",
        body: [warning(c), "Penalty " + share(c,"penalty"), "Unfinished " + share(c,"unfinished"), precision(c)].filter(Boolean).join(" · "),
        source: "Opening estimate",
      }] : []),
      ...briefing.cards.map((card) => ({ title: card.title, body: card.body, source: SOURCE_LABELS[card.source] })),
    ],
  };
}

export interface DiagramLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Overhead route to scale, turned so the first shot starts at the bottom and the last ends at the top. */
export function routeDiagram(lines: BriefingLine[], width = 120, height = 160, pad = 12): DiagramLine[] {
  if (!lines.length) return [];
  const start = lines[0].from;
  const end = lines[lines.length - 1].to;
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  if (!(length > 0)) return [];
  const ux = (end.x - start.x) / length;
  const uz = (end.z - start.z) / length;
  const turn = (p: XY) => {
    const dx = p.x - start.x;
    const dz = p.z - start.z;
    return { x: dz * ux - dx * uz, y: -(dx * ux + dz * uz) };
  };
  const turned = lines.map(({ from, to }) => [turn(from), turn(to)]);
  const xs = turned.flat().map((p) => p.x);
  const ys = turned.flat().map((p) => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - 2 * pad) / Math.max(right - left, 1), (height - 2 * pad) / Math.max(bottom - top, 1));
  const place = (p: { x: number; y: number }) => ({
    x: width / 2 + (p.x - (left + right) / 2) * scale,
    y: height / 2 + (p.y - (top + bottom) / 2) * scale,
  });
  return turned.map(([from, to]) => {
    const a = place(from);
    const b = place(to);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  });
}
