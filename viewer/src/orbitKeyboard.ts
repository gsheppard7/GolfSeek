import { clampOrbitPanTarget } from "./orbitClamp";
import type { LocalBoundsXZ } from "./roundCamera";

export const MAP_KEYBOARD_SHORTCUTS_NOTE =
  "Map keys: arrow keys pan, − / = zoom, R reset view, Esc orbit camera. Ignored while typing in a field.";

/** Meters to move the orbit target per arrow keypress. */
export const ORBIT_KEYBOARD_PAN_STEP_M = 48;

/** Multiplicative dolly step per − or = keypress. */
export const ORBIT_KEYBOARD_ZOOM_RATIO = 0.88;

export type OrbitKeyboardCommand =
  | { type: "pan"; deltaEastM: number; deltaSouthM: number }
  | { type: "zoom"; direction: "in" | "out"; ratio?: number }
  | { type: "rotate"; direction: "left" | "right" }
  | { type: "resetView" }
  | { type: "orbit" };

export type MapKeyboardEffect = OrbitKeyboardCommand | { type: "none" };

const BLOCKED_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

/** Keyboard shortcuts are disabled while a form control owns focus. */
export function isMapKeyboardBlocked(activeElement: Element | null | undefined): boolean {
  if (!activeElement || typeof activeElement !== "object") return false;
  const tag = "tagName" in activeElement ? String(activeElement.tagName).toUpperCase() : "";
  if (BLOCKED_TAGS.has(tag)) return true;
  if ("isContentEditable" in activeElement && Boolean((activeElement as HTMLElement).isContentEditable)) {
    return true;
  }
  return false;
}

export function orbitKeyboardCommand(key: string): OrbitKeyboardCommand | null {
  switch (key) {
    case "ArrowUp":
      return { type: "pan", deltaEastM: 0, deltaSouthM: -ORBIT_KEYBOARD_PAN_STEP_M };
    case "ArrowDown":
      return { type: "pan", deltaEastM: 0, deltaSouthM: ORBIT_KEYBOARD_PAN_STEP_M };
    case "ArrowLeft":
      return { type: "pan", deltaEastM: -ORBIT_KEYBOARD_PAN_STEP_M, deltaSouthM: 0 };
    case "ArrowRight":
      return { type: "pan", deltaEastM: ORBIT_KEYBOARD_PAN_STEP_M, deltaSouthM: 0 };
    case "-":
    case "_":
      return { type: "zoom", direction: "out" };
    case "=":
    case "+":
      return { type: "zoom", direction: "in" };
    case "r":
    case "R":
      return { type: "resetView" };
    case "Escape":
      return { type: "orbit" };
    default:
      return null;
  }
}

/** Resolves a keypress to a map action, or none when focus is in a field or the key is unrecognized. */
export function mapKeyboardEffect(key: string, activeElement: Element | null | undefined): MapKeyboardEffect {
  if (isMapKeyboardBlocked(activeElement)) return { type: "none" };
  return orbitKeyboardCommand(key) ?? { type: "none" };
}

export function applyOrbitPanNudge(
  targetX: number,
  targetZ: number,
  cameraX: number,
  cameraZ: number,
  deltaEastM: number,
  deltaSouthM: number,
  bounds: LocalBoundsXZ,
): {
  targetX: number;
  targetZ: number;
  cameraX: number;
  cameraZ: number;
} {
  const nextTargetX = targetX + deltaEastM;
  const nextTargetZ = targetZ + deltaSouthM;
  const clamped = clampOrbitPanTarget(nextTargetX, nextTargetZ, bounds);
  const dx = clamped.x - targetX;
  const dz = clamped.z - targetZ;
  return {
    targetX: clamped.x,
    targetZ: clamped.z,
    cameraX: cameraX + dx,
    cameraZ: cameraZ + dz,
  };
}

export function applyOrbitZoomDolly(
  targetX: number,
  targetY: number,
  targetZ: number,
  cameraX: number,
  cameraY: number,
  cameraZ: number,
  direction: "in" | "out",
  limits: { minDistance: number; maxDistance: number },
  ratio = ORBIT_KEYBOARD_ZOOM_RATIO,
): { cameraX: number; cameraY: number; cameraZ: number } {
  const dx = cameraX - targetX;
  const dy = cameraY - targetY;
  const dz = cameraZ - targetZ;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return { cameraX, cameraY, cameraZ };
  const step = direction === "in" ? ratio : 1 / ratio;
  let nextDist = dist * step;
  nextDist = Math.min(Math.max(nextDist, limits.minDistance), limits.maxDistance);
  const scale = nextDist / dist;
  return {
    cameraX: targetX + dx * scale,
    cameraY: targetY + dy * scale,
    cameraZ: targetZ + dz * scale,
  };
}