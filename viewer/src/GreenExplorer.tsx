import {memo, useEffect, useRef, useState, type PointerEvent} from "react";
import {at, downhill, hitTarget, resetPractice, nudge, place, replayPoint, schedule, zoom,
  type Point, type Positions, type Target, type View} from "./greenExplorer";
import {greenCoverage, greenRead, type Coverage, type Read} from "./greenReaderApi";
import "./greenExplorer.css";

export interface GreenExplorerProps {
  courseId:string;
  hole:number;
  initialBall?:Point;
  linked?:{grid:Coverage; points:Positions; speed:number; read?:Read; readError?:string; retry:()=>void};
  initialCup?:Point;
  onPreview?:(event:{positions:Positions; stimpFt:number})=>void;
  onClose?:()=>void;
}

export function GreenExplorer(props:GreenExplorerProps) {
  const [retry,setRetry]=useState(0);
  return <section className="green-explorer" aria-label="Practice green">
    <div className="ge-row"><strong>Practice · Green {props.hole}</strong>
      {props.onClose && <button type="button" onClick={props.onClose}>Close</button>}</div>
    <p>Coarse terrain estimate · No pin or score changes</p>
    {props.linked ? <Editor {...props} grid={props.linked.grid}/> : <Load key={JSON.stringify([props.courseId,props.hole,props.initialBall,props.initialCup,retry])}
      {...props} retry={()=>setRetry(v=>v+1)}/>}
  </section>;
}

function Load(props:GreenExplorerProps & {retry:()=>void}) {
  const [data,setData]=useState<Awaited<ReturnType<typeof greenCoverage>>>();
  const [error,setError]=useState("");
  const {courseId,hole}=props;
  useEffect(()=>schedule(0,s=>greenCoverage(courseId,hole,s),setData,e=>setError(String(e))),[courseId,hole]);
  if (!data?.supported) return <div role="status">
    {error || (data ? "No usable coverage · "+data.reason.replaceAll("_"," ") : "Checking green coverage…")}
    {(error||data) && <button type="button" onClick={props.retry}>Retry</button>}
  </div>;
  return <Editor {...props} grid={data}/>;
}

const Terrain=memo(function Terrain({grid:g,relief,view}:{grid:Coverage;relief:boolean;view:View}) {
  const [dx,dz]=g.spacing_m;
  const unit=view.size/300;
  const strideX=Math.ceil(62*unit/dx), strideZ=Math.ceil(48*unit/dz);
  const cells=[], arrows=[];
  for (const [i,row] of g.mask.entries()) for (const [j,on] of row.entries()) {
    if (!on) continue;
    const x=g.offset_m[0]+j*dx,z=g.offset_m[1]+i*dz;
    if(x+dx<view.x||z+dz<view.z||x>view.x+view.size||z>view.z+view.size) continue;
    const [,gx,gz]=g.nodes[i][j];
    const key=i+"-"+j;
    const light=relief ? 32+Math.max(-12,Math.min(12,250*(gx!+gz!))) : 30;
    cells.push(<rect key={key} x={x} y={z} width={dx} height={dz} fill={`hsl(158 45% ${light}%)`}/>);
    const d=downhill(gx!,gz!);
    if(d && i%strideZ===0 && j%strideX===0) arrows.push(
      <g key={key} transform={`translate(${x} ${z}) scale(${unit})`}>
        <path transform={`rotate(${Math.atan2(d.z,d.x)*180/Math.PI})`} d="M-10 0H10 M4 -5L10 0 4 5"
          stroke="#fff" fill="none" strokeWidth="2"/>
        <text y="24" textAnchor="middle" fontSize="13" fill="white" stroke="#10382e" strokeWidth="3" paintOrder="stroke">{d.percent.toFixed(1)}%</text>
      </g>);
  }
  return <g>{cells}<path d={g.contours.map(([,a,b])=>"M"+a+"L"+b).join("")}
    stroke="#b3f1ce" strokeWidth={unit} opacity=".7" fill="none"/>{arrows}</g>;
});

