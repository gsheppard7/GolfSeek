import { roundButtonDisabled, type RoundActionState } from "./roundHints";
import type { PlayedShot } from "./round";
import { buildShotPathPoints, localGroundYOffset } from "./shot";
import type { Manifest } from "./geo";
import type { ParsedFeaturePolygon } from "./features";
import { northUpObliqueOffset } from "./orbitHeading";

export interface OrbitCourseFrame {
  target: { x: number; y: number; z: number };
  position: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
}

/** Axis-aligned extent in the local east–south plane (meters). */
export interface LocalBoundsXZ {
  groundY?:number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Analysis-grid extent in the local east–south plane (meters), centered on the mesh. */
export function courseBoundsCenter(manifest: Manifest): { x: number; z: number } {
  const spacing = manifest.spacing_m.x_east;
  const extentX = Math.max(spacing, (manifest.width - 1) * spacing);
  const extentZ = Math.max(spacing, (manifest.height - 1) * spacing);
  return { x: extentX / 2, z: extentZ / 2 };
}

function orbitFrameFromSpan(
  cx: number,
  cz: number,
  extentX: number,
  extentZ: number,
  topDown: boolean,
  options?: { fovDeg?: number; margin?: number },
): OrbitCourseFrame {
  const span = Math.max(extentX, extentZ);
  const margin = options?.margin ?? 1.15;
  const fovDeg = options?.fovDeg ?? 42;
  const fovRad = (fovDeg * Math.PI) / 180;
  const minDistance = (span * margin) / (2 * Math.tan(fovRad / 2));
  const minHeightAboveTarget = 400;

  if (topDown) {
    const height = Math.max(span * margin, minHeightAboveTarget);
    return {
      target: { x: cx, y: 0, z: cz },
      position: { x: cx, y: height, z: cz },
      up: { x: 0, y: 0, z: -1 },
    };
  }

  const height = Math.max(minDistance * 0.55, minHeightAboveTarget);
  const pullBack = Math.max(minDistance * 0.85, cz * 0.85);
  const { east, south } = northUpObliqueOffset(pullBack);
  return {
    target: { x: cx, y: 0, z: cz },
    position: { x: cx + east, y: height, z: cz + south },
    up: { x: 0, y: 1, z: 0 },
  };
}

/**
 * Default orbit pose that frames the full published grid. Uses manifest dimensions only
 * (not Sand Ridge constants). Camera Y stays above the unexaggerated ground plane.
 */
export function courseOrbitFrame(
  manifest: Manifest,
  topDown: boolean,
  options?: { fovDeg?: number; margin?: number },
): OrbitCourseFrame {
  const { x: cx, z: cz } = courseBoundsCenter(manifest);
  const spacing = manifest.spacing_m.x_east;
  const extentX = Math.max(spacing, (manifest.width - 1) * spacing);
  const extentZ = Math.max(spacing, (manifest.height - 1) * spacing);
  return orbitFrameFromSpan(cx, cz, extentX, extentZ, topDown, options);
}

/** Union bounds of draped polygon vertices in local X east / Z south. */
export function boundsFromSurfacePolygons(polygons: ParsedFeaturePolygon[]): LocalBoundsXZ | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let any = false;
  for (const polygon of polygons) {
    const rings = [polygon.rings.outer, ...polygon.rings.holes];
    for (const ring of rings) {
      for (const point of ring) {
        any = true;
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.y);
        maxZ = Math.max(maxZ, point.y);
      }
    }
  }
  if (!any || !Number.isFinite(minX)) return null;
  return { minX, maxX, minZ, maxZ };
}

/** Orbit pose that frames the given polygon bounds with margin. Does not use mesh origin alone. */
export function holeOrbitFrame(
  bounds: LocalBoundsXZ,
  topDown: boolean,
  options?: { fovDeg?: number; margin?: number },
): OrbitCourseFrame {
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const pad = options?.margin ?? 1.25;
  const rawX = Math.max(1, bounds.maxX - bounds.minX);
  const rawZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const extentX = rawX * pad;
  const extentZ = rawZ * pad;
  return orbitFrameFromSpan(cx, cz, extentX, extentZ, topDown, options);
}

export function formatHoleNotOnMapNote(hole: number): string {
  return `Hole ${hole} is not on the map — no playing polygons for this hole. The camera was not moved.`;
}

/** Standing eye height above the 1 m analysis grid (not the exaggerated render mesh). */
export const EYE_HEIGHT_M = 1.7;

export type CameraView =
  | { mode: "orbit" }
  | {
      mode: "eye";
      x: number;
      z: number;
      groundY: number;
      aimDegFromEast: number;
      targetX?: number;
      targetZ?: number;
      targetY?: number;
      pinX?: number;
      pinZ?: number;
      pinY?: number;
      label?: string;
      clubLabel?: string;
      aimText?: string;
      distanceYd?: number;
      eyeHeightM?: number;
      snapSeq?: number;
    }
  | { mode: "isometric"; x: number; z: number }
  | { mode: "replay"; points: { x: number; y: number; z: number }[] };

