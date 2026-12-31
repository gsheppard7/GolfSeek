import { useState } from "react";
import { frame, precision, share, warning, yards, type Opening, type Point, type Risk, type SimulationCard } from "./caddieMap";
import type { StrategyZone } from "./strategyZones";
import "./caddieMap.css";

export interface CaddieSettings {
  playerId: string;
  teeId: string;
  wind: string;
  windFrom: string;
  dispersion: number;
  risk: Risk;
}
type Choice = { id: string; name: string };
export interface CaddieControlsProps {
  value: CaddieSettings;
  players: Choice[];
  tees: Choice[];
  onChange: (patch: Partial<CaddieSettings>) => void;
}

export function CaddieControls({ value, players, tees, onChange }: CaddieControlsProps) {
  return <details className="gs-caddie">
    <summary>Playing conditions · {value.wind || 0} m/s from {value.windFrom || 0}° · {value.risk}</summary>
    <div className="gs-caddie-fields">
      {players.length > 0 && <label>Player<select value={value.playerId} onChange={e => onChange({ playerId: e.target.value })}>
        {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>}
      {tees.length > 0 && <label>Scorecard tee<select value={value.teeId} onChange={e => onChange({ teeId: e.target.value })}>
        {tees.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>}
      <label>Wind m/s<input type="number" min="0" max="40" step="any" value={value.wind}
        onChange={e => onChange({ wind: e.target.value })}/></label>
      <label>From ° compass<input type="number" step="any" value={value.windFrom}
        onChange={e => onChange({ windFrom: e.target.value })}/></label>
      <label>Shot spread<select value={value.dispersion} onChange={e => onChange({ dispersion: Number(e.target.value) })}>
        <option value="0.8">80%</option><option value="1">Bag</option><option value="1.25">125%</option>
      </select></label>
      <label>Plan risk<select value={value.risk} onChange={e => onChange({ risk: e.target.value as Risk })}>
        {["balanced","conservative","aggressive"].map(r => <option key={r}>{r}</option>)}
      </select></label>
    </div>
    Hole plans use the mapped tee. Gust SD fixed at 12%. Spread scales available carry and lateral deviations.
  </details>;
}

export interface CaddieMapProps {
  opening: Opening;
  avoid?: StrategyZone[];
  clubs?: Choice[];
  onFocus?: (points: { x: number; z: number }[]) => void;
  onSelect?: (card: SimulationCard) => void;
}

export function CaddieMap(props: CaddieMapProps) {
  return <OpeningMap key={props.opening.card.input_id} {...props}/>;
}

function OpeningMap({ opening, avoid = [], clubs = [], onFocus, onSelect }: CaddieMapProps) {
  const [selected, select] = useState<string>();
  const [detail, expand] = useState(false);
  const c = opening.alternatives.find(a => a.input_id === selected) ?? opening.card;
  const name = (a: SimulationCard) => clubs.find(b => b.id === a.club_id)?.name ?? a.club_id;
  const risks = detail ? avoid.filter(z => z.group === "avoid").slice(0, 4) : [];
  const polygons = risks.flatMap(z => z.polygons);
  const { project, labelX } = frame(c, polygons.flatMap(p => p.outer.map(({x,z}): Point => [x,z])));
  const [x,y] = project(c.aim_xz);
  const [sx,sy] = project(c.origin_xz);
  const [px,py] = project(c.pin_xz);
  function windowRect([lo, hi]: [Point, Point], color: string) {
    const [a,b] = project(lo), [d,e] = project(hi);
    return <rect x={a} y={b} width={d-a} height={e-b} fill={color} fillOpacity=".23" stroke={color} strokeWidth="2"/>;
  }
  return <section className="gs-caddie" aria-label="Shot estimate">
    <strong aria-live="polite">{c === opening.card ? opening.source : "Alternative"} · {name(c)} · {yards(c.carry_m)} yd carry</strong>
    <div>{opening.source === "Recommendation" ? "Current lie" : "Mapped tee"} · {opening.source === "Calm guide" ? "saved profile, calm" :
      `${c.assumptions.wind_speed_m_s} m/s from ${c.assumptions.wind_from_deg}°`} · estimate</div>
    <div>{warning(c)}</div>
    <div>Penalty {share(c,"penalty")} · Fairway/green {share(c,"fairway_or_green")}</div>
    <div>Unfinished {c.counts.unfinished}/{c.draws} · {precision(c)}</div>
    <svg viewBox="0 0 320 184" role="img" aria-label="North up. White start to gold aim. Flag marks pin.">
      {polygons.map((p,i) => <path key={i} fillRule="evenodd" fill="#ff8978" fillOpacity=".38" stroke="#ff8978"
        d={[p.outer,...p.holes].map(r => "M"+r.map(t => project([t.x,t.z]).join(",")).join(" L")+" Z").join(" ")}/>)}
      {windowRect(c.landing_window_xz,"#aad6ff")}
      {c.fairway_green_window_xz && windowRect(c.fairway_green_window_xz,"#64ffc0")}
      <path d={`M${px} ${py}v-16l10 4 -10 4`} stroke="white" fill="white"/>
      <path d={`M${sx} ${sy}L${x} ${y}`} stroke="white" strokeWidth="2" strokeDasharray="5 4"/>
      <circle cx={sx} cy={sy} r="4" fill="white"/>
      <path d={`M${labelX} 19L${x} ${y}`} stroke="#ffdf74" fill="none"/>
      <circle cx={x} cy={y} r="5" stroke="#ffdf74" strokeWidth="3" fill="#092621"/>
      <text x={labelX} y="15" textAnchor="middle" fill="#ffdf74">Aim {yards(c.carry_m)} yd</text>
      <text x="298" y="16" fill="white">N↑</text>
    </svg>
    Blue landing range{c.fairway_green_window_xz ? " · Mint for fairway/green finishes" : " · No fairway/green window"}
    {onFocus && <button type="button" onClick={() => onFocus([c.origin_xz,c.aim_xz,...c.landing_window_xz].map(([x,z]) => ({x,z})))}>
      Frame aim on course</button>}
    <details onToggle={e => expand(e.currentTarget.open)}>
      <summary>Risks & alternatives</summary>
      {[opening.card,...opening.alternatives].map((a,i) =>
        <button type="button" key={i} aria-pressed={a === c} onClick={() => { select(a.input_id); onSelect?.(a); }}>
          {i ? "Alternative" : opening.source} · {name(a)} · {yards(a.carry_m)} yd · {a.expected_strokes.toFixed(2)} expected strokes · downside {a.downside_strokes.toFixed(2)} · penalty {share(a,"penalty")} · {precision(a)}
        </button>)}
      <p>Water {share(c,"water")} · Sand {share(c,"bunker")}</p>
      {risks.map(z => <p key={z.id}>Avoid · {z.title} · ≈{yards(Math.hypot(z.point.x-c.origin_xz[0],z.point.z-c.origin_xz[1]))} yd to representative point{z.lowConfidence && " · low confidence"}</p>)}
      <p>North up · gust SD {Math.round(100*c.assumptions.gust_fraction_sd)}%. Coral areas are separate zone estimates.</p>
      <p>Landing boxes show each axis’s 10th–90th percentiles and can include hazards. Events overlap. All requested draws count. Sampling error in percentage points excludes model and selection uncertainty. Uncalibrated estimates.</p>
    </details>
  </section>;
}
