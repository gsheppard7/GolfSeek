import { it } from "vitest";
import assert from "node:assert/strict";
import { strategyOpening, briefingKey, frame, openingFor, precision, roundOpening, share, validCard, warning, type SimulationCard } from "./caddieMap";
import type { PlanHoleResponse, RoundProjectionHole } from "./plannerApi";

// Test-only v1 reply. Two unfinished outcomes remain in every denominator.
const card: SimulationCard = {
  version: "caddie.v1", units: "m", input_id: "test", club_id: "wood3", hole: 3,
  draws: 16, counts: { penalty: 4, water: 3, bunker: 1, fairway_or_green: 8, unfinished: 2 },
  probabilities: { penalty: .25, water: 3/16, bunker: 1/16, fairway_or_green: .5, unfinished: .125 },
  max_probability_se: .125, danger_side: "right", water_on_line: true, water_carry_m: 91.44,
  origin_xz: [0,0], aim_xz: [0,-180], pin_xz: [0,-340], rest_xz: [1,-190], carry_m: 180,
  landing_window_xz: [[-10,-190],[10,-170]], fairway_green_window_xz: null,
  assumptions: { wind_speed_m_s: 0, wind_from_deg: 0, gust_fraction_sd: .12 },
  expected_strokes: 4.2, downside_strokes: 1.5,
};
it("uses the recommended line and all requested draws", () => {
  const other = { ...card, input_id: "other", club_id: "driver" };
  const plan = { hole: 3, recommended: { key: "plan_b" }, plans: [
    { shot_clubs: ["driver"], caddie: other }, { shot_clubs: ["wood3"], caddie: card },
  ] } as unknown as PlanHoleResponse;
  const result = openingFor(3, plan)!;
  assert.equal(result.card, card);
  assert.deepEqual(result.alternatives, [other]);
  assert.equal(share(result.card,"penalty"), "25% (4/16)");
  assert.equal(precision(result.card), "Max sampling SE 12.5 pp");
  assert.equal(warning(result.card), "Water carry ≈100 yd · More danger right");
  assert.equal(openingFor(4, plan), null);
});
it("rejects incompatible data and never borrows a fresh card for a saved round", () => {
  assert.equal(openingFor(3), null);
  assert.equal(validCard(card,3,"iron7"), false);
  for (const patch of [{version:"future"}, {draws:0}, {units:"yd"}, {counts:{}},
    {max_probability_se:0}, {aim_xz:[NaN,0]}, {probabilities:{...card.probabilities, penalty:4/14}}])
    assert.equal(validCard({...card,...patch} as SimulationCard,3), false);
  const row = { hole:3, caddie:card, alternatives:[] } as unknown as RoundProjectionHole;
  assert.equal(roundOpening({...row, using_saved:true}), null);
  assert.equal(roundOpening({...row, using_saved:false})?.card, card);
});
it("invalidates the request before a late result can match", () => {
  const base = { courseId:"test", hole:3, teeId:"back", playerId:"a", clubs:[{id:"driver",name:"Driver"}],
    wind:"0", windFrom:"0", risk:"balanced" as const, dispersion:1, active:true, attempt:0,
    miss:{ lateral_bias_yd:0, distance_bias_yd:0, execution_rate:1 } };
  for (const patch of [{courseId:"other"}, {hole:4}, {teeId:"front"}, {playerId:"b"}, {clubs:[]},
    {pinLocal:{x:1,z:2}}, {wind:"3"}, {windFrom:"120"}, {risk:"aggressive" as const},
    {dispersion:1.25}, {active:false}, {attempt:1}])
    assert.notEqual(briefingKey(base), briefingKey({...base,...patch}));
});
it("keeps points below the reserved label band at 390 by 844 even with coincident targets", () => {
  const scale = Math.min((390-86)/320, 844*.24/184);
  for (let i=0; i<360; i++) {
    const aim: [number,number] = [400*Math.cos(i), 400*Math.sin(i)];
    const {project,labelX} = frame({...card, aim_xz:aim, pin_xz:aim});
    assert.ok(labelX >= 54 && labelX <= 266);
    for (const p of [aim,card.origin_xz,...card.landing_window_xz]) {
      const [x,y] = project(p);
      assert.ok(x >= 25 && x <= 295 && y >= 37 && y <= 169);
      assert.ok(y*scale < 844*.24);
    }
  }
});

it("uses large touch targets and high contrast text on both panel and controls", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./caddieMap.css", import.meta.url), "utf8");
  assert.match(css, /\.gs-caddie summary, \.gs-caddie button,[^{]+\{[^}]*min-height: 46px/);
  function luminance(hex: string) {
    return hex.match(/../g)!.reduce((sum, component, i) => {
      const v = parseInt(component,16)/255;
      return sum + [.2126,.7152,.0722][i]*(v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
    },0);
  }
  for (const [fg,bg] of [["f3fff9","092621"],["ffdf74","092621"],["ffffff","17473e"]]) {
    assert.ok(css.includes("#"+bg) && css.includes(fg === "ffffff" ? "white" : "#"+fg));
    assert.ok((luminance(fg)+.05)/(luminance(bg)+.05) > 7);
  }
});

it("keeps only alternatives for the same starting lie, hole and pin", () => {
  const pick = { club_id:card.club_id, caddie:card };
  const other = { ...card, input_id:"alternative" };
  const result = {recommendation:pick, alternatives:[
    {caddie:other}, {caddie:{...other, origin_xz:[1,1] as [number,number]}},
    {caddie:{...other, pin_xz:[2,2] as [number,number]}}, pick,
  ]};
  assert.equal(strategyOpening(4,result),null);
  assert.deepEqual(strategyOpening(3,result)?.alternatives,[other]);
});
