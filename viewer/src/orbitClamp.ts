import type { Manifest } from "./geo";
import { courseOrbitFrame, type LocalBoundsXZ } from "./roundCamera";

/** Analysis-grid extent in local east / south meters (mesh corners at 0 … extent). */
export function analysisGridBoundsXZ(manifest: Manifest): LocalBoundsXZ {
  const spacing = manifest.spacing_m.x_east;
  const extentX = Math.max(spacing, (manifest.width - 1) * spacing);
  const extentZ = Math.max(spacing, (manifest.height - 1) * spacing);
  return { minX: 0, minZ: 0, maxX: extentX, maxZ: extentZ };
}

/** Keeps the orbit target on the published grid; caller passes bounds from the manifest. */
export function clampOrbitPanTarget(
  targetX: number,
  targetZ: number,
  bounds: LocalBoundsXZ,
): { x: number; z: number } {
  return {
    x: Math.min(Math.max(targetX, bounds.minX), bounds.maxX),
    z: Math.min(Math.max(targetZ, bounds.minZ), bounds.maxZ),
  };
}

function perspectiveOrbitDistance(manifest: Manifest, options?: { fovDeg?: number; margin?: number }): number {
  const frame = courseOrbitFrame(manifest, false, options);
  const dx = frame.position.x - frame.target.x;
  const dy = frame.position.y - frame.target.y;
  const dz = frame.position.z - frame.target.z;
  return Math.hypot(dx, dy, dz);
}

/**
 * Wheel zoom stops slightly outside the mesh (min) and before the course leaves view (max).
 * Derived from manifest extent and the same whole-course frame as reset view.
 */
export function orbitZoomLimits(
  manifest: Manifest,
  options?: { fovDeg?: number; margin?: number },
): { minDistance: number; maxDistance: number } {
  const spacing = manifest.spacing_m.x_east;
  const maxDistance = perspectiveOrbitDistance(manifest, options);
  const minDistance = Math.max(spacing * 4, manifest.render_spacing_m * 3, 12);
  return {
    minDistance,
    maxDistance: Math.max(maxDistance, minDistance * 2),
  };
}