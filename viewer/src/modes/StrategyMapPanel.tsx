import { useEffect, useMemo, useState } from "react";
import { yard } from "../outcomes";
import {
  currentReply,
  pinDistanceText,
  reachText,
  startZoneLoad,
  strokesText,
  ZONE_GOLFERS,
  ZONE_STAGES,
  zoneRequest,
  zoneStyle,
  type ZoneGolfer,
  type ZoneReply,
  type ZoneStageId,
} from "../strategyZones";
import { InfoDisclosure } from "./InfoDisclosure";
import type { PlanProps } from "./PlanPanel";
import "./panels.css";

const groups = [
  ["best", "Best"],
  ["avoid", "Avoid"],
] as const;

export function StrategyMapPanel({
  clubs,
  miss,
  golfer,
  hole,
  online,
  pin,
  wind,
  windFrom,
  onWind,
  onWindFrom,
  onZones,
}: PlanProps) {
  const [profile, setProfile] = useState<ZoneGolfer>("own");
  const [stageId, setStageId] = useState<ZoneStageId>("tee");
  const [show, setShow] = useState({ best: true, avoid: true });
  const [selected, setSelected] = useState<string | null>(null);
  const [reply, setReply] = useState<ZoneReply | null>(null);
  const [attempt, setAttempt] = useState(0);

  const { payload, problem } = zoneRequest({ hole, clubs, miss, wind, windFrom, golfer: profile });
  // The server reads the pin itself, so a moved pin must change the key too.
  const key = JSON.stringify([attempt, pin && [pin.easting, pin.northing], payload]);
  useEffect(() => {
    setSelected(null);
    if (!online || !payload) return;
    let cancel = () => {};
    // Wait for typing to settle. Old zones are already hidden by the key.
    const timer = setTimeout(() => {
      cancel = startZoneLoad(key, hole, payload, setReply);
    }, 400);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [key, payload, hole, online]);

  const view = online && payload ? currentReply(key, reply) : null;
  const map = view?.map ?? null;
  const state = !online ? "offline" : problem ? "invalid" : !view ? "loading" : view.error ? "error" : "ready";
  const stage = map?.stages.find((item) => item.id === stageId);
  const zones = useMemo(() => stage?.zones.filter((zone) => show[zone.group]) ?? [], [stage, show]);

  useEffect(() => {
    onZones(map ? { hole, zones, selected, choose: setSelected } : null);
  }, [map, hole, zones, selected, onZones]);
  useEffect(() => () => onZones(null), [onZones]);

  return (
    <section className="mode-panel planner strategy-map gs-panel"data-state={state} data-hole={hole}>
      <div className="kicker">
        Hole {hole} · mapped tee{map?.par ? ` · par ${map.par}` : ""}
      </div>
      <h2>Course strategy</h2>
      <InfoDisclosure badge="Unverified map" label="Trees are not scored" tone="warn">
        <p>
          Model estimates based on unverified mapping. Trees add no strokes. They may be unmapped and heights are
          unknown, so check for a clear line yourself.
        </p>
      </InfoDisclosure>
      <h3>Shot</h3>
      <div className="segment" role="group" aria-label="Shot stage">
        {ZONE_STAGES.map(([id, name]) => (
          <button
            key={id}
            data-stage={id}
            aria-pressed={stageId === id}
            disabled={!!map && !map.stages.some((item) => item.id === id)}
            onClick={() => setStageId(id)}
          >
            {name}
          </button>
        ))}
      </div>
      <h3>Golfer · driver total</h3>
      <div className="segment" role="group" aria-label="Golfer distance">
        {ZONE_GOLFERS.map(([id, name]) => (
          <button key={id} data-golfer={id} aria-pressed={profile === id} onClick={() => setProfile(id)}>
            {name}
          </button>
        ))}
      </div>
      {profile !== "own" && (
        <small>Scales every club and its spread in your bag to a {profile} yd driver total, including roll.</small>
      )}
      <h3>Zones</h3>
      <div className="segment" role="group" aria-label="Zones shown">
        {groups.map(([group, name]) => (
          <button
            key={group}
            data-group={group}
            aria-pressed={show[group]}
            onClick={() => setShow({ ...show, [group]: !show[group] })}
          >
            {group === "best" ? "✓" : "✕"} {name}
          </button>
        ))}
      </div>
      <details className="plan-setup">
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
        <small>Edits clear the map and request new zones.</small>
      </details>

      {state === "offline" && <p role="status">Connect the matching course server to see strategy zones.</p>}
      {state === "invalid" && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      {state === "loading" && <p role="status">Estimating zones…</p>}
      {view?.error && (
        <div role="alert" className="error">
          {view.error} <button onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </div>
      )}
      {map && !stage && (
        <p role="status">{map.reason ? `${map.reason}.` : "This shot does not apply to the hole and golfer."}</p>
      )}
      {stage && (
        <>
          <small>
            {stage.startToPinM != null &&
              (stageId === "tee"
                ? `From the mapped tee, ${yard(stage.startToPinM)} yd to the pin. `
                : stageId === "greenside"
                  ? `Within 44 yd of the pin, for a shot from ${yard(stage.startToPinM)} yd. `
                  : `From the leading target of the shot before, ${yard(stage.startToPinM)} yd to the pin. `)}
            {stage.typicalStrokes != null &&
              `A typical reachable position takes about ${stage.typicalStrokes.toFixed(2)} more strokes to finish.`}
          </small>
          {stage.reason && <p className="risk-note">{stage.reason}.</p>}
          {groups.map(([group, name]) => {
            if (!show[group]) return null;
            const items = zones.filter((zone) => zone.group === group);
            return (
              <div key={group} className="zone-group" data-list={group}>
                <h3>{name} places</h3>
                {!items.length && <small>None found for this shot.</small>}
                <ol className="zone-list">
                  {items.map((zone) => {
                    const style = zoneStyle(zone);
                    const active = selected === zone.id;
                    const reach = reachText(zone, clubs);
                    return (
                      <li key={zone.id}>
                        <button
                          className="shot-jump"
                          data-zone={zone.id}
                          aria-pressed={active}
                          aria-expanded={active}
                          onClick={() => setSelected(zone.id)}
                        >
                          <span style={{ color: style.color }}>{style.label}</span> {zone.title}
                          <small>
                            {pinDistanceText(zone)} · {strokesText(zone.deltaStrokes)}
                          </small>
                          {zone.lowConfidence && <small className="risk-note">Low confidence</small>}
                        </button>
                        {active && (
                          <div className="zone-detail">
                            <ul>
                              {zone.reasons.map((reason) => (
                                <li key={reason}>{reason}</li>
                              ))}
                            </ul>
                            {reach && <small>{reach}</small>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </>
      )}
      <details className="section">
        <summary>How zones are estimated</summary>
        <p className="note">
          Best areas have low estimated strokes to finish. Avoid areas include water, sand, unmapped ground and costly
          positions. Compare strokes within one shot, not between shots. Selecting a zone shows its representative
          point. Small differences can be model noise. This is not measured course data.
        </p>
        {map?.assumptions.map((line) => (
          <p key={line} className="note">
            {line}
          </p>
        ))}
      </details>
    </section>
  );
}
