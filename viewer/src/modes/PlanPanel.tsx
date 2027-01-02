import { useEffect, useState, type ReactNode } from "react";
import { GreenExplorer } from "../GreenExplorer.jsx";
import { greenBookPoint } from "../roundGreenBook";
import type { Sample } from "../geo";
import { fetchJson } from "../api";
import { requestCloud, type Club, type GolferMiss } from "../round";
import type { HoleShotCloud, HoleShotResult } from "../shot";
import { dropLabel, planColors, percent, yard, type XY } from "../outcomes";
import { SurfaceBar } from "../OutcomePanel";

import type { ZoneScene } from "../strategyZones";
import { SimulatePanel, type Decision } from "./SimulatePanel";
import { StrategyMapPanel } from "./StrategyMapPanel";

interface Step {
  decision?: Decision;
  shot: HoleShotResult;
  request: Record<string, unknown>;
  club: string;
  lie: string;
  phase: string;
}
export interface Trial {
  shots: Step[];
  penalties: number;
  putts: number | null;
  score: number | null;
}
interface Stats {
  finished: number;
  unfinished: number;
  mean: number | null;
  p90: number | null;
  worst: number | null;
  penalty_holes: number;
  over_par: number | null;
  scores: Record<string, number>;
  tee_surfaces: Record<string, number>;
}
interface TeeAim {
  offset_deg: number;
  target: (XY & { surface: string }) | null;
  seed: number;
  count: number;
}
interface Comparison {
  count: number;
  hole: number;
  par: number | null;
  pin: XY;
  green_m2: number;
  pairs: number;
  gained: number | null;
  standard_error: number | null;
  a_wins: number;
  b_wins: number;
  plans: { name: string; tee_aim: TeeAim; stats: Stats; trials: Trial[]; selected: number }[];
}
export interface PlanScene {
  shotNumber?: number;
  aims: TeeAim[];
  trials: Trial[];
  pin: XY;
  side: number;
  index: number;
  visibleSides?: boolean[];
  cloud: HoleShotCloud | null;
  choose: (side: number, index: number) => void;
}
const iron: Club = {
  id: "iron2",
  name: "2-iron",
  typical_carry_yd: 230,
  max_carry_yd: 240,
  lateral_std_yd: 12,
  mishit_probability: 0.1,
  source: "provisional",
};
function angleLabel(degrees: number) {
  if (degrees === 0) return "At pin";
  return Math.abs(degrees).toFixed(1) + "° " + (degrees > 0 ? "R" : "L");
}
function preset(club: Club) {
  return {
    club_id: club.id,
    carry: String(club.typical_carry_yd),
    lateral: String(club.lateral_std_yd ?? 10),
    mishit: String(Math.round(100 * (club.mishit_probability ?? 0.08))),
    offset: "0",
    aim_mode: "fairway",
  };
}
export type PlanMode = "hole" | "shot" | "compare" | "strategy";
export interface PlanBall {
  point: Sample;
  greenHole?: number | null;
  lie: string;
}
export interface PlanProps {
  mode: PlanMode;
  onMode: (mode: PlanMode) => void;
  ball: PlanBall | null;
  pin: Sample | null;
  onBall: (point: { easting: number; northing: number; surface_class: string } | null) => void;
  miss: GolferMiss;
  golfer: ReactNode;
  onWind: (value: string) => void;
  onWindFrom: (value: string) => void;
  clubs: Club[];
  hole: number;
  online: boolean;
  onScene: (value: PlanScene | null) => void;
  onZones: (value: ZoneScene | null) => void;
  onFit: () => void;
  wind: string;
  windFrom: string;
}

