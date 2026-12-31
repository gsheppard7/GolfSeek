import {it} from "vitest";
import assert from "node:assert/strict";
import {at, downhill, fit, hitTarget, nudge, place, projected, replayPoint, resetPractice,
  schedule, valid, zoom, type Frame, type Grid, type Point} from "./greenExplorer";

const g:Grid={offset_m:[3,4],spacing_m:[2,1],mask:[[true,false],[false,true]]};

it("maps south down, preserves zoom anchor and flips northing only",()=>{
  assert.deepEqual(projected([100,200],[3,4]),{easting:103,northing:196});
  const v=fit(g), p=at(v,.25,.75);
  assert.deepEqual(at(zoom(v,p,v.size/2),.25,.75),p);
  assert.equal(downhill(0,.02)?.z,-1);
  assert.equal(downhill(.03,0)?.percent,3);
  assert.equal(downhill(0,0),null);
});

it("accepts shared boundaries, clears gap edits and keeps the other marker and saved pin",()=>{
  const saved:Point=[6,5.5];
  const start=resetPractice(g,[4,4.5],saved);
  assert.notEqual(start.points.cup,saved);
  assert.ok(valid(g,[5,4.5]));
  assert.ok(!valid(g,[6,4.5]));
  assert.equal(hitTarget(start.points,"ball",saved,2),"cup");
  const next=place(g,start.points,"cup",nudge(saved,"North"));
  assert.deepEqual(next.cup,[6,5.4]);
  assert.deepEqual(place(g,next,"ball",[6,4.5]),{ball:null,cup:[6,5.4]});
  assert.deepEqual(resetPractice(g,[4,4.5],saved),start);
  assert.equal(start.speed,10);
  assert.deepEqual(saved,[6,5.5]);
});

it("follows time samples through a bend or jumps to finish for reduced motion",()=>{
  const path:Frame[]=[[1,1,0,0,2],[2,2,0,1,1],[3,1,0,3,0]];
  assert.deepEqual(replayPoint(path,2,false),[2.5,1.5]);
  assert.deepEqual(replayPoint(path,0,true),[3,1]);
  assert.deepEqual(replayPoint(path,4,false),[3,1]);
});

it("debounces, aborts in flight and suppresses late replies even if transport ignores abort",async()=>{
  const events:unknown[]=[];
  const emit=(x:unknown)=>events.push(x);
  const wait=()=>new Promise(resolve=>setTimeout(resolve,10));
  schedule(1,async()=>emit("unwanted"),emit,emit)();
  let finish!:(v:number)=>void;
  const cancel=schedule(0,s=>{
    s.addEventListener("abort",()=>emit("aborted"));
    return new Promise<number>(resolve=>{finish=resolve});
  },emit,emit);
  await wait();
  cancel();
  schedule(0,async()=>12,emit,emit);
  await wait();
  finish(10);
  await wait();
  assert.deepEqual(events,["aborted",12]);
});

it("copies round coordinates without editing pin, ball or score",async()=>{
  const {greenBookPoint}=await import("./roundGreenBook");
  const round={pin:Object.freeze({xEast:6,zSouth:5.5}),score:4};
  const snapshot=greenBookPoint(round.pin)!;
  snapshot[0]=99;
  assert.deepEqual(round,{pin:{xEast:6,zSouth:5.5},score:4});
  assert.equal(greenBookPoint(null),undefined);
});
