import { useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { dropLabel, playOutcome, yard, type XY } from "../outcomes";
import { requestCloud } from "../round";
import type { PlanBall, PlanProps, Trial } from "./PlanPanel";

interface Option {
  club: string;
  length_m: number;
  offset_deg: number;
  expected_strokes: number;
  water: number;
  unknown: number;
  completed: number;
}
export interface Decision extends Option {
  request: Record<string, unknown>;
  aim: XY;
  target: XY & { surface: string };
  count: number;
  seed: number;
  screened: number;
  green: number;
  alternatives: Option[];
}
interface Simulation {
  shot_number?: number;
  projected_score?: number;
  trial: Trial;
  pin: XY;
  par: number | null;
  seed: number;
}

function offset(deg: number) {
  return deg ? Math.abs(deg) + "° " + (deg > 0 ? "right" : "left") : "At pin";
}

function Recommendation({ trial, index, number }: { trial: Trial; index: number; number: number }) {
  const { shot, lie, decision: d } = trial.shots[index];
  if (!d) return null;
  const distance = Math.hypot(d.target.x - shot.start.local_x_m, d.target.z - shot.start.local_z_m);
  const aimRange = Math.hypot(d.aim.x - shot.start.local_x_m, d.aim.z - shot.start.local_z_m);
  const side = Math.abs(yard(aimRange * Math.sin((d.offset_deg * Math.PI) / 180)));
  return (
    <>
      <div className="verdict auto-pick">
        <div className="kicker">
          Shot {number} · {lie.replaceAll("_", " ")}
        </div>
        <strong>
          {d.club} · {yard(d.length_m)} yd swing
        </strong>
        <span>
          {d.offset_deg ? `Aim ${offset(d.offset_deg)} of the pin line` : "Aim at the pin"}
          {side > 0 && ` (≈${side} yd across)`}
        </span>
        <small>
          Median finish · {yard(distance)} yd · {d.target.surface.replaceAll("_", " ")}
        </small>
        <div className="plan-rates">
          <span>
            <b>{d.expected_strokes.toFixed(2)}</b>Est. strokes
          </span>
          <span>
            <b>
              {d.water}/{d.completed}
            </b>
            Water
          </span>
          <span>
            <b>
              {d.unknown}/{d.completed}
            </b>
            Unmapped
          </span>
        </div>
        <small>
          Estimated strokes include this swing. {d.green}/{d.completed} finished on the green.
        </small>
        {d.completed < d.count && <small className="risk-note">{d.count - d.completed} incomplete draws.</small>}
      </div>
      <details className="plan-setup">
        <summary>Why this shot? · {d.screened.toLocaleString()} lines screened</summary>
        <p className="note">
          Lowest estimated strokes among the finalists. Each finish gets its own follow-up estimate. Water costs a
          stroke and a replay. Unmapped misses cost a stroke and a drop.
        </p>
        <table className="comparison">
          <thead>
            <tr>
              <th>Club &amp; aim</th>
              <th>Water</th>
              <th>Unmapped</th>
              <th>Est.</th>
            </tr>
          </thead>
          <tbody>
            {[d, ...d.alternatives].map((o, i) => (
              <tr key={i}>
                <th>
                  {o.club}
                  <small>
                    {yard(o.length_m)} yd · {offset(o.offset_deg)}
                  </small>
                </th>
                <td>
                  {o.water}/{o.completed}
                </td>
                <td>
                  {o.unknown}/{o.completed}
                </td>
                <td>{o.expected_strokes.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small>{d.count} draws per line. Small differences can be sampling noise.</small>
      </details>
    </>
  );
}

function shotIssue(ball: PlanBall | null, validStroke: boolean) {
  if (!ball) return "Tap your ball’s location on the map.";
  if (ball.point.elevation == null) return "Pick a position on valid terrain.";
  if (ball.lie === "water") return "Pick your replay or drop position outside the water.";
  if (ball.lie === "unknown") return "Unmapped ground. Pick a mapped lie or drop position.";
  if (!validStroke) return "Enter a positive whole shot number.";
  return "";
}

export function SimulatePanel({
  mode,
  ball,
  pin,
  onBall,
  clubs,
  miss,
  golfer,
  hole,
  online,
  wind,
  windFrom,
  onWind,
  onWindFrom,
  onFit,
  onScene,
}: PlanProps) {
  const single = mode === "shot";
  const [stroke, setStroke] = useState("2");
  const number = Number(stroke);
  const validStroke = Number.isSafeInteger(number) && number > 0;
  const distance =
    ball && pin ? yard(Math.hypot(ball.point.easting - pin.easting, ball.point.northing - pin.northing)) : null;
  const issue = shotIssue(ball, validStroke);
  const continuationSeed = useRef(7);
  const [result, setResult] = useState<Simulation | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);
  const setup = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    setResult(null);
    setBusy(false);
    setError("");
    onScene(null);
    return () => running.current?.abort();
  }, [clubs, miss, wind, windFrom, onScene, ball, stroke]);

  useEffect(() => {
    if (!result?.trial.shots.length) return;
    const { trial, pin } = result;
    const decision = trial.shots[index].decision!;
    const ctl = new AbortController();
    const scene = {
      shotNumber: result.shot_number,
      pin,
      index,
      trials: [trial],
      side: 0,
      aims: [decision],
      choose: (_: number, next: number) => setIndex(next),
    };
    onScene({ ...scene, cloud: null });
    setError("");
    requestCloud(decision.request, ctl.signal)
      .then((cloud) => {
        if (!ctl.signal.aborted) onScene({ ...scene, cloud });
      })
      .catch((err) => {
        if (!ctl.signal.aborted) setError(String(err));
      });
    return () => ctl.abort();
  }, [result, index, onScene]);

  async function run() {
    if (single && issue) return;
    const ctl = new AbortController();
    running.current = ctl;
    setBusy(true);
    setError("");
    if (setup.current) setup.current.open = false;
    try {
      const value = await fetchJson<Simulation>(single ? "/api/simulate-shot" : "/api/simulate-hole", {
        method: "POST",
        signal: ctl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hole,
          ...(single && ball
            ? { easting: ball.point.easting, northing: ball.point.northing, shot_number: number }
            : {}),
          seed: result ? result.seed + 10 : continuationSeed.current,
          club_ranges: Object.fromEntries(clubs.map((club) => [club.id, club])),
          miss,
          wind_speed_m_s: Number(wind),
          wind_from_deg: Number(windFrom),
        }),
      });
      if (ctl.signal.aborted) return;
      setIndex(0);
      setResult(value);
      if (!single) onFit();
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === running.current) setBusy(false);
    }
  }

  const trial = result?.trial;
  const shot = trial?.shots[0]?.shot;
  const outcome = shot && playOutcome(shot);
  const nextNumber = number + 1 + (outcome?.penalty ?? 0);
  return (
    <section className="mode-panel planner simulator">
      <div className="kicker">
        Hole {hole} · {single ? "Auto shot" : "mapped tee"}
        {result?.par ? ` · par ${result.par}` : ""}
      </div>
      {single ? (
        <div className="shot-setup">
          <h2>
            {ball
              ? `${ball.lie.replaceAll("_", " ")}${distance != null ? " · " + distance + " yd to pin" : ""}`
              : "Where’s your ball?"}
          </h2>
          <label htmlFor="shot-number">Shot number</label>
          <div className="stroke-control">
            <button
              aria-label="Previous shot number"
              disabled={!validStroke || number <= 1}
              onClick={() => setStroke(String(number - 1))}
            >
              −
            </button>
            <input
              id="shot-number"
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              value={stroke}
              onChange={(e) => setStroke(e.target.value)}
            />
            <button aria-label="Next shot number" onClick={() => setStroke(String(validStroke ? number + 1 : 1))}>
              +
            </button>
            {ball && (
              <button className="clear-ball" onClick={() => onBall(null)}>
                Clear ball
              </button>
            )}
          </div>
          {issue ? (
            <small role="status" className={ball ? "risk-note" : ""}>
              {issue}
            </small>
          ) : (
            <small>Count prior penalties. Tap the map again to move the ball.</small>
          )}
        </div>
      ) : (
        !trial && (
          <>
            <h2>Plan every shot</h2>
            <p className="note">
              Compare clubs and aim points with your dispersion, then play one simulated hole. Each new lie gets a fresh
              recommendation.
            </p>
          </>
        )
      )}
      <details ref={setup} className="plan-setup">
        <summary>
          Golfer &amp; wind · {wind} m/s from {windFrom}°
        </summary>
        <div className="two">
          <label>
            Wind · m/s
            <input type="number" min="0" max="40" value={wind} onChange={(e) => onWind(e.target.value)} />
          </label>
          <label>
            From · degrees
            <input type="number" value={windFrom} onChange={(e) => onWindFrom(e.target.value)} />
          </label>
        </div>
        {golfer}
        <small>Edits apply immediately. Save golfer to keep them for later.</small>
      </details>
      <div className="controls">
        <button
          className="primary"
          disabled={busy || !online || !wind || !windFrom || (single && !!issue)}
          onClick={run}
        >
          {busy
            ? "Testing clubs and aim points…"
            : trial
              ? "Simulate again"
              : single
                ? "Simulate auto shot"
                : "Simulate hole"}
        </button>
        {busy && <button onClick={() => running.current?.abort()}>Cancel</button>}
      </div>
      {!online && <small>Connect the matching course server to simulate.</small>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {trial &&
        result &&
        (shot ? (
          <>
            <Recommendation trial={trial} index={index} number={result.shot_number ?? index + 1} />
            <small>Gold ring = aim · white diamond = median finish · numbers = simulated finishes</small>
            {single ? (
              <>
                <h3>Projected hole score · {result.projected_score?.toFixed(2)}</h3>
                <small>{number - 1} already taken + estimated strokes from here</small>
                <h3>One simulated finish</h3>
                <p className="note">
                  {yard(shot.carry_m)} yd carry → {shot.rest.surface_class.replaceAll("_", " ")} ·{" "}
                  {yard(shot.distance_remaining_m ?? 0)} yd left
                </p>
                {outcome?.penalty === 1 && (
                  <small className="risk-note">{dropLabel(shot) || "+1 · replay from previous lie"}</small>
                )}
                {trial.score != null ? (
                  <small>
                    Score {trial.score} with {trial.putts} assumed putt{trial.putts === 1 ? "" : "s"}
                  </small>
                ) : (
                  outcome &&
                  (outcome.replay || outcome.next) && (
                    <button
                      className="next-shot"
                      onClick={() => {
                        continuationSeed.current = result.seed + 1;
                        setStroke(String(nextNumber));
                        if (!outcome.replay) onBall(outcome.next);
                      }}
                    >
                      {outcome.replay ? "Replay" : shot.drop ? "Use drop" : "Use finish"} for shot {nextNumber}
                    </button>
                  )
                )}
              </>
            ) : (
              <>
                <h3>Simulated score · {trial.score ?? "unfinished"}</h3>
                <small>
                  {trial.shots.length} swings · {trial.penalties} penalties · {trial.putts ?? "—"} assumed putts
                </small>
                {trial.shots.map(({ shot, club, decision }, i) => (
                  <button key={i} className="shot-jump" aria-pressed={i === index} onClick={() => setIndex(i)}>
                    {i + 1} · {club} <b>{offset(decision!.offset_deg)}</b>
                    <small>
                      {yard(shot.carry_m)} yd carry → {shot.rest.surface_class.replaceAll("_", " ")} ·{" "}
                      {yard(shot.distance_remaining_m ?? 0)} yd left
                    </small>
                    {playOutcome(shot).penalty > 0 && (
                      <small className="risk-note">{dropLabel(shot) || "+1 · replay from previous lie"}</small>
                    )}
                  </button>
                ))}
                {trial.score == null && (
                  <small className="risk-note">Swing limit reached or no playable continuation.</small>
                )}
              </>
            )}
          </>
        ) : (
          <div className="verdict auto-pick">
            <div className="kicker">Shot {number} · green</div>
            <strong>Putter · {distance} yd to pin</strong>
            <span>
              {trial.putts} assumed putt{trial.putts === 1 ? "" : "s"} · projected score {trial.score}
            </span>
            <small>The line points to the pin. Auto plan assumes putts without modeling break.</small>
          </div>
        ))}
      <details className="section">
        <summary>How the estimate works</summary>
        <p className="note">
          Swing yards are the intended carry on flat ground before lie, wind and roll. The search screens full swings,
          layups and partial wedges. Finalists use terrain, wind and your shot spread. A simpler projection compares
          follow-ups and estimates later strokes by lie and distance. Execution uses a separate draw. At your execution
          rate it takes the middle carry of nine draws. Otherwise it plays one random shot. Assume one putt within 6 yd
          and two beyond. {single ? "Auto shot plays one swing." : "Stop after eight swings."} These are model estimates
          with provisional club data.
        </p>
      </details>
    </section>
  );
}
