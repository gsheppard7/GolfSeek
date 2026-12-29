import { useEffect, useRef, useState } from "react";
import type { Sample } from "../geo";
import { percent, planColors, yard } from "../outcomes";
import { requestCloud } from "../round";
import { SHOT_ASSUMPTION_WARNING, type HoleShotCloud } from "../shot";
import { InfoDisclosure } from "./InfoDisclosure";
import "./panels.css";
import {
  browseClubsApi,
  type BrowsedClub,
  type BrowseClubsResponse,
  type OptimalZonesResponse,
  type ShotBrowserOverlay,
} from "../plannerApi";

function angleLabel(degrees: number) {
  if (!degrees) return "At target";
  return `${Math.abs(degrees).toFixed(1)}° ${degrees > 0 ? "R" : "L"}`;
}

export function ShotSimulatorPanel({
  hole,
  par,
  playerId,
  playerName,
  ball,
  target,
  targetMode,
  pickMode,
  onPickMode,
  onTargetMode,
  onUseTee,
  onClearBall,
  wind,
  windFrom,
  onWind,
  onWindFrom,
  online,
  onOverlay,
  onOptimalZones,
  onPreviewCloud,
}: {
  hole: number;
  par: number | null;
  playerId: string;
  playerName: string;
  ball: Sample | null;
  target: Sample | null;
  targetMode: "pin" | "custom";
  pickMode: "ball" | "target";
  onPickMode: (m: "ball" | "target") => void;
  onTargetMode: (m: "pin" | "custom") => void;
  onUseTee: () => void;
  onClearBall: () => void;
  wind: string;
  windFrom: string;
  onWind: (v: string) => void;
  onWindFrom: (v: string) => void;
  online: boolean;
  onOverlay: (overlay: ShotBrowserOverlay | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  onPreviewCloud: (cloud: HoleShotCloud | null) => void;
}) {
  const [lieOverride, setLieOverride] = useState("");
  const [aimMode, setAimMode] = useState<"fairway" | "pin">("fairway");
  const [busy, setBusy] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<BrowseClubsResponse | null>(null);
  const [compareA, setCompareA] = useState<string>("");
  const [compareB, setCompareB] = useState<string>("");
  const [activeClub, setActiveClub] = useState<string>("");
  const [showIdeal, setShowIdeal] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const cloudAbortRef = useRef<AbortController | null>(null);

  // Clear stale results when key inputs move.
  useEffect(() => {
    setResult(null);
    onOverlay(null);
    onOptimalZones(null);
    onPreviewCloud(null);
    setError("");
    return () => {
      abortRef.current?.abort();
      cloudAbortRef.current?.abort();
    };
  }, [ball?.easting, ball?.northing, target?.easting, target?.northing, wind, windFrom, playerId, hole, targetMode, lieOverride, aimMode]);

  // Draw overlay for Compare A, Compare B, and Optimal / Ideal shot.
  useEffect(() => {
    if (!result) return;
    const clubA = result.clubs.find((c) => c.club_id === compareA);
    const clubB = result.clubs.find((c) => c.club_id === compareB);
    const overlays: ShotBrowserOverlay["clubs"] = [];
    if (clubA) {
      overlays.push({
        label: `A · ${clubA.club_name}`,
        color: planColors[0],
        aim: clubA.aim_point,
        target: clubA.median_target,
        isOptimal: clubA.optimal,
      });
    }
    if (clubB && clubB.club_id !== clubA?.club_id) {
      overlays.push({
        label: `B · ${clubB.club_name}`,
        color: planColors[1],
        aim: clubB.aim_point,
        target: clubB.median_target,
        isOptimal: clubB.optimal,
      });
    }
    if (!overlays.some((o) => o.isOptimal)) {
      overlays.push({
        label: `★ Optimal · ${result.optimal.club_name}`,
        color: planColors[2],
        aim: result.optimal.aim_point,
        target: result.optimal.median_target,
        isOptimal: true,
      });
    }
    onOverlay({
      start: { x: result.start.x, z: result.start.z },
      target: { x: result.target.x, z: result.target.z },
      clubs: overlays,
      idealShot: showIdeal ? result.optimal.ideal_shot : null,
    });
  }, [result, compareA, compareB, showIdeal, onOverlay]);

  // Load detailed dispersion cloud for whichever club the user selects.
  useEffect(() => {
    if (!result || !activeClub) return;
    const entry = result.clubs.find((c) => c.club_id === activeClub);
    if (!entry) return;
    cloudAbortRef.current?.abort();
    const ctl = new AbortController();
    cloudAbortRef.current = ctl;
    setCloudBusy(true);
    requestCloud({ ...entry.request, count: 64 }, ctl.signal)
      .then((cloud) => {
        if (!ctl.signal.aborted) onPreviewCloud(cloud);
      })
      .catch(() => {})
      .finally(() => {
        if (ctl === cloudAbortRef.current) setCloudBusy(false);
      });
    return () => ctl.abort();
  }, [result, activeClub, onPreviewCloud]);

  async function runBrowse() {
    if (!online || !ball) return;
    if (targetMode === "custom" && !target) {
      setError("Click the map to place a custom target, or switch Target to Pin.");
      return;
    }
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError("");
    try {
      const data = await browseClubsApi(
        {
          hole,
          player_id: playerId,
          easting: ball.easting,
          northing: ball.northing,
          ...(targetMode === "custom" && target
            ? { target_easting: target.easting, target_northing: target.northing }
            : {}),
          lie_override: lieOverride || undefined,
          aim_mode: aimMode,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      setResult(data);
      onOptimalZones(data.optimal_zones ?? null);
      const first = data.clubs[0]?.club_id ?? "";
      const second = data.clubs[1]?.club_id ?? first;
      setCompareA(first);
      setCompareB(second);
      setActiveClub(first);
      setShowIdeal(true);
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === abortRef.current) setBusy(false);
    }
  }

  const distYd =
    ball && target
      ? yard(Math.hypot(ball.easting - target.easting, ball.northing - target.northing))
      : null;

  const entryA = result?.clubs.find((c) => c.club_id === compareA) ?? null;
  const entryB = result?.clubs.find((c) => c.club_id === compareB) ?? null;

  function renderRate(val: number | null) {
    return val == null ? "—" : percent(val);
  }

  function renderDist(val: number | null) {
    return val == null ? "—" : `${yard(val)} yd`;
  }

  function renderCompareSlots(club: BrowsedClub) {
    return (
      <div className="club-row__slots">
        <button
          type="button"
          aria-label={`Compare ${club.club_name} as club A`}
          aria-pressed={compareA === club.club_id}
          style={{ borderColor: planColors[0] }}
          onClick={() => setCompareA(club.club_id)}
        >
          A
        </button>
        <button
          type="button"
          aria-label={`Compare ${club.club_name} as club B`}
          aria-pressed={compareB === club.club_id}
          style={{ borderColor: planColors[1] }}
          onClick={() => setCompareB(club.club_id)}
        >
          B
        </button>
      </div>
    );
  }

  const otherClubs = result?.clubs.filter((c) => !c.optimal) ?? [];

  return (
    <section className="mode-panel planner gs-panel">
      <div className="kicker">
        Hole {hole}
        {par ? ` · par ${par}` : ""} · {playerName}
      </div>
      <h2>Shot Simulator</h2>

      <div className="gs-step">
        <h3>
          <span className="gs-step__num">1</span> Ball
          <span className="gs-step__state">{ball ? "Placed" : "Not placed"}</span>
        </h3>
        <div className="pick-grid">
          <button type="button" aria-pressed={pickMode === "ball"} onClick={() => onPickMode("ball")}>
            {ball ? "Move ball" : "Pick ball"}
          </button>
          <button type="button" onClick={onUseTee}>
            Use tee
          </button>
          {ball && (
            <button type="button" onClick={onClearBall}>
              Clear
            </button>
          )}
        </div>
        <label>
          Lie
          <select value={lieOverride} onChange={(e) => setLieOverride(e.target.value)}>
            <option value="">Auto (map surface)</option>
            <option value="tee">Tee</option>
            <option value="fairway">Fairway</option>
            <option value="rough">Rough</option>
            <option value="deep_rough">Deep rough</option>
            <option value="bunker">Bunker</option>
          </select>
        </label>
      </div>

      <div className="gs-step">
        <h3>
          <span className="gs-step__num">2</span> Target
          <span className="gs-step__state">
            {targetMode === "pin" ? `Hole ${hole} pin` : target ? "Custom point" : "Tap the map"}
          </span>
        </h3>
        <div className="pick-grid">
          <button
            type="button"
            aria-pressed={pickMode === "target"}
            onClick={() => {
              onTargetMode("custom");
              onPickMode("target");
            }}
          >
            {targetMode === "custom" && target ? "Move target" : "Aim custom target"}
          </button>
        </div>
        <div className="two">
          <label>
            Target
            <select value={targetMode} onChange={(e) => onTargetMode(e.target.value as "pin" | "custom")}>
              <option value="pin">Hole {hole} pin</option>
              <option value="custom">Custom point</option>
            </select>
          </label>
          <label>
            Aim strategy
            <select value={aimMode} onChange={(e) => setAimMode(e.target.value as "fairway" | "pin")}>
              <option value="fairway">Smart safe line (avoid hazards)</option>
              <option value="pin">Direct at target</option>
            </select>
          </label>
        </div>
        <details className="section">
          <summary>
            Wind · {wind || 0} m/s from {windFrom || 0}°
          </summary>
          <div className="two">
            <label>
              Wind · m/s
              <input type="number" min="0" max="40" value={wind} onChange={(e) => onWind(e.target.value)} />
            </label>
            <label>
              From · deg
              <input type="number" value={windFrom} onChange={(e) => onWindFrom(e.target.value)} />
            </label>
          </div>
        </details>
      </div>

      {ball && (
        <div className="shot-context">
          <span className="shot-context__main">
            <strong>{distYd != null ? `${distYd} yd` : "—"}</strong> to {targetMode === "pin" ? "pin" : "target"}
          </span>
          {result?.elevation_change_m != null && (
            <span>
              <strong>
                {result.elevation_change_m >= 0 ? "+" : ""}
                {Math.round(result.elevation_change_m * 3.28084)} ft
              </strong>{" "}
              elev
            </span>
          )}
          {result?.lie && (
            <span>
              <strong>{result.lie.replaceAll("_", " ")}</strong>
              {result.slope ? ` · ${result.slope.slope_percent.toFixed(1)}%` : ""}
            </span>
          )}
        </div>
      )}

      <div className="controls">
        <button
          type="button"
          className="primary"
          disabled={!online || busy || !ball || (targetMode === "custom" && !target)}
          onClick={() => void runBrowse()}
        >
          {busy ? "Evaluating bag…" : result ? "Re-run clubs" : "Simulate & browse clubs"}
        </button>
        {busy && (
          <button type="button" onClick={() => abortRef.current?.abort()}>
            Cancel
          </button>
        )}
      </div>

      {!online && <small className="risk-note">Connect the matching course server to run simulations.</small>}
      {!ball && <small className="note">Tap the map or click “Use tee” to place your ball.</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {result?.lie_note && <small className="note">{result.lie_note}</small>}

      {result && (
        <>
          {/* Optimal Shot Banner */}
          <div className="verdict auto-pick">
            <div className="kicker">Optimal realistic shot · {result.lie.replaceAll("_", " ")}</div>
            <strong>
              {result.optimal.club_name}
              {result.optimal.is_partial && result.optimal.carry_target_yd
                ? ` · ${Math.round(result.optimal.carry_target_yd)} yd swing`
                : ` · ${renderDist(result.optimal.median_carry_m)} carry`}
            </strong>
            <div className="gs-lead">
              <b className="gs-num">{result.optimal.expected_strokes?.toFixed(2) ?? "—"}</b>
              <span>Est. strokes</span>
            </div>
            <div className="plan-rates">
              <span>
                <b>{angleLabel(result.optimal.offset_deg)}</b>Aim
              </span>
              <span>
                <b>{renderRate(result.optimal.green_rate)}</b>Green
              </span>
              <span>
                <b>{renderRate(result.optimal.water_rate)}</b>Water
              </span>
            </div>
            <div className="gs-best-actions">
              <button
                type="button"
                aria-pressed={activeClub === result.optimal.club_id}
                onClick={() => setActiveClub(result.optimal.club_id)}
              >
                Show dispersion
              </button>
              <button type="button" aria-pressed={showIdeal} onClick={() => setShowIdeal((v) => !v)}>
                {showIdeal ? "Showing ideal shot line" : "Show ideal shot line"}
              </button>
              {renderCompareSlots(result.optimal)}
            </div>
            {cloudBusy && <small role="status">Loading dispersion cloud…</small>}
          </div>

          <InfoDisclosure badge="Model estimate" label="Assumptions" tone="warn">
            <p>{SHOT_ASSUMPTION_WARNING}</p>
            <p>Model estimates based on unverified mapping.</p>
          </InfoDisclosure>

          {/* Side-by-side comparison: Club A vs Club B */}
          <details className="section">
            <summary>
              Side-by-side comparison
              {entryA && entryB ? ` · ${entryA.club_name} vs ${entryB.club_name}` : ""}
            </summary>
            <div className="two">
              <label>
                <span style={{ color: planColors[0] }}>Club A</span>
                <select value={compareA} onChange={(e) => setCompareA(e.target.value)}>
                  {result.clubs.map((c) => (
                    <option key={c.club_id} value={c.club_id}>
                      {c.club_name}
                      {c.optimal ? " ★" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span style={{ color: planColors[1] }}>Club B</span>
                <select value={compareB} onChange={(e) => setCompareB(e.target.value)}>
                  {result.clubs.map((c) => (
                    <option key={c.club_id} value={c.club_id}>
                      {c.club_name}
                      {c.optimal ? " ★" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {entryA && entryB && (
              <table className="comparison comparison--three">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th style={{ color: planColors[0] }}>{entryA.club_name}</th>
                    <th style={{ color: planColors[1] }}>{entryB.club_name}</th>
                    <th style={{ color: planColors[2] }}>★ Best</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Est. strokes", (c: BrowsedClub) => c.expected_strokes?.toFixed(2) ?? "—"],
                    ["Aim", (c: BrowsedClub) => angleLabel(c.offset_deg)],
                    ["Carry", (c: BrowsedClub) => renderDist(c.median_carry_m)],
                    ["Total", (c: BrowsedClub) => renderDist(c.median_total_m)],
                    ["Remaining", (c: BrowsedClub) => renderDist(c.median_remaining_m)],
                    ["Green", (c: BrowsedClub) => renderRate(c.green_rate)],
                    ["Fairway", (c: BrowsedClub) => renderRate(c.fairway_rate)],
                    ["Bunker", (c: BrowsedClub) => renderRate(c.bunker_rate)],
                    ["Water", (c: BrowsedClub) => renderRate(c.water_rate)],
                  ].map(([label, fn]) => (
                    <tr key={label as string}>
                      <th>{label as string}</th>
                      <td>{(fn as (c: BrowsedClub) => string)(entryA)}</td>
                      <td>{(fn as (c: BrowsedClub) => string)(entryB)}</td>
                      <td>{(fn as (c: BrowsedClub) => string)(result.optimal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>

          {/* The best club is already shown above. */}
          <h3>Other clubs ({otherClubs.length})</h3>
          <small className="note">
            Click a club to show its dispersion cloud on the map. Use A/B to compare side-by-side.
          </small>
          <div className="club-browser">
            {otherClubs.map((c) => (
              <div key={c.club_id} className={`club-row${c.club_id === activeClub ? " is-selected" : ""}`}>
                <button
                  type="button"
                  className="club-row__main"
                  aria-pressed={c.club_id === activeClub}
                  onClick={() => setActiveClub(c.club_id)}
                >
                  <strong>
                    {c.club_name}
                    {c.is_partial && c.carry_target_yd ? ` (${Math.round(c.carry_target_yd)} yd)` : ""}
                  </strong>
                  <small>
                    {renderDist(c.median_carry_m)} carry · {renderDist(c.median_remaining_m)} left
                    {c.physics_scored ? ` · ${c.expected_strokes?.toFixed(2)} est` : " · screened"}
                  </small>
                </button>
                {renderCompareSlots(c)}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