function Editor({grid:g,initialBall,initialCup,onPreview,linked}:GreenExplorerProps & {grid:Coverage}) {
  const {points:initial,speed:defaultSpeed,view:home}=resetPractice(g,initialBall,initialCup);
  const [localPoints,setPoints]=useState<Positions>(initial);
  const [target,setTarget]=useState<Target>(initial.ball || (initialCup && !initial.cup) ? "cup" : "ball");
  const [localSpeed,setSpeed]=useState(defaultSpeed);
  const points=linked?.points ?? localPoints;
  const speed=linked?.speed ?? localSpeed;
  const [relief,setRelief]=useState(true);
  const [view,setView]=useState(home);
  const [warning,warn]=useState("");
  const [dragging,drag]=useState(false);
  const pointer=useRef<{id:number;target:Target}|null>(null);
  const [attempt,retry]=useState(0);
  const [answer,setAnswer]=useState<{key:string;read?:Read;message?:string}>();
  const {ball,cup}=points;
  const key=JSON.stringify([points,speed,attempt]);
  const current=dragging ? undefined : linked ?
    {read:linked.read,message:linked.readError}
    : answer?.key===key ? answer : undefined;
  const read=current?.read;
  const [moving,move]=useState<Point|null>(null);
  const animation=useRef(0);
  useEffect(()=>{
    move(null);
    if(linked||!ball||!cup||dragging) return;
    return schedule(240,s=>greenRead(g,ball,cup,speed,s),
      result=>setAnswer(result.supported?{key,read:result}:{key,message:"No read · "+result.reason.replaceAll("_"," ")}),
      error=>setAnswer({key,message:String(error)}));
  },[g,key,ball,cup,speed,dragging]);
  useEffect(()=>()=>cancelAnimationFrame(animation.current),[read]);
  function replay() {
    if(!read) return;
    cancelAnimationFrame(animation.current);
    const path=read.replay.trajectory;
    const start=performance.now();
    function frame(now:number) {
      const t=Math.max(0,(now-start)/1000);
      const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      move(replayPoint(path,t,reduced));
      if(!reduced && t<path.at(-1)![3]) animation.current=requestAnimationFrame(frame);
    }
    frame(start);
  }
  function edit(next:Positions,ft=speed) {
    setPoints(next); setSpeed(ft); move(null); setAnswer(undefined);
    onPreview?.({positions:structuredClone(next),stimpFt:ft});
  }
  function put(which:Target,p:Point) {
    const next=place(g,points,which,p);
    warn(next[which]?"":"Outside usable coverage. Place the "+which+" on green shading.");
    edit(next);
  }
  function locate(e:PointerEvent<SVGSVGElement>) {
    const rect=e.currentTarget.getBoundingClientRect();
    return at(view,(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
  }
  const point=points[target];
  const firstRow=g.mask.findIndex(row=>row.includes(true));
  const firstCol=g.mask[firstRow].indexOf(true);
  const example:Point=[g.offset_m[0]+(firstCol+.5)*g.spacing_m[0],g.offset_m[1]+(firstRow+.5)*g.spacing_m[1]];
  const unit=view.size/300;
  const anchor=point??at(view,.5,.5);
  const scale=10**Math.floor(Math.log10(view.size/3));
  const distance=ball&&cup?Math.hypot(ball[0]-cup[0],ball[1]-cup[1]):null;
  return <>
    <div className="ge-row">
      {(["ball","cup"] as const).map(k=><button type="button" key={k} aria-pressed={target===k}
        onClick={()=>setTarget(k)}>{k==="ball"?"Ball":"Cup"} {points[k]?"✓":"+"}</button>)}
      <button type="button" onClick={()=>{edit(initial,defaultSpeed);setTarget(initial.ball?"cup":"ball");setView(home);warn("");setRelief(true)}}>Reset</button>
      <button type="button" aria-pressed={relief} onClick={()=>setRelief(!relief)}>Relief</button>
    </div>
    <p>Tap to place {target} or drag a marker. Arrows show downhill grade.</p>
    <div className="ge-map">
      <svg viewBox={[view.x,view.z,view.size,view.size].join(" ")} tabIndex={0}
        aria-label={"North up. Arrow keys move "+target+" by 10 centimetres."}
        onKeyDown={e=>{
          const direction=({ArrowUp:"North",ArrowDown:"South",ArrowLeft:"West",ArrowRight:"East"} as Record<string,string>)[e.key];
          if(direction && point){e.preventDefault();put(target,nudge(point,direction))}
        }}
        onPointerDown={e=>{
          if(!e.isPrimary||e.button!==0)return;
          const p=locate(e);
          const radius=22*view.size/e.currentTarget.getBoundingClientRect().width;
          const which=hitTarget(points,target,p,radius);
          pointer.current={id:e.pointerId,target:which};
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(true);setTarget(which);
          const existing=points[which];
          if(!existing || Math.hypot(existing[0]-p[0],existing[1]-p[1])>radius) put(which,p);
        }}
        onPointerMove={e=>{if(pointer.current?.id===e.pointerId)put(pointer.current.target,locate(e))}}
        onLostPointerCapture={()=>{pointer.current=null;drag(false)}}>
        <Terrain grid={g} relief={relief} view={view}/>
        {read && ball && <>
          <line x1={ball[0]} y1={ball[1]} x2={read.aim_m[0]} y2={read.aim_m[1]}
            stroke="#ffda65" strokeDasharray={5*unit+" "+3*unit} strokeWidth={2*unit}/>
          <polyline points={read.replay.trajectory.map(([x,z])=>x+","+z).join(" ")}
            stroke="#fff" strokeWidth={2.5*unit} fill="none"/>
        </>}
        {(["cup","ball"] as const).map(k=>{
          const p=points[k];
          return p && <g key={k}>
            <circle cx={p[0]} cy={p[1]} r={unit*(k==="cup"?8:5)} fill={k==="cup"?"#061e1c":"white"}
              stroke={target===k?"#ffd052":"#98e3ff"} strokeWidth={2*unit}/>
          </g>;
        })}
        {read && moving && <circle cx={moving[0]} cy={moving[1]} r={unit*5} fill="#ffda65" pointerEvents="none"/>}
      </svg>
      <span>↑ N</span><span style={{width:100*scale/view.size+"%"}}>{scale} m</span>
    </div>
    <div className="ge-row">
      {[.5,2].map(f=><button key={f} type="button" aria-label={f<1?"Zoom in":"Zoom out"}
        onClick={()=>setView(zoom(view,anchor,Math.max(home.size/16,Math.min(home.size,view.size*f))))}>{f<1?"+":"−"}</button>)}
      <button type="button" onClick={()=>setView(home)}>Fit</button>
      <button type="button" disabled={!point} onClick={()=>setView({
        x:anchor[0]-view.size/2,z:anchor[1]-view.size/2,size:view.size
      })}>Center</button>
      <label>Stimp <select value={speed} onChange={e=>edit(points,+e.target.value)}>
        {Array.from({length:11},(_,i)=><option key={i} value={5+i}>{5+i} ft</option>)}
      </select></label>
    </div>
    <div role="status">{warning || current?.message || (distance===null?"Place both markers":distance.toFixed(1)+" m · "+(read?"Practice estimate":"Reading…"))}</div>
    {current?.message && <button type="button" onClick={()=>linked ? linked.retry() : retry(n=>n+1)}>Retry</button>}
    {read && <div className="ge-result">
      <strong>{read.break_direction==="straight"?"Aim straight":"Aim about "+Math.round(read.break_m*100)+" cm "+(read.aim_offset_m>0?"right":"left")+" · breaks "+read.break_direction}</strong>
      <p>Pace like {read.flat_roll_m.toFixed(1)} m on level ground · {read.speed_m_s.toFixed(1)} m/s</p>
      <button type="button" onClick={replay}>Replay</button> Gold dashes aim · white roll
      <details><summary>Speed and aim sensitivity</summary>
        <p>Green ±10%, aim ±1.5°, launch ±5%. Separate trials, no odds.</p>
        {read.sensitivity.map(s=><p key={s.case}>{s.case.replaceAll("_"," ")} · {s.outcome.replaceAll("_"," ")}
          {s.remaining_m!=null && s.outcome==="stopped" && " · "+s.remaining_m.toFixed(1)+" m left"}</p>)}
      </details>
    </div>}
    <details><summary>Adjust {target} · 10 cm or enter metres</summary>
      <div className="ge-row">{["West","North","South","East"].map(d=>
        <button type="button" key={d} disabled={!point} onClick={()=>point&&put(target,nudge(point,d))}>{d}</button>)}</div>
      <Coordinates key={target+String(point)} point={point} apply={p=>put(target,p)}/>
      <p>Local east / south from grid origin. One valid cell centre is {example[0].toFixed(2)} east, {example[1].toFixed(2)} south.</p>
    </details>
    <p>{Math.round(100*g.valid_area_m2/g.polygon_area_m2)}% usable · {g.spacing_m.join(" × ")} m grid · {g.contour_interval_m*100} cm contours</p>
    <p>{g.note} Green speed assumed.</p>
  </>;
}

function Coordinates({point,apply}:{point:Point|null;apply:(p:Point)=>void}) {
  const [x,setX]=useState(point?.[0].toFixed(3)??"");
  const [z,setZ]=useState(point?.[1].toFixed(3)??"");
  return <div className="ge-row">
    <label>East m<input type="number" step="any" value={x} onChange={e=>setX(e.target.value)}/></label>
    <label>South m<input type="number" step="any" value={z} onChange={e=>setZ(e.target.value)}/></label>
    <button type="button" disabled={!x||!z} onClick={()=>apply([+x,+z])}>Set</button>
  </div>;
}
