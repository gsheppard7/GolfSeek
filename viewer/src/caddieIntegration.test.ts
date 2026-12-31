import { it } from "vitest";
import assert from "node:assert/strict";
import { advanceToTee, matchesPlayer, visibleOverlays } from "./entry/appView";
import { fetchJson } from "./api";
import { savePlayerRanges } from "./round";

it("selects the next hole before placing a fresh tee sample and refuses missing terrain", () => {
  let placed: { elevation: number; east: number; north: number } | null = null;
  const next = {hole: 4, tee: {easting: 10, northing: 20}};
  assert.equal(advanceToTee(next, (east,north) => ({east,north,elevation: 0}),
    hole => { assert.equal(hole,4); placed = null; }, start => { placed = start; }), true);
  assert.deepEqual(placed, {east:10,north:20,elevation:0});
  assert.equal(advanceToTee(next, () => null, () => assert.fail(), () => assert.fail()), false);
});

it("keeps saved strategies scoped and hides previous-hole overlays", () => {
  const saved = {course_id:"demo",player_id:"test"};
  assert.ok(matchesPlayer(saved,"demo","test"));
  assert.ok(!matchesPlayer(saved,"other","test"));
  assert.ok(!matchesPlayer(saved,"demo","default"));
  assert.deepEqual(visibleOverlays({screen:"tools"},"plan",4,{zones:{hole:4},optimalZones:{hole:3}}),
    {zones:null,optimalZones:null});
});

it("saves range edits for the selected player and suppresses late JSON after abort", async () => {
  const before = globalThis.fetch;
  const ctl = new AbortController();
  try {
    globalThis.fetch = async (_,init) => {
      assert.equal(JSON.parse(String(init?.body)).player_id,"test");
      return new Response("{}");
    };
    await savePlayerRanges([],undefined,"test");
    globalThis.fetch = async () => {
      ctl.abort();
      return new Response("{}");
    };
    await assert.rejects(fetchJson("/api/strategy",{signal:ctl.signal}),{name:"AbortError"});
    globalThis.fetch = async () => { throw new TypeError("offline"); };
    await assert.rejects(fetchJson("/api/strategy"),{code:"offline"});
    globalThis.fetch = async () => new Response("{}");
    assert.deepEqual(await fetchJson("/api/strategy"),{});
  } finally { globalThis.fetch = before; }
});
