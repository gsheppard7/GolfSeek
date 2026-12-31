import {it} from "vitest";
import assert from "node:assert/strict";
import {greenCoverage,greenRead} from "./greenReaderApi";

it("limits practice to coverage and read, passes pace, rejects stale or incomplete replay",async()=>{
  const original=globalThis.fetch;
  const base={version:"green.v1",quality:"practice_estimate",course_id:"test",hole:3,origin_m:[100,200]};
  const node=[1,0,0,0];
  let reply:unknown={...base,supported:true,spacing_m:[1,1],offset_m:[0,0],mask:[[true]],
    nodes:[[node,node],[node,node]],contours:[],contour_interval_m:.1,valid_area_m2:1,polygon_area_m2:1};
  const routes:string[]=[];
  const bodies:unknown[]=[];
  globalThis.fetch=async(url,init)=>{
    routes.push(String(url)); bodies.push(JSON.parse(String(init?.body)));
    return Response.json(reply);
  };
  try {
    const signal=new AbortController().signal;
    const g=await greenCoverage("test",3,signal);
    assert.ok(g.supported);
    const read=(ft:number)=>greenRead(g,[0,0],[1,1],ft,signal);
    reply={...base,supported:false,reason:"unsafe_gap_or_edge"};
    assert.equal((await read(9)).supported,false);
    const good={...base,supported:true,ball_m:[0,0],cup_m:[1,1],aim_m:[1,1],aim_offset_m:0,
      break_direction:"straight",break_m:0,flat_roll_m:1.4,speed_m_s:1,stimp_ft:11,sensitivity:[],
      replay:{outcome:"holed",trajectory:[[0,0,1,0,1],[1,1,1,2,0]]}};
    reply=good;
    assert.equal((await read(11)).supported,true);
    assert.deepEqual(bodies[2],{hole:3,ball:{easting:100,northing:200},cup:{easting:101,northing:199},stimp_ft:11});
    await assert.rejects(read(10));
    reply={...good,replay:{outcome:"holed",trajectory:[]}};
    await assert.rejects(read(11));
    await assert.rejects(read(16));
    assert.deepEqual(routes,["/api/green-coverage",...Array(4).fill("/api/green-read")]);
  } finally { globalThis.fetch=original; }
});