export type CameraAction =
  | { type: "orbit" }
  | {
      type: "eye";
      x: number;
      z: number;
      groundY: number;
      aimDegFromEast: number;
      targetX?: number;
      targetZ?: number;
      targetY?: number;
      pinX?: number;
      pinZ?: number;
      pinY?: number;
      label?: string;
      clubLabel?: string;
      aimText?: string;
      distanceYd?: number;
      eyeHeightM?: number;
      snapSeq?: number;
    }
  | { type: "isometric"; x: number; z: number }
  | { type: "replay"; points: { x: number; y: number; z: number }[] };

export type CameraCommandResult = {
  view: CameraView;
  /** True when leaving eye or replay for orbit; false when already orbiting. */
  leftNonOrbitMode: boolean;
};

/** Applies a camera action without reframing orbit — intentional frames use `orbitFrameSeq` in the app. */
export function reduceCameraCommand(current: CameraView, action: CameraAction): CameraCommandResult {
  switch (action.type) {
    case "orbit":
      if (current.mode === "orbit") {
        return { view: current, leftNonOrbitMode: false };
      }
      return { view: { mode: "orbit" }, leftNonOrbitMode: true };
    case "eye":
      return {
        view: {
          mode: "eye",
          x: action.x,
          z: action.z,
          groundY: action.groundY,
          aimDegFromEast: action.aimDegFromEast,
          ...(action.targetX != null ? { targetX: action.targetX } : {}),
          ...(action.targetZ != null ? { targetZ: action.targetZ } : {}),
          ...(action.targetY != null ? { targetY: action.targetY } : {}),
          ...(action.pinX != null ? { pinX: action.pinX } : {}),
          ...(action.pinZ != null ? { pinZ: action.pinZ } : {}),
          ...(action.pinY != null ? { pinY: action.pinY } : {}),
          ...(action.label ? { label: action.label } : {}),
          ...(action.clubLabel ? { clubLabel: action.clubLabel } : {}),
          ...(action.aimText ? { aimText: action.aimText } : {}),
          ...(action.distanceYd != null ? { distanceYd: action.distanceYd } : {}),
          ...(action.eyeHeightM != null ? { eyeHeightM: action.eyeHeightM } : {}),
          ...(action.snapSeq != null ? { snapSeq: action.snapSeq } : {}),
        },
        leftNonOrbitMode: false,
      };
    case "replay":
      return { view: { mode: "replay", points: action.points }, leftNonOrbitMode: false };
    case "isometric":
      return { view: { mode: "isometric", x: action.x, z: action.z }, leftNonOrbitMode: false };
    default:
      return { view: current, leftNonOrbitMode: false };
  }
}

export function reduceCameraView(_current: CameraView, action: CameraAction): CameraView {
  return reduceCameraCommand(_current, action).view;
}

export function shouldIgnoreEyeClick(state: RoundActionState): boolean {
  return roundButtonDisabled("eye", state);
}

export function shouldIgnoreReplayClick(state: RoundActionState): boolean {
  return roundButtonDisabled("replay", state);
}

export function eyeWorldY(groundY: number): number {
  return groundY + EYE_HEIGHT_M;
}

/** Look target a short distance along aim at roughly chest height above the grid. */
export function eyeLookPoint(
  x: number,
  z: number,
  groundY: number,
  aimDegFromEast: number,
  distanceM = 40,
): { x: number; y: number; z: number } {
  const aim = (aimDegFromEast * Math.PI) / 180;
  return {
    x: x + Math.cos(aim) * distanceM,
    y: groundY + 1.2,
    z: z + Math.sin(aim) * distanceM,
  };
}

export interface ReplayCameraPose {
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
}

/** progress is 0–1 along the tracer polyline; wraps for looping preview in the viewer. */
export function replayCameraPose(
  points: { x: number; y: number; z: number }[],
  progress: number,
): ReplayCameraPose | null {
  if (points.length < 2) return null;
  const wrapped = progress % 1;
  const cursor = wrapped * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(cursor));
  const t = cursor - index;
  const a = points[index];
  const b = points[index + 1];
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const z = a.z + (b.z - a.z) * t;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  return {
    position: { x: x - (dx / length) * 8, y: y + 4, z: z - (dz / length) * 8 },
    lookAt: { x, y: y + 1, z },
  };
}

export function buildReplayCameraPoints(
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  shot: PlayedShot,
): { x: number; y: number; z: number }[] {
  return buildShotPathPoints(shot).map((point) => ({
    x: point.x,
    y: localGroundYOffset(manifest, elevation, mask, point.x, point.z),
    z: point.z,
  }));
}

/** Short panel copy so camera mode changes are obvious after Orbit camera. */
export function formatCameraModeNote(view: CameraView): string {
  switch (view.mode) {
    case "orbit":
      return "Orbit camera — whole course view. Use the pad to pan, zoom, and rotate.";
    case "eye":
      return "Behind the ball. The camera sits at eye height on the analysis grid, not the exaggerated picture.";
    case "isometric":
      return "Isometric view of the selected hole.";
    case "replay":
      return "Replay tracer — camera follows the last fired shot path.";
    default:
      return "Orbit camera — whole course view. Use the pad to pan, zoom, and rotate.";
  }
}