import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import appSource from "../App.tsx?raw";
import { spotBriefing, type AppView } from "./appView";
import { deriveBriefing, type HoleBriefingModel } from "./briefing";
import { SpotView } from "./SpotView.jsx";
import viewSource from "./SpotView.tsx?raw";
import {
  createSpotSession,
  EMPTY_SPOT,
  routeDiagram,
  SPOT_DIAGRAM_NOTICE,
  SPOT_LOCALIZATION_NOTICE,
  SPOT_PRIVACY_NOTICE,
  spotCard,
  spotReducer,
  unavailablePoseProvider,
} from "./spotView";
import stateSource from "./spotView.ts?raw";

const photo = () => new Blob(["x"], { type: "image/jpeg" });
function session() {
  let next = 0;
  const urls = { create: vi.fn(() => `blob:${++next}`), revoke: vi.fn() };
  return { urls, spot: createSpotSession(urls) };
}

// Test-only briefing. Not course data.
const empty = deriveBriefing({
  hole: 6,
  scorecard: null,
  teeSet: null,
  mapped: true,
  online: false,
  clubs: [],
  saved: undefined,
  optimal: { status: "offline" },
  zones: { status: "offline" },
  plan: { status: "idle" },
});
const briefing: HoleBriefingModel = {
  ...empty,
  par: 4,
  yards: 401,
  teeName: "Back",
  steps: [
    {
      id: "one",
      title: "Tee shot",
      optional: false,
      stage: "tee",
      club: "Driver",
      target: "Fairway 230–250 yd",
      distanceM: 219.456,
      remainingM: null,
      line: { from: { x: 0, z: 0 }, to: { x: 0, z: -219.456 } },
      points: [],
      detail: null,
      source: "saved",
    },
  ],
  cards: [{ id: "avoid", title: "Avoid · Tee", body: "Water left of the pin.", source: "zones" }],
};
const render = (model: HoleBriefingModel, open = true) =>
  renderToStaticMarkup(createElement(SpotView, { open, briefing: model, onClose: () => {} }));

afterEach(() => vi.unstubAllGlobals());

describe("spot photo state", () => {
  it("starts empty and holds one selected photo", () => {
    const { spot, urls } = session();
    expect(spot.getState()).toEqual(EMPTY_SPOT);
    spot.select(photo(), "camera");
    expect(spot.getState()).toEqual({ status: "selected", photo: { url: "blob:1", kind: "camera" }, error: null });
    expect(urls.revoke).not.toHaveBeenCalled();
  });

  it("revokes the old URL on replace and the last one on close", () => {
    const { spot, urls } = session();
    spot.select(photo(), "library");
    spot.select(photo(), "library");
    expect(urls.revoke.mock.calls).toEqual([["blob:1"]]);
    expect(spot.getState().photo?.url).toBe("blob:2");
    spot.dispatch({ type: "close" });
    spot.dispatch({ type: "close" });
    expect(urls.revoke.mock.calls).toEqual([["blob:1"], ["blob:2"]]);
    expect(spot.getState()).toEqual({ status: "closed", photo: null, error: null });
  });

  it("rejects a file that is not a photo and keeps the current one", () => {
    const { spot, urls } = session();
    spot.select(new Blob(["x"], { type: "text/plain" }), "library");
    expect(spot.getState()).toMatchObject({ status: "empty", photo: null });
    expect(spot.getState().error).toContain("not a photo");
    spot.select(photo(), "library");
    spot.select(new Blob([], { type: "image/png" }), "library");
    expect(spot.getState()).toMatchObject({ status: "selected", photo: { url: "blob:1" } });
    expect(urls.create).toHaveBeenCalledOnce();
    expect(urls.revoke).not.toHaveBeenCalled();
  });

  it("drops and revokes a photo the browser cannot show", () => {
    const { spot, urls } = session();
    spot.select(photo(), "library");
    spot.dispatch({ type: "unreadable" });
    expect(spot.getState()).toMatchObject({ status: "empty", photo: null });
    expect(urls.revoke).toHaveBeenCalledWith("blob:1");
  });

  it("ignores a capture that finishes after closing, then can reopen", () => {
    const { spot, urls } = session();
    spot.dispatch({ type: "close" });
    spot.select(photo(), "camera");
    expect(urls.create).not.toHaveBeenCalled();
    expect(spotReducer(spot.getState(), { type: "open" })).toEqual(EMPTY_SPOT);
  });
});

