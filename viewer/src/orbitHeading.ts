/**
 * Orbit map heading in the local east–south frame (north is −Z).
 * 0° means north points toward the top of the screen for the default north-up poses.
 */

/** Unit direction from target to default oblique north-up camera offset (slight east, mostly south). */
const CANON_OBLIQUE_EAST = 0.15;
const CANON_OBLIQUE_SOUTH = 0.85;
const CANON_OBLIQUE_LEN = Math.hypot(CANON_OBLIQUE_EAST, CANON_OBLIQUE_SOUTH);
const CANON_OBLIQUE_ANGLE = Math.atan2(CANON_OBLIQUE_EAST, CANON_OBLIQUE_SOUTH);

/** Horizontal offset from target to a north-up oblique camera at the given ground distance. */
export function northUpObliqueOffset(horizontalDistance: number): { east: number; south: number } {
  const scale = horizontalDistance / CANON_OBLIQUE_LEN;
  return { east: CANON_OBLIQUE_EAST * scale, south: CANON_OBLIQUE_SOUTH * scale };
}

function normalizeHeadingDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Clockwise degrees from north for the current orbit camera.
 * In top-down mode, heading is rotation around vertical above the target.
 * In oblique mode, heading compares the horizontal offset direction to the default north-up bearing.
 */
export function orbitHeadingDegFromNorth(
  targetX: number,
  targetZ: number,
  cameraX: number,
  cameraZ: number,
  topDown: boolean,
): number {
  const dx = cameraX - targetX;
  const dz = cameraZ - targetZ;
  const horiz = Math.hypot(dx, dz);
  if (topDown) {
    if (horiz < 1e-6) return 0;
    const angleFromSouth = Math.atan2(dx, dz);
    return normalizeHeadingDeg((angleFromSouth * 180) / Math.PI);
  }
  if (horiz < 1e-6) return 0;
  const angleFromSouth = Math.atan2(dx, dz);
  const delta = angleFromSouth - CANON_OBLIQUE_ANGLE;
  return normalizeHeadingDeg((delta * 180) / Math.PI);
}

export interface NorthUpOrbitPose {
  position: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
}

/**
 * Repositions the camera to the north-up bearing while keeping the orbit target and
 * horizontal distance / height above the target.
 */
export function northUpOrbitPose(
  targetX: number,
  targetY: number,
  targetZ: number,
  cameraX: number,
  cameraY: number,
  cameraZ: number,
  topDown: boolean,
): NorthUpOrbitPose {
  const dx = cameraX - targetX;
  const dy = cameraY - targetY;
  const dz = cameraZ - targetZ;
  const horiz = Math.hypot(dx, dz);

  if (topDown) {
    const height = Math.abs(dy) > 1e-6 ? Math.abs(dy) : horiz || 400;
    return {
      position: { x: targetX, y: targetY + height, z: targetZ },
      up: { x: 0, y: 0, z: -1 },
    };
  }

  const height = Math.hypot(horiz, dy);
  const span = height > 1e-6 ? height : 400;
  const pull = horiz > 1e-6 ? horiz : span * CANON_OBLIQUE_SOUTH;
  const { east, south } = northUpObliqueOffset(pull);
  return {
    position: { x: targetX + east, y: targetY + dy, z: targetZ + south },
    up: { x: 0, y: 1, z: 0 },
  };
}

export function formatCompassLabel(headingDeg: number): string {
  return `N · ${Math.round(headingDeg)}°`;
}