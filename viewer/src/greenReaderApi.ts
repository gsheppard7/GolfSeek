import {fetchJson} from "./api";
import {projected, valid, type Grid, type Frame, type Point} from "./greenExplorer";

interface Base {
  version: "green.v1";
  course_id: string;
  hole: number;
  origin_m: Point;
  quality: "practice_estimate";
  note: string;
}
type Unsupported = Base & {supported:false; reason:string};
export interface Coverage extends Base, Grid {
  supported:true;
  nodes: [number|null,number|null,number|null,number|null][][];
  contours: [number,Point,Point][];
  contour_interval_m:number;
  valid_area_m2:number;
  polygon_area_m2:number;
}
export interface Read extends Base {
  supported:true;
  ball_m:Point;
  cup_m:Point;
  aim_m:Point;
  stimp_ft:number;
  aim_offset_m:number;
  break_m:number;
  break_direction:"left"|"right"|"straight";
  flat_roll_m:number;
  speed_m_s:number;
  replay:{outcome:"holed";trajectory:Frame[]};
  sensitivity:{case:string; outcome:string; remaining_m:number|null}[];
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Incomplete or mismatched green data. Check course and server version.");
}
const pair = (p:Point) => Array.isArray(p) && p.length===2 && p.every(Number.isFinite);
async function post<T extends Coverage|Read>(route:string,course:string,hole:number,signal:AbortSignal,extra={}) {
  const data = await fetchJson<T|Unsupported>("/api/green-"+route,{
    method:"POST", signal, headers:{"Content-Type":"application/json"},
    body:JSON.stringify({hole,...extra})
  });
  check(data?.version==="green.v1" && data.course_id===course && data.hole===hole &&
    data.quality==="practice_estimate" && pair(data.origin_m) &&
    (data.supported===true || (data.supported===false && typeof data.reason==="string")));
  return data;
}

export async function greenCoverage(course:string,hole:number,signal:AbortSignal) {
  const g = await post<Coverage>("coverage",course,hole,signal);
  if (!g.supported) return g;
  check(pair(g.offset_m) && pair(g.spacing_m) && g.spacing_m.every(n=>n>0) &&
    g.valid_area_m2>0 && g.polygon_area_m2>0 && g.contour_interval_m>0 &&
    Array.isArray(g.contours) && g.contours.every(([h,a,b])=>Number.isFinite(h)&&pair(a)&&pair(b)) &&
    g.mask?.some(row=>row.includes(true)) && g.nodes?.length===g.mask.length+1 &&
    g.nodes.every(row=>row.length===g.mask[0].length+1 && row.every(node=>node?.length===4)) &&
    g.mask.every((row,i)=>row.length===g.mask[0].length &&
      row.every((on,j)=>on===false || (on===true && [i,i+1].every(r=>[j,j+1].every(c=>{
        const node=g.nodes[r]?.[c];
        return node?.length===4 && node.every(Number.isFinite);
      }))))));
  return g;
}

export async function greenRead(g:Coverage,ball:Point,cup:Point,stimp:number,signal:AbortSignal) {
  check(valid(g,ball) && valid(g,cup) && stimp>=5 && stimp<=15);
  const r = await post<Read>("read",g.course_id,g.hole,signal,{
    ball:projected(g.origin_m,ball),cup:projected(g.origin_m,cup),stimp_ft:stimp
  });
  if (!r.supported) return r;
  const same = (a:Point,b:Point)=>pair(a)&&a.every((v,i)=>Math.abs(v-b[i])<1e-5);
  const path = r.replay?.trajectory;
  check(same(r.origin_m,g.origin_m) && same(r.ball_m,ball) && same(r.cup_m,cup) &&
    r.stimp_ft===stimp && pair(r.aim_m) && ["left","right","straight"].includes(r.break_direction) &&
    [r.aim_offset_m,r.break_m,r.flat_roll_m,r.speed_m_s].every(Number.isFinite) &&
    r.replay?.outcome==="holed" && Array.isArray(path) && path.length>=2 &&
    path.every((p,i)=>p.length===5 && p.every(Number.isFinite) && (i===0?p[3]===0:p[3]>path[i-1][3])) &&
    same([path[0][0],path[0][1]],ball) && same([path.at(-1)![0],path.at(-1)![1]],cup) &&
    Array.isArray(r.sensitivity) && r.sensitivity.every(s=>typeof s.case==="string" &&
      typeof s.outcome==="string" && (s.remaining_m===null || Number.isFinite(s.remaining_m))));
  return r;
}
