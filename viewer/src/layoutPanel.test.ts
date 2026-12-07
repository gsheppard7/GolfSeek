import { describe, expect, it } from "vitest";
import {
  appLayoutClassName,
  panelAsideClassName,
  togglePanelCollapsed,
} from "./layoutPanel";

describe("panel collapsed flag (T98)", () => {
  it("toggles the collapsed state", () => {
    expect(togglePanelCollapsed(false)).toBe(true);
    expect(togglePanelCollapsed(true)).toBe(false);
  });

  it("marks the app and panel when collapsed", () => {
    expect(appLayoutClassName(false)).toBe("app");
    expect(appLayoutClassName(true)).toBe("app app--panel-collapsed");
    expect(panelAsideClassName(false)).toBe("panel");
    expect(panelAsideClassName(true)).toBe("panel panel--collapsed");
  });
});