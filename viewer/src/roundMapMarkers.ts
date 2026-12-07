import { metersToYards, type Manifest, type Sample } from "./geo";
import { localGroundYOffset } from "./shot";

const MARKER_LIFT_M = 0.65;
const LABEL_LIFT_M = 1.1;

export interface RoundMapMarkerPoint {
  /** Local east from the analysis grid, not the render mesh vertex. */
  xEast: number;
  /** Local south from the analysis grid. */
  zSouth: number;
  /** Height above base elevation inside the exaggerated terrain group (Y is scaled by exaggeration). */
  groundY: number;
}

export interface RoundMapMarkerLayout {
  start: RoundMapMarkerPoint | null;
  aim: RoundMapMarkerPoint | null;
  line: [number, number, number][] | null;
  distanceLabel: { position: [number, number, number]; text: string } | null;
}

function markerPoint(
  sample: Sample,
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
  liftM: number,
): RoundMapMarkerPoint {
  return {
    xEast: sample.xEast,
    zSouth: sample.zSouth,
    groundY: localGroundYOffset(manifest, elevation, mask, sample.xEast, sample.zSouth) + liftM,
  };
}

export function formatRoundMapDistanceLabel(distanceM: number): string {
  return `${metersToYards(distanceM).toFixed(0)} yd`;
}

/** World Y when the terrain group applies vertical exaggeration; horizontal coords stay on the grid. */
export function roundMapMarkerWorldY(groundY: number, exaggeration: number): number {
  return groundY * exaggeration;
}

export function buildRoundMapMarkerLayout(
  start: Sample | null,
  aim: Sample | null,
  distanceM: number | null,
  manifest: Manifest,
  elevation: Float32Array,
  mask: Uint8Array,
): RoundMapMarkerLayout {
  if (start === null) {
    return { start: null, aim: null, line: null, distanceLabel: null };
  }
  const startPoint = markerPoint(start, manifest, elevation, mask, MARKER_LIFT_M);
  if (aim === null) {
    return { start: startPoint, aim: null, line: null, distanceLabel: null };
  }
  const aimPoint = markerPoint(aim, manifest, elevation, mask, MARKER_LIFT_M);
  const line: [number, number, number][] = [
    [startPoint.xEast, startPoint.groundY, startPoint.zSouth],
    [aimPoint.xEast, aimPoint.groundY, aimPoint.zSouth],
  ];
  const distanceLabel =
    distanceM != null && Number.isFinite(distanceM)
      ? {
          position: [
            (startPoint.xEast + aimPoint.xEast) / 2,
            (startPoint.groundY + aimPoint.groundY) / 2 + LABEL_LIFT_M,
            (startPoint.zSouth + aimPoint.zSouth) / 2,
          ] as [number, number, number],
          text: formatRoundMapDistanceLabel(distanceM),
        }
      : null;
  return { start: startPoint, aim: aimPoint, line, distanceLabel };
}