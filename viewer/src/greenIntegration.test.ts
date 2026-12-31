import { it } from "vitest";
import assert from "node:assert/strict";
import { scorePutts } from "./entry/appView";
import { greenCoverage, greenRead, type Coverage } from "./greenReaderApi";
import { greenBookPoint } from "./roundGreenBook";
import { projected, replayPoint } from "./greenExplorer";

it("maps the selected pin in metres and keeps practice replay separate from explicit scoring", () => {
  const row = {shots:[{},{}],penalties:1,putts:2,score:5,unfinished:false};
  const pin = {xEast:3,zSouth:7};
  assert.deepEqual(projected([100,200],greenBookPoint(pin)!),{easting:103,northing:193});
  assert.deepEqual(replayPoint([[1,2,0,0,1],[3,7,0,1,0]],0.5,false),[2,4.5]);
  assert.equal(row.score,5);
  for (const n of [0,-1,1.5,NaN]) assert.equal(scorePutts(row,n),row);
  const incomplete = {...row,unfinished:true,putts:null,score:null};
  assert.equal(scorePutts(incomplete,1),incomplete);
  assert.equal(scorePutts(scorePutts(row,3),1).score,4);
  assert.deepEqual(pin,{xEast:3,zSouth:7});
});

it("rejects foreign green coverage and preserves unsupported status without a read or write", async () => {
  const before = globalThis.fetch;
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async route => {
      assert.equal(route,"/api/green-coverage");
      return Response.json({version:"green.v1",course_id:"demo",hole:1,quality:"practice_estimate",
        origin_m:[0,0],supported:false,reason:"missing_green"});
    };
    await assert.rejects(greenCoverage("other",1,signal),/mismatched/);
    await assert.rejects(greenCoverage("demo",2,signal),/mismatched/);
    assert.equal((await greenCoverage("demo",1,signal)).supported,false);
  } finally { globalThis.fetch = before; }
});

// Test-only cell and trajectory exercise the client contract without a course.
it("sends projected metre coordinates, accepts a matching replay and refuses a stale speed", async () => {
  const before = globalThis.fetch;
  const signal = new AbortController().signal;
  const grid = {course_id:"demo",hole:2,origin_m:[100,200],offset_m:[0,0],
    spacing_m:[1,1],mask:[[true]]} as Coverage;
  try {
    globalThis.fetch = async (path,init) => {
      assert.equal(path,"/api/green-read");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.ball,{easting:100.25,northing:199.75});
      assert.deepEqual(body.cup,{easting:100.75,northing:199.25});
      return Response.json({...grid,version:"green.v1",quality:"practice_estimate",supported:true,
        ball_m:[.25,.25],cup_m:[.75,.75],stimp_ft:10,aim_m:[.75,.75],break_direction:"straight",
        aim_offset_m:0,break_m:0,flat_roll_m:1,speed_m_s:1,sensitivity:[],
        replay:{outcome:"holed",trajectory:[[.25,.25,0,0,1],[.75,.75,0,1,0]]}});
    };
    const read = await greenRead(grid,[.25,.25],[.75,.75],10,signal);
    assert.ok(read.supported);
    assert.deepEqual(replayPoint(read.replay.trajectory,0,true),[.75,.75]);
    await assert.rejects(greenRead(grid,[.25,.25],[.75,.75],11,signal),/mismatched/);
  } finally { globalThis.fetch = before; }
});
