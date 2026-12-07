export const ROUND_LAST_ACTION_ID = "round-last-action";

import type { StoredTeeOverridePart } from "./roundTeeShot";

export type RoundLastAction =
  | { kind: "fired" }
  | { kind: "dropped" }
  | { kind: "server_unavailable" }
  | { kind: "click_outside_grid" }
  | { kind: "stored_tee_loaded" }
  | { kind: "stored_tee_override"; part: StoredTeeOverridePart }
  | { kind: "camera_changed"; detail: CameraLastActionDetail };

export type CameraLastActionDetail =
  | "orbit"
  | "eye"
  | "replay"
  | "reset_view"
  | "top_down"
  | "oblique"
  | "north_up"
  | "keyboard"
  | "hole_frame";

export function formatRoundLastActionLine(action: RoundLastAction | null): string | null {
  if (!action) return null;
  switch (action.kind) {
    case "fired":
      return "Last action: simulated shot fired. Launch is still an assumption, not a measured result.";
    case "dropped":
      return "Last action: ball dropped at the clicked point (not a physics result).";
    case "server_unavailable":
      return "Last action: shot simulation is offline.";
    case "click_outside_grid":
      return "Last action: click missed the course — outside the analysis grid, so nothing changed.";
    case "stored_tee_loaded":
      return "Last action: stored tee shot copied to the round (start and aim). Shot was not fired.";
    case "stored_tee_override":
      return formatStoredTeeOverrideLine(action.part);
    case "camera_changed":
      return formatCameraChangedLine(action.detail);
    default:
      return null;
  }
}

export function formatStoredTeeOverrideLine(part: StoredTeeOverridePart): string {
  switch (part) {
    case "start":
      return "Last action: override — terrain click replaced the stored tee start.";
    case "aim":
      return "Last action: override — terrain click replaced the stored tee aim.";
    case "both":
      return "Last action: override — terrain click replaced the stored tee start and aim.";
    default:
      return "Last action: override — terrain click replaced the stored tee shot.";
  }
}

function formatCameraChangedLine(detail: CameraLastActionDetail): string {
  switch (detail) {
    case "orbit":
      return "Last action: camera set to orbit view.";
    case "eye":
      return "Last action: camera at eye height along your aim.";
    case "replay":
      return "Last action: camera replaying the last simulated shot path.";
    case "reset_view":
      return "Last action: camera reset to frame the course.";
    case "top_down":
      return "Last action: camera switched to top-down view.";
    case "oblique":
      return "Last action: camera switched to oblique view.";
    case "north_up":
      return "Last action: map heading reset to north.";
    case "keyboard":
      return "Last action: camera panned or zoomed from the keyboard.";
    case "hole_frame":
      return "Last action: camera framed the selected hole.";
    default:
      return "Last action: camera view changed.";
  }
}