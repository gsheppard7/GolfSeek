import type { HoleShotCloud } from "./shot";

export interface FinderResult {
  key: string;
  cloud?: HoleShotCloud;
  note?: string;
  error?: string;
}

/** Ignore a late response if the course, launch or observations have changed. */
export function finderView(key: string, result: FinderResult | null) {
  const current = result?.key === key ? result : null;
  const response = current?.cloud;
  const cloud = response && response.trajectory_count_completed > 0 ? response : null;
  return {
    keepAim: current != null,
    note: current?.note ?? response?.uncertainty ?? response?.note ?? null,
    error: current?.error ?? null,
    layers: { holeShot: null, holeShotCloud: cloud, storedTeeShot: null, roundShots: [] },
    drawer: { shot: null, cloud, comparisons: [] },
  };
}