describe("spot view", () => {
  it("states what the photo is not used for and offers both inputs", () => {
    const html = render(briefing);
    for (const notice of [SPOT_LOCALIZATION_NOTICE, SPOT_DIAGRAM_NOTICE, SPOT_PRIVACY_NOTICE])
      expect(html).toContain(notice);
    expect(html.match(/accept="image\/\*"/g)).toHaveLength(2);
    expect(html.match(/capture="environment"/g)).toHaveLength(1);
    expect(render(briefing, false)).toBe("");
  });

  it("overlays the briefing and marks missing values", () => {
    expect(spotCard(briefing, 0)).toMatchObject({
      title: "Hole 6 · par 4",
      yardage: "401 yd from the Back tees, scorecard",
      shot: "Tee shot · Driver",
      distance: "240 yd",
      target: "Fairway 230–250 yd",
    });
    expect(render(briefing)).toContain("Water left of the pin.");
    const card = spotCard(empty, 0);
    expect(card).toMatchObject({ distance: "Unavailable", target: "Target line unavailable", advice: [] });
    expect(card.yardage).toContain("unavailable");
  });

  it("follows a briefing that finishes loading after it opened", () => {
    const view: AppView = { screen: "briefing", hole: 6 };
    const show = (latest: HoleBriefingModel) => {
      const model = spotBriefing(true, view, latest);
      expect(model).toBe(latest);
      return render(model!);
    };
    const waiting = show({ ...empty, status: "loading" });
    expect(waiting).toContain("Loading strategy for this hole");
    expect(waiting).toContain("No shot plan available");
    const done = show({ ...briefing, status: "ready" });
    expect(done).not.toContain("Loading strategy for this hole");
    expect(done).toContain("Tee shot · Driver");
    expect(done).toContain("240 yd");
    expect(done).toContain("Water left of the pin.");
    // App must pass the live briefing, not a copy taken when Spot View opened.
    expect(appSource).toContain("onBriefing={setBriefing}");
    expect(appSource).toContain("spotBriefing(spotOpen, view, briefing)");
  });

  it("says the diagram starts at the tee only when the tee line is drawn", () => {
    expect(render(briefing)).toContain("target line, tee at the bottom");
    const [tee] = briefing.steps;
    const approach = { ...tee, id: "two", title: "Approach", stage: "approach" as const };
    const html = render({ ...briefing, steps: [{ ...tee, line: null }, approach] });
    expect(html).toContain("target line, start of the first available line at the bottom");
    expect(html).not.toContain("tee at the bottom");
  });

  it("draws the route from bottom to top at one scale", () => {
    const [first, second] = routeDiagram([
      { from: { x: 0, z: 0 }, to: { x: 100, z: 0 } },
      { from: { x: 100, z: 0 }, to: { x: 200, z: 0 } },
    ]);
    expect(first.y1).toBeCloseTo(148);
    expect(second.y2).toBeCloseTo(12);
    expect(first.y2).toBeCloseTo(80);
    expect(first.x1).toBeCloseTo(second.x2);
    // Heading east, south (positive z) is to the right.
    const [, right] = routeDiagram([
      { from: { x: 0, z: 0 }, to: { x: 100, z: 50 } },
      { from: { x: 100, z: 50 }, to: { x: 200, z: 0 } },
    ]);
    expect(right.x1).toBeGreaterThan(right.x2);
    expect(routeDiagram([])).toEqual([]);
  });

  it("has no position by default", async () => {
    const pose = await unavailablePoseProvider.getPose({ hole: 6, signal: new AbortController().signal });
    expect(pose).toEqual({ status: "unavailable", reason: SPOT_LOCALIZATION_NOTICE });
  });

  it("never sends or stores the photo", () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const { spot } = session();
    spot.select(photo(), "camera");
    render(briefing);
    spot.dispatch({ type: "close" });
    expect(send).not.toHaveBeenCalled();
    for (const source of [viewSource, stateSource]) {
      expect(source.length).toBeGreaterThan(500);
      expect(source).not.toMatch(
        /fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|caches|plannerApi/,
      );
    }
  });
});
