import type { HoleShotCloud } from "./shot";
import type { AimRank, SurfaceMix } from "./round";
import {
  playServerOfflineMessage,
  roundButtonDisabled,
  roundButtonHint,
  type RoundActionState,
} from "./roundHints";

export const CLOUD_BUTTON_LABEL = "Dispersion cloud";
export const CLOUD_BUSY_LABEL = "Drawing cloud…";
export const GUIDE_BUTTON_LABEL = "Compare aims";
export const GUIDE_BUSY_LABEL = "Comparing aims…";

export const CLOUD_DRAW_DISCLAIMER = "These are draws, not a measured pattern.";

export type RoundBusyAction = "fire" | "cloud" | "guide";

export function cloudButtonLabel(busy: boolean, busyAction: RoundBusyAction | null): string {
  return busy && busyAction === "cloud" ? CLOUD_BUSY_LABEL : CLOUD_BUTTON_LABEL;
}

export function guideButtonLabel(busy: boolean, busyAction: RoundBusyAction | null): string {
  return busy && busyAction === "guide" ? GUIDE_BUSY_LABEL : GUIDE_BUTTON_LABEL;
}

export function shouldIgnoreCloudClick(state: RoundActionState): boolean {
  return roundButtonDisabled("cloud", state);
}

export function shouldIgnoreGuideClick(state: RoundActionState): boolean {
  return roundButtonDisabled("guide", state);
}

/** Shown when a handler runs while cloud or guide prerequisites are still missing. */
export function cloudGuideBlockedExplanation(state: RoundActionState, id: "cloud" | "guide"): string | null {
  return roundButtonHint(id, state);
}

export function cloudFailedOutcome(error: unknown): { cloudError: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { cloudError: message };
}

export function cloudServerOfflineOutcome(courseId: string): { cloudError: string } {
  return { cloudError: playServerOfflineMessage(courseId) };
}

export function guideFailedOutcome(error: unknown): { guideError: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { guideError: message };
}

export function guideServerOfflineOutcome(courseId: string): { guideError: string } {
  return { guideError: playServerOfflineMessage(courseId) };
}

export function formatCloudSummary(
  cloud: Pick<HoleShotCloud, "trajectory_count_completed" | "modes"> & { search_region?: string },
): string {
  const region = cloud.search_region?.trim() || "resting cloud";
  const modeCount = cloud.modes.length;
  const modePhrase =
    modeCount === 1
      ? "1 mode (50% / 90% disk per mode; clusters are not merged)."
      : `${modeCount} modes (50% / 90% disk per mode; clusters are not merged).`;
  return `Search region: ${region}. ${cloud.trajectory_count_completed} draws. ${modePhrase} ${CLOUD_DRAW_DISCLAIMER}`;
}

export function formatSurfaceMixNote(mix: SurfaceMix): string {
  const counts = Object.entries(mix.counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(", ");
  return `Rests ${counts}. Water and bunker raise search uncertainty (${mix.higher_search_uncertainty}).`;
}

export interface GuidePanelText {
  scoreDefinition: string;
  aimLines: string[];
}

export function formatGuidePanel(guide: { score_definition: string; aims: AimRank[] }): GuidePanelText {
  return {
    scoreDefinition: guide.score_definition,
    aimLines: guide.aims.map(
      (row) => `${row.aim_azimuth_deg_from_east.toFixed(1)}° score ${row.score.toFixed(2)}`,
    ),
  };
}
