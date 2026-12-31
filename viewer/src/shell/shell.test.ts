import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HoleShotResult } from "../shot";
import { DevPanel } from "./DevPanel";
import { HoleRail } from "./HoleRail";
import { MapNav } from "./MapNav";
import { ResultsDrawer, ShellDrawer } from "./ResultsDrawer";
import { TopBar } from "./TopBar";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf-8");

type Props = Record<string, unknown> & { children?: ReactNode };

/** Every element in a hookless component's output, so handlers can be called without a DOM. */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function click(node: ReactNode, match: (props: Props) => boolean) {
  const found = elements(node).filter((item) => item.type === "button" && match(item.props));
  expect(found).toHaveLength(1);
  (found[0].props.onClick as () => void)();
}

function topBar(overrides: Partial<ComponentProps<typeof TopBar>> = {}): ComponentProps<typeof TopBar> {
  return {
    courseName: "Test course",
    holeLabel: "Hole 6 · par 4",
    teeSetId: "a",
    teeSets: [{ id: "a", name: "Tee A" }],
    onTeeSet: vi.fn(),
    mode: "plan",
    onMode: vi.fn(),
    playerName: "Test golfer",
    driverCarryYd: 249.6,
    onOpenProfiles: vi.fn(),
    status: "online",
    developer: false,
    onDeveloper: vi.fn(),
    ...overrides,
  };
}

describe("TopBar", () => {
  it("marks the active tool and switches to the other one", () => {
    const props = topBar();
    const html = renderToStaticMarkup(createElement(TopBar, props));
    expect(html).toContain('<button type="button" aria-pressed="false">Caddie</button>');
    expect(html).toContain('<button type="button" aria-pressed="true">Hole Planner</button>');
    expect(html).toContain('<button type="button" aria-pressed="false">Shot Simulator</button>');
    click(TopBar(props), (item) => item.children === "Shot Simulator");
    expect(props.onMode).toHaveBeenCalledWith("shot");
    click(TopBar(props), (item) => item.children === "Caddie");
    expect(props.onMode).toHaveBeenCalledWith("oncourse");
  });

  it("makes the brand a button only when there is a home to open", () => {
    const onHome = vi.fn();
    click(TopBar(topBar({ onHome })), (item) => item.className === "topbar__brand");
    expect(onHome).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(createElement(TopBar, topBar()))).toContain('<div class="topbar__brand">');
  });

  it("shows the golfer, tee and status, and leaves course loading to developer tools", () => {
    const html = renderToStaticMarkup(createElement(TopBar, topBar({ developer: true })));
    expect(html).toContain("Test golfer");
    expect(html).toContain("250 yd");
    expect(html).toContain("Tee A");
    expect(html).toContain("Simulation ready");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("legacy");
  });

  it("toggles developer tools", () => {
    const props = topBar();
    click(TopBar(props), (item) => item["aria-label"] === "Developer tools");
    expect(props.onDeveloper).toHaveBeenCalledOnce();
  });
});

describe("DevPanel", () => {
  it("holds course loading and the legacy modes", () => {
    const html = renderToStaticMarkup(
      createElement(DevPanel, {
        courseId: "test",
        courseDraft: "test",
        onCourseDraft: vi.fn(),
        onLoadCourse: vi.fn(),
        mode: "finder",
        onMode: vi.fn(),
        manifest: undefined,
        sample: null,
        featuresSource: null,
        modelNote: null,
      }),
    );
    expect(html).toContain("<form");
    expect(html).toContain("Ball Finder (legacy)");
  });
});

describe("HoleRail", () => {
  const holes = [
    { hole: 1, name: "One", par: 4, yards: { a: 401 } },
    { hole: 2, name: "Two", par: 0, yards: {} },
  ];
  const html = renderToStaticMarkup(
    createElement(HoleRail, { holes, teeSetId: "a", selected: 1, mapped: new Set([1]), onSelect: vi.fn() }),
  );

  it("marks the selected hole with its par and yards", () => {
    expect(html).toContain('class="hole-rail__button is-selected" aria-pressed="true" title="Hole 1 · Par 4 · 401 yd"');
  });

  it("tells unmapped holes apart and does not invent a par", () => {
    expect(html).toContain('class="hole-rail__button is-unmapped" aria-pressed="false" title="Hole 2 · not mapped"');
    expect(html).not.toContain("Par 0");
  });

  it("names the step buttons and stops at the first hole", () => {
    expect(html).toMatch(/aria-label="Previous hole"[^>]*disabled=""/);
    expect(html).not.toMatch(/aria-label="Next hole"[^>]*disabled=""/);
  });
});