export default function PlanPanel(props: PlanProps) {
  const modes = [
    ["hole", "Auto plan"],
    ["shot", "Auto shot"],
    ["compare", "Compare two plans"],
    ["strategy", "Course strategy"],
  ] as const;
  return (
    <>
      <div className="two plan-toggle" role="group" aria-label="Hole planning">
        {modes.map(([mode, name]) => (
          <button
            key={mode}
            aria-pressed={props.mode === mode}
            onClick={() => {
              if (props.mode !== mode) props.onMode(mode);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {props.mode === "compare" ? (
        <ComparePanel key={props.hole} {...props} />
      ) : props.mode === "strategy" ? (
        <StrategyMapPanel key={props.hole} {...props} />
      ) : (
        <SimulatePanel key={props.mode + props.hole} {...props} />
      )}
    </>
  );
}

function ComparePanel({ clubs, hole, pin, ball, online, onScene, onFit, wind, windFrom }: PlanProps) {
  const bag = clubs.filter((c) => c.typical_carry_yd);
  if (!bag.some((c) => c.id === "iron2")) bag.push(iron);
  const [inputs, setInputs] = useState(() => [
    preset(bag.find((c) => c.id === "driver") ?? bag[0]),
    preset(bag.find((c) => c.id === "iron2")!),
  ]);
  const [exploring, setExploring] = useState(false);
  const [practice, setPractice] = useState(false);
  const [count, setCount] = useState("24");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Comparison | null>(null);
  const [ids, setIds] = useState([0, 0]);
  const [[side, index], choose] = useState([0, 0]);
  const [seed, setSeed] = useState(7);
  const [running, setRunning] = useState<AbortController | null>(null);
  useEffect(() => () => running?.abort(), [running]);
  const clear = () => {
    setResult(null);
    onScene(null);
    setError("");
  };
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!result) return;
    const ctl = new AbortController();
    const trials = result.plans.map((p, i) => p.trials[ids[i]]);
    const step = trials[side].shots[index];
    const aims = result.plans.map((p) => p.tee_aim);
    const scene = { trials, aims, pin: result.pin, side, index, choose: (s: number, i: number) => choose([s, i]) };
    onScene({ ...scene, cloud: null });
    setError("");
    setLoading(!!step);
    // Tee outcomes use the planning sample that defined the displayed center.
    // The trial's original request and path remain intact for replay.
    const sample = step?.phase === "Tee" ? { count: aims[side].count, seed: aims[side].seed } : { count: 64 };
    if (step)
      requestCloud({ ...step.request, ...sample }, ctl.signal)
        .then((cloud) => {
          if (!ctl.signal.aborted) onScene({ ...scene, cloud });
        })
        .catch((err) => {
          if (!ctl.signal.aborted) setError(String(err));
        })
        .finally(() => {
          if (!ctl.signal.aborted) setLoading(false);
        });
    return () => ctl.abort();
  }, [result, ids, side, index, onScene]);
  async function run() {
    const controller = new AbortController();
    setRunning(controller);
    setBusy(true);
    clear();
    try {
      const value = await fetchJson<Comparison>("/api/compare", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hole,
          practice_putts: practice,
          count: Number(count),
          seed,
          wind_speed_m_s: Number(wind),
          wind_from_deg: Number(windFrom),
          plans: inputs.map((p) => ({ ...p, mishit: Number(p.mishit) / 100 })),
        }),
      });
      if (controller.signal.aborted) return;
      setIds(value.plans.map((p) => p.selected));
      choose([0, 0]);
      setResult(value);
      onFit();
    } catch (err) {
      if (!controller.signal.aborted) setError(String(err));
    } finally {
      setBusy(false);
    }
  }
  const valid = inputs.every(
    (p) =>
      Object.values(p).every((v) => v.trim() !== "") &&
      +p.mishit >= 0 &&
      +p.mishit <= 100 &&
      Math.abs(+p.offset) <= 90 &&
      +p.lateral >= 0 &&
      +p.lateral <= 100 &&
      +p.carry >= 5 &&
      +p.carry <= Number(bag.find((c) => c.id === p.club_id)?.max_carry_yd),
  );
  return (
    <section className="mode-panel planner">
      <div className="kicker">Hole {hole} · mapped tee</div>
      <h2>Compare plans</h2>
      {online && (exploring ? (
        <GreenExplorer courseId={new URLSearchParams(window.location.search).get("course") || "sand-ridge"}
          hole={hole} initialBall={greenBookPoint(ball?.point)} initialCup={greenBookPoint(pin)}
          onClose={() => setExploring(false)} />
      ) : (
        <button type="button" className="ge-open" onClick={() => setExploring(true)}>Explore practice putts</button>
      ))}
      <details className="plan-setup" open={!result}>
        <summary>
          {result
            ? `Edit plans · ${count} trials · ${practice ? "practice putts" : "assumed putts"}`
            : "Set up two opening shots"}
        </summary>
        <p className="note">
          Card tees change listed yards only. Both plans use the mapped tee, pin and wind ({wind} m/s from {windFrom}°).
          Fairway aim checks the club’s landing zone and hazards. Driver gives more weight to distance gained.
        </p>
        <fieldset disabled={busy}>
          <div className="two">
            {inputs.map((p, i) => {
              const club = bag.find((c) => c.id === p.club_id)!;
              const update = (next: typeof p) => {
                clear();
                setInputs(inputs.map((item, j) => (i === j ? next : item)));
              };
              return (
                <div key={i} className="plan-card" style={{ borderTopColor: planColors[i] }}>
                  <label>
                    Plan {i ? "B" : "A"}
                    <select
                      value={p.club_id}
                      onChange={(e) => update(preset(bag.find((c) => c.id === e.target.value)!))}
                    >
                      {bag.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Tee aim
                    <select
                      aria-label={i ? "Plan B tee aim" : "Plan A tee aim"}
                      value={p.aim_mode}
                      onChange={(e) => update({ ...p, aim_mode: e.target.value })}
                    >
                      <option value="fairway">Fairway first</option>
                      <option value="pin">Pin line</option>
                    </select>
                  </label>
                  <details>
                    <summary>Shot settings</summary>
                    {(["carry", "lateral", "mishit", "offset"] as const).map((key, j) => (
                      <label key={key}>
                        {["Carry · yd", "Side spread · yd", "Mishit · %", "Adjust ° · + right"][j]}
                        <input
                          type="number"
                          step="any"
                          value={p[key]}
                          onChange={(e) => update({ ...p, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                    <small>Max carry {club.max_carry_yd} yd</small>
                  </details>
                  <small>
                    {p.carry} yd · {p.offset}°
                  </small>
                </div>
              );
            })}
          </div>
          <label className="putt-switch">
            <input
              type="checkbox"
              checked={practice}
              onChange={(e) => {
                clear();
                setPractice(e.target.checked);
              }}
            />{" "}
            Simulate individual putts · experimental
          </label>
          <small>
            {practice
              ? "Coarse slope, assumed speed and direction error. Green speed is unmeasured."
              : "Assume one putt within 6 yd, two beyond."}
          </small>
          <div className="controls">
            <select
              aria-label="Trials per strategy"
              value={count}
              onChange={(e) => {
                clear();
                setCount(e.target.value);
              }}
            >
              {[12, 24, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n} trials
                </option>
              ))}
            </select>
            <button className="primary" disabled={!online || !valid} onClick={run}>
              {busy ? "Playing both…" : "Compare plans"}
            </button>
          </div>
          {!valid && (
            <p className="error">
              Use 5 yd to the club maximum, 0–100 yd side spread, 0–100% mishits and aim within ±90°.
            </p>
          )}
        </fieldset>
      </details>
      {busy && <button onClick={() => running?.abort()}>Cancel</button>}
      {!online && <small>Connect the matching course server to compare.</small>}
      {error && <p className="error">{error}</p>}
      {result && (
        <>
          <div className="verdict">
            <div className="kicker">
              Paired scoring · {result.pairs}/{result.count} finished pairs
            </div>
            <strong>
              {result.gained == null
                ? "No complete pairs"
                : result.gained === 0
                  ? "Level on average"
                  : `Plan ${result.gained > 0 ? "A" : "B"} gained ${Math.abs(result.gained).toFixed(2)} strokes`}
            </strong>
            <small>
              Estimated vs the other plan ·{" "}
              {result.standard_error != null
                ? `standard error ${result.standard_error.toFixed(2)} strokes`
                : "too few pairs"}
            </small>
            <small>
              A wins {result.a_wins} · B wins {result.b_wins} · ties {result.pairs - result.a_wins - result.b_wins}
            </small>
          </div>
          {result.pairs < result.count && (
            <p className="error" role="status">
              Unfinished trials are excluded from scores. This can favor a plan that fails more often.
              {practice && " Try assumed putts if coarse slopes prevent a finish."}
            </p>
          )}
          {result.plans.map(({ tee_aim, trials, name }, i) => {
            const start = trials.find((trial) => trial.shots.length)?.shots[0].shot.start;
            if (!start || !tee_aim.target || ["fairway", "green"].includes(tee_aim.target.surface)) return null;
            const toPin = yard(Math.hypot(result.pin.x - start.local_x_m, result.pin.z - start.local_z_m));
            const surface =
              tee_aim.target.surface === "unknown" ? "unmapped ground" : tee_aim.target.surface.replaceAll("_", " ");
            return (
              <small key={i} className="risk-note aim-warning">
                {i ? "B" : "A"} · {name} centers on {surface}.{" "}
                {Number(inputs[i].carry) > toPin
                  ? `Carry is ${inputs[i].carry} yd with ${toPin} yd to the pin. Try a shorter club.`
                  : "Try a different tee line or club."}
              </small>
            );
          })}
          {result.plans.some((p) => p.stats.tee_surfaces.unknown > 0) && (
            <small className="risk-note">
              Unmapped tee finishes cost one stroke. Play continues from the nearest mapped, playable point.
            </small>
          )}
          <table className="comparison">
            <thead>
              <tr>
                <th>Hole {hole}</th>
                {result.plans.map((p, i) => (
                  <th key={i} style={{ color: planColors[i] }}>
                    {i ? "B" : "A"} · {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                "Mean strokes",
                "Aim from pin line",
                "Tee fairway",
                "Tee bunker",
                "90th percentile",
                "Worst score",
                "Over par",
                "Any penalty",
                "Unmapped tee",
                "Unfinished",
              ].map((label, j) => (
                <tr key={label}>
                  <th>{label}</th>
                  {result.plans.map(({ stats: s }, i) => (
                    <td key={i}>
                      {[
                        s.mean?.toFixed(2),
                        angleLabel(result.plans[i].tee_aim.offset_deg),
                        percent((s.tee_surfaces.fairway ?? 0) / result.count),
                        percent((s.tee_surfaces.bunker ?? 0) / result.count),
                        s.p90,
                        s.worst,
                        s.finished && s.over_par != null ? percent(s.over_par / s.finished) : "—",
                        percent(s.penalty_holes / result.count),
                        percent((s.tee_surfaces.unknown ?? 0) / result.count),
                        s.unfinished,
                      ][j] ?? "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            Tee rates use {result.count} hole trials. The ring marks the median finish from a separate set of{" "}
            {result.plans[side].tee_aim.count} planning draws. Numbered markers show one trial’s finishes.
          </small>
          <details className="section">
            <summary>Score distribution & tee outcomes</summary>
            {result.plans.map((plan, i) => (
              <div key={i}>
                <h3 style={{ color: planColors[i] }}>
                  {i ? "B" : "A"} · {plan.name}
                </h3>
                {Object.entries(plan.stats.scores).map(([s, n]) => (
                  <div key={s} className="score-row">
                    {s}
                    <i style={{ width: percent((n / plan.stats.finished) * 0.7), background: planColors[i] }} />
                    {percent(n / plan.stats.finished)}
                  </div>
                ))}
                <small>Tee rests</small>
                <SurfaceBar counts={plan.stats.tee_surfaces} />
              </div>
            ))}
            <button
              onClick={() => {
                clear();
                setSeed(seed + 1);
              }}
            >
              New draw · current seed {seed}
            </button>
          </details>
          <h3>Replay a trial</h3>
          <p className="note">
            Select a shot for its dispersion. The tee uses the same planning sample across trials. A dashed pink line
            marks a penalty drop.
          </p>
          {result.plans.map((plan, i) => {
            const t = plan.trials[ids[i]];
            return (
              <div className="trial" key={i}>
                <label style={{ color: planColors[i] }}>
                  {i ? "B" : "A"} · {plan.name}
                  <select
                    value={ids[i]}
                    onChange={(e) => {
                      setIds(ids.map((v, j) => (i === j ? +e.target.value : v)));
                      choose([i, 0]);
                    }}
                  >
                    {plan.trials.map((trial, j) => (
                      <option key={j} value={j}>
                        Trial {j + 1} · {trial.score ?? "unfinished"}
                        {trial.penalties ? " · penalty" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {t.shots.map((s, j) => (
                  <button
                    key={j}
                    className="shot-jump"
                    aria-pressed={side === i && index === j}
                    onClick={() => choose([i, j])}
                  >
                    {j + 1} · {s.phase} · {s.club}{" "}
                    <b>{s.phase === "Putt" ? s.shot.total_m?.toFixed(1) + " m" : yard(s.shot.carry_m) + " yd"}</b>
                    <small>
                      {s.lie} → {s.shot.rest.surface_class} ·{" "}
                      {s.phase === "Putt"
                        ? s.shot.distance_remaining_m?.toFixed(2) + " m"
                        : yard(s.shot.distance_remaining_m ?? 0) + " yd"}{" "}
                      left
                    </small>
                    {s.shot.rest.surface_class === "unknown" && (
                      <small className="risk-note">{dropLabel(s.shot)}</small>
                    )}
                    {["water", "wetland", "wetlands"].includes(s.shot.rest.surface_class) && (
                      <small className="risk-note">+1 · replay from previous lie</small>
                    )}
                  </button>
                ))}
                {t.putts != null ? (
                  practice ? (
                    <small>{t.putts} simulated putts · holed</small>
                  ) : (
                    <button
                      className="shot-jump"
                      aria-pressed={side === i && index === t.shots.length}
                      onClick={() => choose([i, t.shots.length])}
                    >
                      {t.putts} assumed putt{t.putts === 1 ? "" : "s"} · direct guide to pin
                    </button>
                  )
                ) : (
                  <small>Unfinished · no score assigned</small>
                )}
              </div>
            );
          })}
          {loading && <small>Sampling selected shot…</small>}
          <small>
            Green footprint {Math.round(result.green_m2)} m² · penalties use all trials. Scores exclude unfinished
            holes.
          </small>
        </>
      )}
      <details className="section">
        <summary>Model assumptions</summary>
        <p>
          Club distances and dispersion are provisional, including the editable 2-iron. Each pair shares random seeds.
          Shots use the terrain, mapped surfaces and wind. Follow-ups use the nearest carry adjusted for lie, with
          partial wedges in 5 yd steps. Water adds a stroke and a replay. Unmapped finishes add one stroke with a drop
          on the closest mapped playable surface, including sand. Stop after eight swings or five practice putts. The
          standard dotted putting guide shows direction only. Experimental rolls use terrain slope, assumed green
          friction 0.10, 10% pace spread and 1.5° aim spread. Shot adjustments are relative to the selected tee line. No
          field calibration or tour benchmark.
        </p>
      </details>
    </section>
  );
}
