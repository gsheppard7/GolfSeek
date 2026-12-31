import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyCaddieCalibration,
  fetchCaddieAdvice,
  fetchShotLog,
  logOnCourseShot,
  undoOnCourseShot,
  type CaddieAdviceResponse,
  type CalibrationSummary,
} from "../caddieLiveApi";
import type { Sample } from "../geo";
import { percent, planColors } from "../outcomes";
import type { OptimalZonesResponse, ShotBrowserOverlay } from "../plannerApi";
import type { Club, GolferMiss } from "../round";
import type { HoleShotResult } from "../shot";
import "./panels.css";

type LieChoice = "tee" | "fairway" | "rough" | "bunker" | "green";
type EndLie = "fairway" | "rough" | "bunker" | "green" | "water";

const QUICK_DISTANCES = [220, 180, 150, 125, 100, 75];

function fmtPct(v: number | null | undefined) {
  return v == null ? "—" : percent(v);
}

export function OnCoursePanel({
  hole,
  par,
  totalHoles,
  playerId,
  playerName,
  clubs,
  ranges,
  miss,
  wind,
  windFrom,
  onWind,
  onWindFrom,
  greenStimp,
  onGreenStimp,
  online,
  mapBall,
  mapEnd,
  pickMode,
  onPickMode,
  onSelectHole,
  onOverlay,
  onOptimalZones,
  onReplay,
  onPov,
  onOpenGreen,
  onProfileUpdated,
  onClearMapPoints,
}: {
  hole: number;
  par: number | null;
  totalHoles: number;
  playerId: string;
  playerName: string;
  clubs: Club[];
  ranges: Record<string, Record<string, number>>;
  miss: GolferMiss;
  wind: string;
  windFrom: string;
  onWind: (v: string) => void;
  onWindFrom: (v: string) => void;
  greenStimp: number;
  onGreenStimp: (v: number) => void;
  online: boolean;
  mapBall: Sample | null;
  mapEnd: Sample | null;
  pickMode: "ball" | "end";
  onPickMode: (m: "ball" | "end") => void;
  onSelectHole: (h: number) => void;
  onOverlay: (overlay: ShotBrowserOverlay | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  onReplay: (shot: HoleShotResult, club: string) => void;
  onPov: (opts: {
    startX: number;
    startZ: number;
    targetX: number;
    targetZ: number;
    pinX?: number;
    pinZ?: number;
    clubLabel: string;
    aimText: string;
    distanceYd: number;
  }) => void;
  onOpenGreen: () => void;
  onProfileUpdated: () => void;
  onClearMapPoints: () => void;
}) {
  const flightClubs = useMemo(
    () => clubs.filter((c) => c.flight !== "not_modeled" && c.typical_carry_yd),
    [clubs],
  );
  const [lie, setLie] = useState<LieChoice>("tee");
  const [distanceYd, setDistanceYd] = useState("150");
  const [shotNumber, setShotNumber] = useState(1);
  const [busy, setBusy] = useState(false);
  const [logBusy, setLogBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [advice, setAdvice] = useState<CaddieAdviceResponse | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<"a" | "b">("a");
  const [actualClubId, setActualClubId] = useState("");
  const [mishit, setMishit] = useState(false);
  const [logDistance, setLogDistance] = useState("");
  const [cal, setCal] = useState<CalibrationSummary | null>(null);
  const [showLearn, setShowLearn] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Refresh log/calibration whenever golfer changes or panel mounts.
  useEffect(() => {
    if (!online) return;
    const ctl = new AbortController();
    fetchShotLog(playerId, ctl.signal)
      .then((res) => setCal(res.calibration))
      .catch(() => {});
    return () => ctl.abort();
  }, [online, playerId]);

  // Reset shot state on hole change.
  useEffect(() => {
    setShotNumber(1);
    setLie("tee");
    setAdvice(null);
    setError("");
    setToast("");
    setSelectedPlan("a");
    onOverlay(null);
    onOptimalZones(null);
    onClearMapPoints();
    return () => abortRef.current?.abort();
  }, [hole, playerId]);

  // Update map overlay when advice or Plan A/B selection changes.
  useEffect(() => {
    if (!advice) return;
    const clubsOverlay: ShotBrowserOverlay["clubs"] = [
      {
        label: `★ ${advice.optimal.club_name}`,
        color: planColors[2],
        aim: advice.optimal.aim_point,
        target: advice.optimal.median_target,
        isOptimal: selectedPlan === "a",
      },
    ];
    if (advice.plan_b) {
      clubsOverlay.push({
        label: `B · ${advice.plan_b.club_name}`,
        color: planColors[1],
        aim: advice.plan_b.aim_point,
        target: advice.plan_b.median_target,
        isOptimal: selectedPlan === "b",
      });
    }
    onOverlay({
      start: { x: advice.start.x, z: advice.start.z },
      target: { x: advice.target.x, z: advice.target.z },
      clubs: clubsOverlay,
      idealShot: (selectedPlan === "b" && advice.plan_b ? advice.plan_b.ideal_shot : advice.optimal.ideal_shot) ?? null,
    });
    onOptimalZones(advice.optimal_zones ?? null);
  }, [advice, selectedPlan, onOverlay, onOptimalZones]);

  async function askCaddie(params: {
    location_mode: "tee" | "distance" | "map";
    lieOverride?: LieChoice;
    distYd?: number;
    easting?: number;
    northing?: number;
  }) {
    if (!online) return;
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError("");
    try {
      const data = await fetchCaddieAdvice(
        {
          hole,
          player_id: playerId,
          location_mode: params.location_mode,
          lie: params.lieOverride ?? lie,
          distance_yd: params.distYd,
          easting: params.easting,
          northing: params.northing,
          club_ranges: ranges,
          miss,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          green_stimp_ft: greenStimp,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      setAdvice(data);
      if (data.lie === "tee" || data.lie === "fairway" || data.lie === "rough" || data.lie === "bunker" || data.lie === "green") {
        setLie(data.lie);
      }
      setSelectedPlan("a");
      setActualClubId(data.optimal.club_id);
      setMishit(false);
      setLogDistance(
        data.optimal.median_total_m != null ? String(Math.round(data.optimal.median_total_m / 0.9144)) : "",
      );
    } catch (err) {
      if (!ctl.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (ctl === abortRef.current) setBusy(false);
    }
  }

  // Whenever the golfer taps their ball position on the map, auto-advise immediately!
  useEffect(() => {
    if (!mapBall || pickMode !== "ball" || !online) return;
    void askCaddie({
      location_mode: "map",
      easting: mapBall.easting,
      northing: mapBall.northing,
    });
  }, [mapBall?.easting, mapBall?.northing]);

  // Whenever the golfer taps where their shot ended up, automatically log it (server detects true lie) and advise next shot!
  useEffect(() => {
    if (!mapEnd || pickMode !== "end" || !advice || !online) return;
    void handleLogShot("fairway", mapEnd);
  }, [mapEnd?.easting, mapEnd?.northing]);

  function handleLieTap(next: LieChoice) {
    setLie(next);
    setToast("");
    setError("");
    if (next === "tee") {
      onPickMode("ball");
      void askCaddie({ location_mode: "tee", lieOverride: "tee" });
    } else if (next === "green") {
      onOpenGreen();
    } else {
      onPickMode("ball");
    }
  }

  async function handleLogShot(endLie: EndLie, endSample?: Sample) {
    if (!advice || logBusy) return;
    setLogBusy(true);
    setError("");
    const activeRec = selectedPlan === "b" && advice.plan_b ? advice.plan_b : advice.optimal;
    const chosenId = actualClubId || activeRec.club_id;
    const chosenName = flightClubs.find((c) => c.id === chosenId)?.name ?? activeRec.club_name;
    const typedDist = Number(logDistance);
    const hasDist = Number.isFinite(typedDist) && typedDist > 0;
    try {
      const res = await logOnCourseShot({
        hole,
        shot_number: shotNumber,
        player_id: playerId,
        club_id: chosenId,
        club_name: chosenName,
        planned_club_id: advice.optimal.club_id,
        followed_caddie: chosenId === advice.optimal.club_id,
        start_lie: advice.lie,
        end_lie: endLie,
        start_easting: advice.start.easting,
        start_northing: advice.start.northing,
        end_easting: endSample?.easting,
        end_northing: endSample?.northing,
        ...(endSample ? { detect_end_lie: true } : {}),
        target_easting: advice.target.easting,
        target_northing: advice.target.northing,
        distance_yd: endSample ? undefined : hasDist ? typedDist : undefined,
        expected_strokes: activeRec.expected_strokes,
        mishit,
        is_partial: activeRec.is_partial,
      });
      setCal(res.calibration);
      const savedEnd = res.logged.end_lie;
      const loggedDist = res.logged.distance_yd != null ? ` (${Math.round(res.logged.distance_yd)} yd)` : "";
      setToast(`Saved ${chosenName}${loggedDist} → ${savedEnd.replaceAll("_", " ")}. Total logged: ${res.count}.`);
      setShotNumber((n) => n + 1);
      onPickMode("ball");

      if (savedEnd === "green") {
        setLie("green");
        onClearMapPoints();
        return;
      }
      if (savedEnd === "water" || savedEnd === "wetland" || savedEnd === "wetlands") {
        setLie("rough");
        return;
      }
      if (endSample) {
        void askCaddie({
          location_mode: "map",
          easting: endSample.easting,
          northing: endSample.northing,
        });
      } else {
        const nextLie: LieChoice =
          endLie === "fairway" || endLie === "rough" || endLie === "bunker" ? endLie : "rough";
        setLie(nextLie);
        const remGuess =
          hasDist && advice.distance_yd > typedDist ? Math.max(10, Math.round(advice.distance_yd - typedDist)) : null;
        if (remGuess) {
          setDistanceYd(String(remGuess));
          void askCaddie({ location_mode: "distance", lieOverride: nextLie, distYd: remGuess });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLogBusy(false);
    }
  }

  async function handleUndo() {
    setError("");
    try {
      const res = await undoOnCourseShot(playerId);
      setCal(res.calibration);
      setShotNumber((n) => Math.max(1, n - 1));
      setToast(res.removed ? `Undid ${res.removed.club_name} shot.` : "Nothing to undo.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleApplyCalibration() {
    setError("");
    try {
      const res = await applyCaddieCalibration(playerId);
      setCal(res.calibration);
      if (res.applied) {
        setToast(`Updated ${playerName}'s profile from your logged shots!`);
        onProfileUpdated();
      } else {
        setToast(res.calibration.note);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const activeCall = selectedPlan === "b" && advice?.plan_b ? advice.plan_b : advice?.optimal ?? null;

  return (
    <section className="mode-panel oncourse gs-panel">
      {/* Compact Hole Stepper */}
      <div className="oc-hole-bar">
        <button
          type="button"
          className="oc-step-btn"
          aria-label="Previous hole"
          onClick={() => onSelectHole(hole > 1 ? hole - 1 : totalHoles)}
        >
          ‹
        </button>
        <div className="oc-hole-title">
          <strong>
            Hole {hole}
            {par ? ` · Par ${par}` : ""}
          </strong>
          <small>
            Shot {shotNumber} · {playerName}
          </small>
        </div>
        <button
          type="button"
          className="oc-step-btn"
          aria-label="Next hole"
          onClick={() => onSelectHole(hole < totalHoles ? hole + 1 : 1)}
        >
          ›
        </button>
      </div>

      {/* Step 1: One-tap lie picker */}
      <div className="oc-lie-row" role="group" aria-label="Where is your ball">
        {(
          [
            ["tee", "Tee"],
            ["fairway", "Fairway"],
            ["rough", "Rough"],
            ["bunker", "Bunker"],
            ["green", "Green"],
          ] as [LieChoice, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="oc-lie-pill"
            aria-pressed={lie === id}
            onClick={() => handleLieTap(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Instant Distance OR Map Tap bar for non-tee lies */}
      {lie !== "tee" && lie !== "green" && (
        <div className="oc-dist-card">
          <div className="oc-dist-row">
            <label className="oc-dist-input">
              <span>Yards to pin</span>
              <input
                type="number"
                inputMode="numeric"
                min={5}
                max={650}
                value={distanceYd}
                onChange={(e) => setDistanceYd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const n = Number(distanceYd);
                    if (Number.isFinite(n) && n >= 5) {
                      void askCaddie({ location_mode: "distance", lieOverride: lie, distYd: n });
                    }
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="primary oc-go-btn"
              disabled={!online || busy}
              onClick={() => {
                const n = Number(distanceYd);
                if (!Number.isFinite(n) || n < 5) {
                  setError("Enter a yardage between 5 and 650.");
                  return;
                }
                void askCaddie({ location_mode: "distance", lieOverride: lie, distYd: n });
              }}
            >
              {busy ? "…" : "Get club"}
            </button>
            <button
              type="button"
              className="oc-map-btn"
              aria-pressed={pickMode === "ball"}
              onClick={() => onPickMode("ball")}
            >
              Tap map
            </button>
          </div>
          <div className="oc-quick-yd">
            {QUICK_DISTANCES.map((yd) => (
              <button
                key={yd}
                type="button"
                className="tiny-btn"
                onClick={() => {
                  setDistanceYd(String(yd));
                  void askCaddie({ location_mode: "distance", lieOverride: lie, distYd: yd });
                }}
              >
                {yd}
              </button>
            ))}
          </div>
        </div>
      )}

      {lie === "tee" && !advice && !busy && online && (
        <button
          type="button"
          className="primary full-width"
          onClick={() => void askCaddie({ location_mode: "tee", lieOverride: "tee" })}
        >
          What should I hit off the tee?
        </button>
      )}

      {busy && <div className="oc-status">Checking slope, wind &amp; hazards…</div>}
      {!online && <small className="risk-note">Shot server offline. Start the server to get caddie calls.</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {toast && <div className="oc-toast">{toast}</div>}

      {/* Main Caddie Callout Card */}
      {advice && activeCall && (
        <div className="oc-call-card">
          <div className="oc-call-head">
            <span className="oc-call-badge">
              {selectedPlan === "a" ? "Caddie Pick" : "Plan B"} · {advice.distance_yd} yd · {advice.elevation_note}
            </span>
            <div style={{ display: "flex", gap: "4px" }}>
              <button
                type="button"
                className="tiny-btn"
                onClick={() =>
                  onPov({
                    startX: advice.start.x,
                    startZ: advice.start.z,
                    targetX: activeCall.aim_point.x,
                    targetZ: activeCall.aim_point.z,
                    pinX: advice.target.source === "pin" ? advice.target.x : undefined,
                    pinZ: advice.target.source === "pin" ? advice.target.z : undefined,
                    clubLabel: activeCall.club_name,
                    aimText: selectedPlan === "a" ? advice.aim_text : (advice.plan_b?.aim_text ?? "Aimpoint"),
                    distanceYd: advice.distance_yd,
                  })
                }
              >
                👁 POV
              </button>
              {activeCall.ideal_shot?.trajectory?.length ? (
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => onReplay(activeCall.ideal_shot!, activeCall.club_name)}
                >
                  ▶ 3D
                </button>
              ) : null}
            </div>
          </div>

          <h2 className="oc-call-club">
            {selectedPlan === "a"
              ? advice.headline
              : `${advice.plan_b?.club_name}${advice.plan_b?.carry_yd ? ` · ${advice.plan_b.carry_yd} yd` : ""}`}
          </h2>
          <p className="oc-call-aim">
            {selectedPlan === "a" ? advice.aim_text : advice.plan_b?.aim_text}
          </p>

          <div className="oc-odds-strip">
            <span>
              <strong>{fmtPct(activeCall.green_rate)}</strong>
              <small>Green</small>
            </span>
            <span>
              <strong>{fmtPct(activeCall.fairway_rate)}</strong>
              <small>Fairway</small>
            </span>
            <span>
              <strong>{fmtPct(activeCall.bunker_rate)}</strong>
              <small>Bunker</small>
            </span>
            <span data-risk={(activeCall.water_rate ?? 0) >= 0.05 ? "high" : undefined}>
              <strong>{fmtPct(activeCall.water_rate)}</strong>
              <small>Water</small>
            </span>
          </div>

          <div className="oc-reason-list">
            <div>
              <b>Why</b> {(selectedPlan === "b" && advice.plan_b?.why?.length ? advice.plan_b.why : advice.why).join(" · ")}
            </div>
            <div>
              <b>Best case</b> {selectedPlan === "b" && advice.plan_b?.best_case ? advice.plan_b.best_case : advice.best_case}
            </div>
            <div className="oc-avoid">
              <b>Avoid</b> {(selectedPlan === "b" && advice.plan_b?.avoid?.length ? advice.plan_b.avoid : advice.avoid).join(" · ")}
            </div>
            {(selectedPlan === "b" ? advice.plan_b?.next_shot_preview : advice.next_shot_preview) && (
              <div className="oc-next-preview">
                <b>Next</b> {selectedPlan === "b" ? advice.plan_b?.next_shot_preview : advice.next_shot_preview}
              </div>
            )}
          </div>

          {advice.plan_b && (
            <div className="oc-plan-switch">
              <button
                type="button"
                aria-pressed={selectedPlan === "a"}
                onClick={() => {
                  setSelectedPlan("a");
                  setActualClubId(advice.optimal.club_id);
                }}
              >
                ★ {advice.optimal.club_name}
              </button>
              <button
                type="button"
                aria-pressed={selectedPlan === "b"}
                onClick={() => {
                  setSelectedPlan("b");
                  setActualClubId(advice.plan_b!.club_id);
                }}
              >
                Plan B: {advice.plan_b.club_name}
              </button>
            </div>
          )}
        </div>
      )}

      {/* One-Tap Shot Logger → Immediately Advances to Next Shot */}
      {advice && (
        <div className="oc-log-card">
          <div className="oc-log-head">
            <strong>Where did it end up?</strong>
            {(cal?.total_shots ?? 0) > 0 && (
              <button type="button" className="tiny-btn" onClick={() => void handleUndo()}>
                Undo
              </button>
            )}
          </div>
          <div className="oc-end-grid">
            {(
              [
                ["fairway", "Fairway"],
                ["rough", "Rough"],
                ["bunker", "Bunker"],
                ["green", "Green"],
                ["water", "Water"],
              ] as [EndLie, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                disabled={logBusy}
                className={`oc-end-btn oc-end-btn--${id}`}
                onClick={() => void handleLogShot(id)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className="oc-end-btn"
              aria-pressed={pickMode === "end"}
              onClick={() => {
                onPickMode(pickMode === "end" ? "ball" : "end");
                setToast(pickMode === "end" ? "" : "Tap where your ball ended up on the map.");
              }}
            >
              {pickMode === "end" ? "Tapping…" : "Tap map"}
            </button>
          </div>
          <div className="oc-log-meta">
            <select
              aria-label="Club actually hit"
              value={actualClubId}
              onChange={(e) => setActualClubId(e.target.value)}
            >
              {flightClubs.map((c) => (
                <option key={c.id} value={c.id}>
                  Hit {c.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              inputMode="numeric"
              aria-label="Actual shot distance in yards"
              placeholder="Dist yd"
              value={logDistance}
              onChange={(e) => setLogDistance(e.target.value)}
            />
            <button
              type="button"
              className="tiny-btn"
              aria-pressed={mishit}
              onClick={() => setMishit((v) => !v)}
            >
              {mishit ? "Mishit ✓" : "Mishit"}
            </button>
          </div>
        </div>
      )}

      {/* Compact Conditions & Calibration Disclosures */}
      <details className="section oc-learn" open={showLearn} onToggle={(e) => setShowLearn(e.currentTarget.open)}>
        <summary>
          Learn from my shots ({cal?.total_shots ?? advice?.logged_shots_count ?? 0})
          {cal?.has_suggestions ? " · Updates ready" : ""}
        </summary>
        {cal ? (
          <div className="oc-learn-body">
            <small>{cal.note}</small>
            {cal.clubs.length > 0 && (
              <table className="comparison">
                <thead>
                  <tr>
                    <th>Club</th>
                    <th>Obs</th>
                    <th>Cur</th>
                    <th>Sug</th>
                  </tr>
                </thead>
                <tbody>
                  {cal.clubs.map((c) => (
                    <tr key={c.club_id}>
                      <th>
                        {c.club_name} <small>({c.clean_shots})</small>
                      </th>
                      <td>{Math.round(c.observed_median_total_yd)} yd</td>
                      <td>{Math.round(c.current_total_yd)}</td>
                      <td>
                        {c.ready ? `${Math.round(c.suggested_total_yd)} (${c.delta_carry_yd >= 0 ? "+" : ""}${c.delta_carry_yd})` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {cal.bias_ready && (
              <small>
                Lateral miss trend: {cal.current_lateral_bias_yd.toFixed(1)} →{" "}
                <strong>{cal.suggested_lateral_bias_yd.toFixed(1)} yd</strong>
              </small>
            )}
            <button
              type="button"
              className={cal.has_suggestions ? "primary full-width" : "full-width"}
              disabled={!cal.has_suggestions}
              onClick={() => void handleApplyCalibration()}
            >
              Apply calibrated distances to profile
            </button>
          </div>
        ) : (
          <small>Log shots on the course to calibrate your club distances and tendencies.</small>
        )}
      </details>

      <details className="section">
        <summary>
          Conditions · Wind {wind} m/s · Stimp {greenStimp} ft
        </summary>
        <div className="two">
          <label>
            Wind (m/s)
            <input type="number" min={0} max={40} value={wind} onChange={(e) => onWind(e.target.value)} />
          </label>
          <label>
            From (°)
            <input type="number" min={0} max={360} value={windFrom} onChange={(e) => onWindFrom(e.target.value)} />
          </label>
        </div>
        <label>
          Green speed (Stimp)
          <select value={greenStimp} onChange={(e) => onGreenStimp(Number(e.target.value))}>
            <option value={8}>8 ft (Soft)</option>
            <option value={10}>10 ft (Standard)</option>
            <option value={12}>12 ft (Fast)</option>
            <option value={13}>13 ft (Tour)</option>
          </select>
        </label>
      </details>
    </section>
  );
}
