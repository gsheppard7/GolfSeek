import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const viewerSrc = dirname(fileURLToPath(import.meta.url));
const appSource = readFileSync(join(viewerSrc, "App.tsx"), "utf-8");
const css = readFileSync(join(viewerSrc, "styles.css"), "utf-8");

function ruleBlock(selector: string): string {
  const re = new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`, "s");
  const match = css.match(re);
  if (!match) return "";
  return match[1];
}

describe("panel and map stacking (T97)", () => {
  it("wraps the terrain canvas in the map pane", () => {
    expect(appSource).toContain('className="map-pane"');
    expect(appSource).toContain("<TerrainView");
  });

  it("keeps pointer events on the map pane and the panel above the map", () => {
    const panel = ruleBlock(".panel");
    const mapPane = ruleBlock(".map-pane");
    const main = ruleBlock("main");

    expect(panel).toMatch(/z-index:\s*2/);
    expect(panel).toMatch(/isolation:\s*isolate/);
    expect(mapPane).toMatch(/pointer-events:\s*auto/);
    expect(main).toMatch(/pointer-events:\s*none/);
    expect(main).toMatch(/z-index:\s*1/);
  });

  it("scopes canvas sizing to the map pane", () => {
    expect(css).toContain(".map-pane canvas");
  });
});

describe("map main area and collapsible panel (T98)", () => {
  it("gives the map the flexible grid column on wide layouts", () => {
    const app = ruleBlock(".app");
    expect(app).toMatch(/grid-template-columns:[^;]*minmax\(0,\s*1fr\)/);
  });

  it("hides scrollable panel content without removing the map pane", () => {
    expect(css).toContain(".app--panel-collapsed");
    expect(css).toContain(".panel--collapsed .panel-body");
    expect(css).toContain(".panel-body");
    expect(appSource).toContain("panelCollapsed");
    expect(appSource).toContain('className="map-pane"');
  });
});

function narrowLayoutBlock(): string {
  const match = css.match(/@media \(max-width: 800px\)\s*\{([\s\S]*?)\n\}/);
  return match?.[1] ?? "";
}

describe("narrow layout map first (T107)", () => {
  it("orders the map above the panel and gives the map at least half the viewport", () => {
    const narrow = narrowLayoutBlock();
    expect(narrow.indexOf('"map"')).toBeGreaterThanOrEqual(0);
    expect(narrow.indexOf('"map"')).toBeLessThan(narrow.indexOf('"panel"'));
    expect(narrow).toMatch(/grid-template-rows:[^;]*minmax\(50vh,\s*1fr\)/);
  });

  it("keeps scrollable panel content below the map pane", () => {
    expect(css).toContain(".panel-body");
    const panelBody = ruleBlock(".panel-body");
    expect(panelBody).toMatch(/overflow:\s*auto/);
  });
});