describe("MapNav", () => {
  it("names every icon control and sends its command", () => {
    const onNudge = vi.fn();
    const html = renderToStaticMarkup(createElement(MapNav, { onNudge }));
    expect(html.match(/<button/g)).toHaveLength(8);
    expect(html.match(/<button[^>]*aria-label="/g)).toHaveLength(8);
    click(MapNav({ onNudge }), (item) => item["aria-label"] === "Zoom in");
    expect(onNudge).toHaveBeenCalledWith({ type: "zoom", direction: "in", ratio: 0.7 });
  });
});

describe("drawers", () => {
  function drawer(collapsed: boolean, onToggle = vi.fn()): ComponentProps<typeof ShellDrawer> {
    return {
      id: "body",
      className: "mode-drawer",
      name: "Tools",
      title: "Hole Planner",
      notice: "Server offline",
      collapsed,
      onToggle,
      children: "Planner result",
    };
  }

  it("hides the collapsed body but keeps it mounted", () => {
    const html = renderToStaticMarkup(createElement(ShellDrawer, drawer(true)));
    expect(html).toContain("is-collapsed");
    expect(html).toContain('aria-expanded="false" aria-controls="body"');
    expect(html).toMatch(/<div id="body"[^>]*hidden=""[^>]*>Planner result<\/div>/);
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none !important/);
  });

  it("keeps the reopen control and notices visible while collapsed", () => {
    const onToggle = vi.fn();
    const html = renderToStaticMarkup(createElement(ShellDrawer, drawer(true)));
    expect(html.indexOf("Server offline")).toBeGreaterThan(-1);
    expect(html.indexOf("Server offline")).toBeLessThan(html.indexOf('id="body"'));
    click(ShellDrawer(drawer(true, onToggle)), (item) => item["aria-controls"] === "body");
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("shows the body when open", () => {
    const html = renderToStaticMarkup(createElement(ShellDrawer, drawer(false)));
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain(" hidden=");
  });

  const shot: HoleShotResult = {
    note: "test only",
    hole: 1,
    launch_assumptions: { speed_m_s: 45, launch_angle_deg: 12, aim_azimuth_deg_from_east: 0 },
    start: { local_x_m: 0, local_z_m: 0, easting: 0, northing: 0 } as HoleShotResult["start"],
    first_contact: { local_x_m: 0, local_z_m: 0 } as HoleShotResult["first_contact"],
    rest: { local_x_m: 0, local_z_m: 0, easting: 0, northing: 0, surface_class: "fairway" } as HoleShotResult["rest"],
    carry_m: 91.44,
  };
  const results = { cloud: null, comparisons: [], busy: false, onToggle: vi.fn() };

  it("keeps the carry readable on the collapsed results handle", () => {
    const closed = renderToStaticMarkup(createElement(ResultsDrawer, { ...results, shot, collapsed: true }));
    expect(closed).toContain('<span class="shell-drawer__meta">100 yd</span>');
    expect(closed).toContain(' hidden=""');
    const open = renderToStaticMarkup(createElement(ResultsDrawer, { ...results, shot, collapsed: false }));
    expect(open).not.toContain("shell-drawer__meta");
    expect(open).toContain("fairway");
  });

  it("renders no results drawer without results", () => {
    expect(renderToStaticMarkup(createElement(ResultsDrawer, { ...results, shot: null, collapsed: false }))).toBe("");
  });
});

describe("design tokens", () => {
  it("defines every shared token", () => {
    const names =
      "pine-950 pine-800 turf-500 turf-300 sand-300 slate-900 glass glass-strong line text text-muted danger warn radius radius-sm shadow blur font mono space";
    for (const name of names.split(" ")) expect(css).toContain(`  --gs-${name}: `);
  });
});
