import type { Manifest, Sample } from "./geo";

export interface RoundClickState {
  start: Sample | null;
  aim: Sample | null;
}

export interface RoundTerrainClickResult {
  state: RoundClickState;
  /** True when the sample is outside the analysis grid or has no valid elevation */
  outsideGrid: boolean;
}

/** Terrain clicks use pixel indices and a valid bilinear elevation, not the coarser render mesh. */
export function sampleInsideAnalysisGrid(manifest: Manifest, sample: Sample): boolean {
  const { col, row } = sample;
  if (col < 0 || row < 0 || col > manifest.width - 1 || row > manifest.height - 1) {
    return false;
  }
  return sample.elevation != null;
}

export function reduceRoundTerrainClick(
  state: RoundClickState,
  sample: Sample,
  manifest: Manifest,
): RoundTerrainClickResult {
  if (!sampleInsideAnalysisGrid(manifest, sample)) {
    return { state, outsideGrid: true };
  }
  if (state.start === null) {
    return { state: { start: sample, aim: null }, outsideGrid: false };
  }
  return { state: { start: state.start, aim: sample }, outsideGrid: false };
}

/** Panel buttons override the last terrain click for start or aim. */
export function reduceRoundClickSetStart(
  state: RoundClickState,
  sample: Sample,
  manifest: Manifest,
): RoundTerrainClickResult {
  if (!sampleInsideAnalysisGrid(manifest, sample)) {
    return { state, outsideGrid: true };
  }
  return { state: { ...state, start: sample }, outsideGrid: false };
}

export function reduceRoundClickSetAim(
  state: RoundClickState,
  sample: Sample,
  manifest: Manifest,
): RoundTerrainClickResult {
  if (!sampleInsideAnalysisGrid(manifest, sample)) {
    return { state, outsideGrid: true };
  }
  return { state: { ...state, aim: sample }, outsideGrid: false };
}