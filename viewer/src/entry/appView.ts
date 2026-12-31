import type { HoleOverlaySelection } from "../features";
import type { LocalBoundsXZ } from "../roundCamera";
import type { AppMode } from "../shell/StatusDot";

/**
 * Which surface sits over the map: the landing view, the Play a Hole briefing or
 * the tools. Pure, so App only applies the result.
 */
export type AppView = { screen: "landing" } | { screen: "briefing"; hole: number | null } | { screen: "tools" };

export const LANDING: AppView = { screen: "landing" };

export type ViewAction = { type: "home" } | { type: "play" } | { type: "tool"; mode: AppMode };

export interface ViewChange {
  view: AppView;
  /** Tool mode to reset to. The landing and briefing sit on a cleared planner map. */
  mode: AppMode;
  /** Open the tool drawer, which starts collapsed on narrow screens. */
  openDrawer: boolean;
  /** Start the simulator from the stored tee when there is one. */
  fromTee: boolean;
}

/** Null when the action changes nothing, so a repeated tab press keeps its results. */
export function changeView(view: AppView, mode: AppMode, action: ViewAction): ViewChange | null {
  if (action.type === "home")
    return view.screen === "landing" ? null : { view: LANDING, mode: "plan", openDrawer: false, fromTee: false };
  if (action.type === "play")
    return { view: { screen: "briefing", hole: null }, mode: "plan", openDrawer: false, fromTee: false };
  const entering = view.screen !== "tools";
  if (!entering && mode === action.mode) return null;
  return {
    view: { screen: "tools" },
    mode: action.mode,
    openDrawer: entering,
    fromTee: entering && action.mode === "shot",
  };
}

/**
 * Every hole control goes through one selection path, and an open briefing follows it.
 * Showing all holes returns to the picker, because a briefing covers one hole.
 */
export function followHole(view: AppView, hole: HoleOverlaySelection): AppView {
  const next = hole === "all" ? null : hole;
  return view.screen === "briefing" && view.hole !== next ? { screen: "briefing", hole: next } : view;
}

/** Only overlays that belong to this view and this hole. A late reply for another hole is never drawn. */
export function visibleOverlays<Z extends { hole: number }, O extends { hole: number }>(
  view: AppView,
  mode: AppMode,
  hole: HoleOverlaySelection,
  overlays: { zones: Z | null; optimalZones: O | null },
): { zones: Z | null; optimalZones: O | null } {
  const briefing = view.screen === "briefing" && view.hole === hole;
  const planning = view.screen === "tools" && (mode === "oncourse" || mode === "plan" || mode === "shot");
  const { zones, optimalZones } = overlays;
  return {
    zones: briefing && zones?.hole === hole ? zones : null,
    optimalZones: (briefing || planning) && optimalZones?.hole === hole ? optimalZones : null,
  };
}

/** What Spot View shows: the latest briefing for the open hole. Null keeps it closed. */
export function spotBriefing<B extends { hole: number }>(open: boolean, view: AppView, latest: B | null): B | null {
  return open && view.screen === "briefing" && latest?.hole === view.hole ? latest : null;
}

/** Map clicks place balls and change plans only while a tool is open. */
export const mapClicksEdit = (view: AppView) => view.screen === "tools";

export const mapShortcutsActive = (view: AppView, modalOpen: boolean) => view.screen !== "landing" && !modalOpen;

export interface MapInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Narrow-screen map toolbar, in pixels, from styles.css. appView.test.ts checks these against it.
 * Top: shell padding, top bar, hole strip and two grid gaps (--shell-under).
 * Height: 44px touch target, plus 3px padding and a 1px border on each side.
 */
const NARROW_GAP = 8;
const NARROW_TOOLBAR_TOP = NARROW_GAP + 104 + 52 + NARROW_GAP * 2;
const NARROW_TOOLBAR_HEIGHT = 44 + (3 + 1) * 2;

/** Pixels of the map covered by floating controls. Mirrors the shell layout in styles.css. */
export function mapInsets(
  width: number,
  height: number,
  open: { view: AppView; drawer: boolean; developer: boolean },
): MapInsets {
  const briefing = open.view.screen === "briefing";
  const panel = briefing || (open.view.screen === "tools" && open.drawer);
  if (width <= 800)
    return {
      top: NARROW_TOOLBAR_TOP + NARROW_TOOLBAR_HEIGHT + NARROW_GAP,
      right: 8,
      bottom: panel ? height * (briefing ? 0.46 : 0.58) + 8 : 64,
      left: 8,
    };
  const drawer = Math.min(400, Math.max(336, width * 0.27));
  return { top: 140, right: panel ? drawer + 24 : 12, bottom: 12, left: open.developer ? 344 : 12 };
}

/** The top-down camera shows this many times the framed span: 2 × tan(42° / 2) × 1.8. */
const TOP_DOWN_MARGIN = 1.38;

/**
 * Widen and shift top-down framing bounds so the subject lands in the uncovered part
 * of the map. This moves the camera only. It never changes a position or distance.
 */
export function frameBounds(bounds: LocalBoundsXZ, width: number, height: number, insets: MapInsets): LocalBoundsXZ {
  const freeWidth = Math.max(80, width - insets.left - insets.right);
  const freeHeight = Math.max(80, height - insets.top - insets.bottom);
  const metersPerPixel = Math.max(
    (bounds.maxX - bounds.minX) / freeWidth,
    (bounds.maxZ - bounds.minZ) / freeHeight,
  );
  const shift = (metersPerPixel * TOP_DOWN_MARGIN) / 2;
  const x = (bounds.minX + bounds.maxX) / 2 - (insets.left - insets.right) * shift;
  const z = (bounds.minZ + bounds.maxZ) / 2 - (insets.top - insets.bottom) * shift;
  const halfX = (metersPerPixel * width) / 2;
  const halfZ = (metersPerPixel * height) / 2;
  return { ...bounds, minX: x - halfX, maxX: x + halfX, minZ: z - halfZ, maxZ: z + halfZ };
}

/** Simulated round only. Practice reads never call this or write to the server. */
export function scorePutts<T extends {
  shots: unknown[]; penalties: number; unfinished: boolean; putts: number | null; score: number | null;
}>(row: T, putts: number): T {
  if (row.unfinished || row.putts == null || !Number.isSafeInteger(putts) || putts < 1) return row;
  const score = row.shots.length + row.penalties + putts;
  return Number.isSafeInteger(score) ? { ...row, putts, score, enteredPutts: true } : row;
}

export function matchesPlayer(
  response: { course_id?: string; player_id?: string } | null, course: string, player: string,
) {
  return response?.course_id === course && response.player_id === player;
}

export function advanceToTee<T extends {elevation: number | null}>(
  next: {hole: number | null; tee: {easting: number; northing: number} | null} | null | undefined,
  sample: (east: number, north: number) => T | null,
  select: (hole: number) => void,
  place: (start: T) => void,
) {
  if (!next?.hole || !next.tee) return false;
  const start = sample(next.tee.easting, next.tee.northing);
  if (start?.elevation == null) return false;
  select(next.hole);
  place(start);
  return true;
}
