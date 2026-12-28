import { useEffect, useMemo, useRef, useState } from "react";
import { requestCloud, type Club } from "../round";
import { planColors, percent, yard, dropLabel } from "../outcomes";
import { SurfaceBar } from "../OutcomePanel";
import type { PlanScene } from "./PlanPanel";
import {
  deleteHoleStrategyApi,
  fetchOptimalZones,
  planHoleApi,
  roundProjectionApi,
  saveHoleStrategyApi,
  type OptimalZonesResponse,
  type PlanHoleResponse,
  type PlannedOption,
  type RoundProjectionResponse,
  type SavedStrategiesResponse,
} from "../plannerApi";

function angleLabel(degrees: number) {
  if (!degrees) return "At pin";
  return `${Math.abs(degrees).toFixed(1)}° ${degrees > 0 ? "R" : "L"}`;
}

function defaultPlansForHole(clubs: Club[], par: number | null) {
  const flight = clubs.filter((c) => c.flight !== "not_modeled" && c.typical_carry_yd);
  const has = (id: string) => flight.some((c) => c.id === id);
  const first = flight[0]?.id ?? "driver";
  if (par === 3) {
    return {
      a: [has("iron6") ? "iron6" : first],
      b: [has("iron7") ? "iron7" : first],
    };
  }
  if (par === 5) {
    return {
      a: [has("driver") ? "driver" : first, has("wood3") ? "wood3" : first],
      b: [has("wood3") ? "wood3" : first, has("iron7") ? "iron7" : first],
    };
  }
  return {
    a: [has("driver") ? "driver" : first],
    b: [has("wood3") ? "wood3" : has("iron2") ? "iron2" : first],
  };
}

export function HolePlannerPanel({
  hole,
  par,
  playerId,
  playerName,
  clubs,
  wind,
  windFrom,
  onWind,
  onWindFrom,
  online,
  onSelectHole,
  onScene,
  onOptimalZones,
  onFit,
  savedStrategies,
  onSavedChange,
}: {
  hole: number;
  par: number | null;
  playerId: string;
  playerName: string;
  clubs: Club[];
  wind: string;
  windFrom: string;
  onWind: (v: string) => void;
  onWindFrom: (v: string) => void;
  online: boolean;
  onSelectHole: (h: number) => void;
  onScene: (scene: PlanScene | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  onFit: () => void;
  savedStrategies: SavedStrategiesResponse | null;
  onSavedChange: (next: SavedStrategiesResponse) => void;
}) {
  const flightClubs = useMemo(
    () => clubs.filter((c) => c.flight !== "not_modeled" && c.typical_carry_yd),
    [clubs],
  );
  const defaults = useMemo(() => defaultPlansForHole(flightClubs, par), [flightClubs, par]);
  const [clubsA, setClubsA] = useState<string[]>(defaults.a);
  const [clubsB, setClubsB] = useState<string[]>(defaults.b);
  const [aimA, setAimA] = useState<"fairway" | "pin">("fairway");
  const [aimB, setAimB] = useState<"fairway" | "pin">("fairway");
  const [count, setCount] = useState("24");
  const [seed, setSeed] = useState(7);
  const [busy, setBusy] = useState(false);
  const [projBusy, setProjBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [error, setError] = useState("");
  const [saveNote, setSaveNote] = useState("");
  const [result, setResult] = useState<PlanHoleResponse | null>(null);
  const [projection, setProjection] = useState<RoundProjectionResponse | null>(null);
  const [showRoundCard, setShowRoundCard] = useState(false);
  const [showSavedCard, setShowSavedCard] = useState(false);
  const [trialIds, setTrialIds] = useState<[number, number]>([0, 0]);
  const [[side, shotIndex], setSelection] = useState<[number, number]>([0, 0]);
  const [showZones, setShowZones] = useState(true);
  const [showPlanA, setShowPlanA] = useState(true);
  const [showPlanB, setShowPlanB] = useState(true);
  const [targetZones, setTargetZones] = useState<OptimalZonesResponse | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const projAbortRef = useRef<AbortController | null>(null);

  const teeClubA = clubsA[0] || "";
  const teeClubB = clubsB[0] || "";

  // Immediately fetch club-specific shaded landing zones + aiming points whenever
  // the hole, golfer, or either plan's tee club changes!
  useEffect(() => {
    if (!online) {
      setTargetZones(null);
      onOptimalZones(null);
      return;
    }
    const ctl = new AbortController();
    fetchOptimalZones(hole, playerId, ctl.signal, { clubA: teeClubA, clubB: teeClubB })
      .then((data) => {
        if (!ctl.signal.aborted) {
          setTargetZones(data);
          onOptimalZones(showZones ? data : null);
        }
      })
      .catch(() => {
        if (!ctl.signal.aborted) {
          setTargetZones(null);
          onOptimalZones(null);
        }
      });
    return () => ctl.abort();
  }, [hole, playerId, online, teeClubA, teeClubB]);

  useEffect(() => {
    const filtered = targetZones
      ? {
          ...targetZones,
          zones: targetZones.zones.filter((z) => {
            if (z.kind === "club_plan" && z.slot === "plan_a") return showPlanA;
            if (z.kind === "club_plan" && z.slot === "plan_b") return showPlanB;
            return true;
          }),
          routes: targetZones.routes.filter((r) => {
            if (r.id === "aim_plan_a") return showPlanA;
            if (r.id === "aim_plan_b") return showPlanB;
            return true;
          }),
        }
      : null;
    onOptimalZones(showZones ? filtered : null);
  }, [showZones, showPlanA, showPlanB, targetZones, onOptimalZones]);

  // Reset per-hole default clubs when switching holes or golfer.
  useEffect(() => {
    const saved = savedStrategies?.holes?.[String(hole)];
    const d = defaultPlansForHole(flightClubs, par);
    setClubsA(saved?.shot_clubs?.length ? saved.shot_clubs : d.a);
    setClubsB(d.b);
    setAimA(saved?.aim_mode ?? "fairway");
    setAimB("fairway");
    setResult(null);
    setSaveNote("");
    setError("");
    onScene(null);
    return () => abortRef.current?.abort();
  }, [hole, par, playerId, flightClubs.length]);

  useEffect(() => {
    setResult(null);
    onScene(null);
  }, [wind, windFrom, playerId]);

  // Update map overlay when trial/shot selection changes.
  useEffect(() => {
    if (!result) return;
    const ctl = new AbortController();
    const trials = result.plans.map((p, i) => p.trials[trialIds[i]]);
    const activeTrial = trials[side];
    const clampedIndex = Math.min(shotIndex, Math.max(0, activeTrial.shots.length - 1));
    const step = activeTrial.shots[clampedIndex];
    const aims = result.plans.map((p) => p.tee_aim);
    const sceneBase = {
      trials,
      aims,
      pin: result.pin,
      side,
      index: clampedIndex,
      visibleSides: [showPlanA, showPlanB],
      choose: (s: number, idx: number) => setSelection([s, idx]),
    };
    onScene({ ...sceneBase, cloud: null });
    if (step) {
      setCloudLoading(true);
      requestCloud({ ...step.request, count: 64 }, ctl.signal)
        .then((cloud) => {
          if (!ctl.signal.aborted) onScene({ ...sceneBase, cloud });
        })
        .catch(() => {})
        .finally(() => {
          if (!ctl.signal.aborted) setCloudLoading(false);
        });
    }
    return () => ctl.abort();
  }, [result, trialIds, side, shotIndex, showPlanA, showPlanB, onScene]);

  async function runCompare(overrideSeed?: number) {
    if (!online) return;
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError("");
    setSaveNote("");
    try {
      const data = await planHoleApi(
        {
          hole,
          player_id: playerId,
          count: Number(count),
          seed: overrideSeed ?? seed,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          plan_a: { label: "Plan A", shot_clubs: clubsA.filter(Boolean), aim_mode: aimA },
          plan_b: { label: "Plan B", shot_clubs: clubsB.filter(Boolean), aim_mode: aimB },
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      setResult(data);
      if (data.target_zones) {
        setTargetZones(data.target_zones);
        if (showZones) onOptimalZones(data.target_zones);
      }
      setTrialIds([data.plans[0].selected, data.plans[1].selected]);
      const recIndex = data.recommended.key === "plan_a" ? 0 : 1;
      setSelection([recIndex, 0]);
      onFit();
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === abortRef.current) setBusy(false);
    }
  }

  async function loadRoundProjection(refresh = false) {
    if (!online) return;
    projAbortRef.current?.abort();
    const ctl = new AbortController();
    projAbortRef.current = ctl;
    setProjBusy(true);
    setError("");
    try {
      const data = await roundProjectionApi(
        {
          player_id: playerId,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          seed,
          count: Number(count),
          refresh,
        },
        ctl.signal,
      );
      if (!ctl.signal.aborted) setProjection(data);
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === projAbortRef.current) setProjBusy(false);
    }
  }

  async function saveOption(plan: PlannedOption, source: string) {
    if (!online || !result) return;
    setSaveBusy(true);
    setSaveNote("");
    try {
      const next = await saveHoleStrategyApi({
        player_id: playerId,
        hole: result.hole,
        par: result.par,
        label: `${plan.label}: ${plan.name}`,
        source,
        shot_clubs: plan.shot_clubs,
        aim_mode: plan.aim_mode,
        best_score: plan.stats.best ?? null,
        p25_score: plan.stats.p25 ?? null,
        expected_strokes: plan.stats.mean,
        p75_score: plan.stats.p75 ?? null,
        worst_score: plan.stats.worst ?? null,
        ideal_score: plan.stats.best ?? null,
        trial_count: result.count,
        fairway_rate: plan.stats.tee_surfaces.fairway
          ? plan.stats.tee_surfaces.fairway / result.count
          : 0,
        penalty_rate: plan.stats.penalty_holes / result.count,
        wind_speed_m_s: Number(wind) || 0,
        wind_from_deg: Number(windFrom) || 0,
      });
      onSavedChange(next);
      setSaveNote(`Saved ${plan.label} (${plan.name}) for Hole ${result.hole}.`);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaveBusy(false);
    }
  }

  async function clearSavedHole(targetHole: number = hole) {
    if (!online) return;
    setSaveBusy(true);
    try {
      const next = await deleteHoleStrategyApi(targetHole, playerId);
      onSavedChange(next);
      setSaveNote(`Cleared saved strategy for Hole ${targetHole}.`);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaveBusy(false);
    }
  }

  async function saveAllBest() {
    if (!online || !projection) return;
    setSaveBusy(true);
    setSaveNote("");
    try {
      let latest = savedStrategies;
      for (const h of projection.holes) {
        if (!h.mapped || !h.best_club_id) continue;
        latest = await saveHoleStrategyApi({
          player_id: playerId,
          hole: h.hole,
          par: h.par,
          label: `Best: ${h.best_club_name}`,
          source: "projected",
          shot_clubs: [h.best_club_id],
          aim_mode: "fairway",
          best_score: h.best_score ?? null,
          p25_score: h.p25_score ?? null,
          expected_strokes: h.optimal_expected_strokes,
          p75_score: h.p75_score ?? null,
          worst_score: h.worst_score ?? null,
          ideal_score: h.best_score ?? null,
          trial_count: h.trial_count ?? projection.count ?? Number(count),
          fairway_rate: h.fairway_rate,
          water_rate: h.water_rate,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
        });
      }
      if (latest) onSavedChange(latest);
      setSaveNote("Saved best plan for all 18 holes.");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaveBusy(false);
    }
  }

  function jumpToTrial(planIdx: number, trialIdx: number) {
    const next = [...trialIds] as [number, number];
    next[planIdx] = trialIdx;
    setTrialIds(next);
    setSelection([planIdx, 0]);
  }

  const savedForHole = savedStrategies?.holes?.[String(hole)] ?? null;
  const activeTrial = result ? result.plans[side].trials[trialIds[side]] : null;

  function renderClubSequence(
    label: string,
    color: string,
    list: string[],
    setList: (next: string[]) => void,
    aimMode: "fairway" | "pin",
    setAimMode: (v: "fairway" | "pin") => void,
  ) {
    return (
      <div className="plan-card" style={{ borderTopColor: color }}>
        <div className="plan-card__head">
          <strong style={{ color }}>{label}</strong>
          <select aria-label={`${label} aim`} value={aimMode} onChange={(e) => setAimMode(e.target.value as "fairway" | "pin")}>
            <option value="fairway">Safe / fairway</option>
            <option value="pin">At pin</option>
          </select>
        </div>
        {list.map((cid, idx) => (
          <div className="club-slot" key={idx}>
            <span className="club-slot__num">S{idx + 1}</span>
            <select
              aria-label={`${label} shot ${idx + 1} club`}
              value={cid}
              onChange={(e) => setList(list.map((v, j) => (j === idx ? e.target.value : v)))}
            >
              <option value="">Auto best</option>
              {flightClubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({Math.round(c.typical_carry_yd ?? 0)} yd)
                </option>
              ))}
            </select>
            {list.length > 1 && (
              <button
                type="button"
                className="icon-btn"
                title="Remove shot"
                onClick={() => setList(list.filter((_, j) => j !== idx))}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {list.length < (par === 5 ? 3 : 2) && (
          <button
            type="button"
            className="add-shot-btn"
            onClick={() => setList([...list, flightClubs.find((c) => c.id === "iron7")?.id ?? flightClubs[0]?.id ?? ""])}
          >
            + Add shot {list.length + 1}
          </button>
        )}
      </div>
    );
  }

  return (
    <section className="mode-panel planner">
      <div className="kicker">
        Hole {hole}
        {par ? ` · par ${par}` : ""} · {playerName}
      </div>
      <h2>Hole Planner</h2>

      {/* My Saved Round Card (exact stats from the holes you manually saved!) */}
      <div className="round-strip saved-round-card">
        <div className="optimal-zones-card__head">
          <div>
            <small className="eyebrow">My saved round</small>
            <strong>
              {savedStrategies?.saved_count ?? 0}/18 holes saved
              {savedStrategies?.saved_expected_sum != null && (
                <span className="saved-sum">
                  {" "}
                  · {savedStrategies.saved_expected_sum.toFixed(1)}
                  {savedStrategies.saved_over_par != null
                    ? ` (${savedStrategies.saved_over_par >= 0 ? "+" : ""}${savedStrategies.saved_over_par.toFixed(1)})`
                    : ""}
                </span>
              )}
            </strong>
          </div>
          <button type="button" onClick={() => setShowSavedCard((v) => !v)}>
            {showSavedCard ? "Hide saved" : "View saved 18"}
          </button>
        </div>
        {(savedStrategies?.saved_count ?? 0) > 0 && (
          <div className="round-strip__stats round-strip__stats--five">
            <div>
              <small>Best</small>
              <strong className="stat-good">
                {savedStrategies?.saved_best_sum != null ? Math.round(savedStrategies.saved_best_sum) : "—"}
              </strong>
            </div>
            <div>
              <small>75th</small>
              <strong>
                {savedStrategies?.saved_p25_sum != null ? Math.round(savedStrategies.saved_p25_sum) : "—"}
              </strong>
            </div>
            <div className="stat-main">
              <small>Avg</small>
              <strong>
                {savedStrategies?.saved_expected_sum != null ? savedStrategies.saved_expected_sum.toFixed(1) : "—"}
              </strong>
            </div>
            <div>
              <small>25th</small>
              <strong>
                {savedStrategies?.saved_p75_sum != null ? Math.round(savedStrategies.saved_p75_sum) : "—"}
              </strong>
            </div>
            <div>
              <small>Worst</small>
              <strong className="stat-warn">
                {savedStrategies?.saved_worst_sum != null ? Math.round(savedStrategies.saved_worst_sum) : "—"}
              </strong>
            </div>
          </div>
        )}
        {showSavedCard && (
          <div className="round-card-wrap">
            <table className="comparison round-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Saved plan</th>
                  <th>Best</th>
                  <th>75th</th>
                  <th>Avg</th>
                  <th>25th</th>
                  <th>Wst</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 18 }, (_, i) => i + 1).map((hNum) => {
                  const s = savedStrategies?.holes?.[String(hNum)];
                  return (
                    <tr key={hNum} className={hNum === hole ? "is-current" : s ? "is-saved-row" : ""}>
                      <th onClick={() => onSelectHole(hNum)} style={{ cursor: "pointer" }}>
                        {hNum}
                      </th>
                      <td
                        onClick={() => onSelectHole(hNum)}
                        style={{ cursor: "pointer" }}
                        title={s ? `${s.label} (${s.trial_count ?? "?"} trials)` : "Click to simulate this hole"}
                      >
                        {s ? (
                          <strong className="saved-label-cell">{s.label.replace(/^Plan [AB]: /, "")}</strong>
                        ) : (
                          <small className="muted-cell">Not saved</small>
                        )}
                      </td>
                      <td>{s?.best_score ?? "—"}</td>
                      <td>{s?.p25_score ?? "—"}</td>
                      <td>{s?.expected_strokes != null ? s.expected_strokes.toFixed(1) : "—"}</td>
                      <td>{s?.p75_score ?? "—"}</td>
                      <td>{s?.worst_score ?? "—"}</td>
                      <td>
                        {s && (
                          <button
                            type="button"
                            className="tiny-btn"
                            title={`Remove saved plan for hole ${hNum}`}
                            disabled={saveBusy}
                            onClick={() => void clearSavedHole(hNum)}
                          >
                            ×
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <small className="note">
              Click any hole to open and compare Plan A vs. B. Totals above include only the holes you saved.
            </small>
          </div>
        )}
      </div>

      {/* Auto-projected 18-hole Round Strip (fills in unsaved holes) */}
      <div className="round-strip">
        <div className="round-strip__stats round-strip__stats--five">
          <div>
            <small>Best</small>
            <strong className="stat-good">{projection?.summary.best_round_total ?? "—"}</strong>
          </div>
          <div>
            <small>75th</small>
            <strong>{projection?.summary.p25_round_total ?? "—"}</strong>
          </div>
          <div className="stat-main">
            <small>Avg</small>
            <strong>
              {projection?.summary.optimal_round_total != null
                ? projection.summary.optimal_round_total.toFixed(1)
                : "—"}
            </strong>
          </div>
          <div>
            <small>25th</small>
            <strong>{projection?.summary.p75_round_total ?? "—"}</strong>
          </div>
          <div>
            <small>Worst</small>
            <strong className="stat-warn">{projection?.summary.worst_round_total ?? "—"}</strong>
          </div>
        </div>
        {projection?.summary.optimal_over_par != null && (
          <small className="note round-subnote">
            Average{" "}
            <strong>
              {projection.summary.optimal_over_par >= 0 ? "+" : ""}
              {projection.summary.optimal_over_par.toFixed(1)}
            </strong>{" "}
            vs par {projection.summary.total_par} · Saved {savedStrategies?.saved_count ?? 0}/18
          </small>
        )}
        <div className="round-strip__actions">
          <button type="button" disabled={!online || projBusy} onClick={() => void loadRoundProjection(!!projection)}>
            {projBusy ? "Simulating 18…" : projection ? "Refresh 18" : "Project 18-hole round"}
          </button>
          {projection && (
            <button type="button" onClick={() => setShowRoundCard((v) => !v)}>
              {showRoundCard ? "Hide card" : "18-hole card"}
            </button>
          )}
        </div>
        {showRoundCard && projection && (
          <div className="round-card-wrap">
            <table className="comparison round-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>P</th>
                  <th>Club</th>
                  <th>Best</th>
                  <th>75th</th>
                  <th>Avg</th>
                  <th>25th</th>
                  <th>Wst</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {projection.holes.map((h) => {
                  const s = h.saved_strategy;
                  const useSaved = h.using_saved && s;
                  return (
                    <tr
                      key={h.hole}
                      className={h.hole === hole ? "is-current" : useSaved ? "is-saved-row" : ""}
                    >
                      <th onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {h.hole}
                        {useSaved ? "✓" : ""}
                      </th>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {h.par ?? "—"}
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {useSaved ? s.label.replace(/^Plan [AB]: /, "") : (h.best_club_name ?? "—")}
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {(useSaved && s.best_score != null ? s.best_score : h.best_score) ?? "—"}
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {(useSaved && s.p25_score != null ? s.p25_score : h.p25_score) ?? "—"}
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        <strong>
                          {useSaved && s.expected_strokes != null
                            ? s.expected_strokes.toFixed(2)
                            : (h.optimal_expected_strokes?.toFixed(2) ?? "—")}
                        </strong>
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {(useSaved && s.p75_score != null ? s.p75_score : h.p75_score) ?? "—"}
                      </td>
                      <td onClick={() => onSelectHole(h.hole)} style={{ cursor: "pointer" }}>
                        {(useSaved && s.worst_score != null ? s.worst_score : h.worst_score) ?? "—"}
                      </td>
                      <td>
                        {!useSaved && h.best_club_id && (
                          <button
                            type="button"
                            className="tiny-btn"
                            disabled={saveBusy}
                            title={`Save ${h.best_club_name} (${h.optimal_expected_strokes?.toFixed(2)} avg) for Hole ${h.hole}`}
                            onClick={() => {
                              void saveHoleStrategyApi({
                                player_id: playerId,
                                hole: h.hole,
                                par: h.par,
                                label: `Plan A: ${h.best_club_name}`,
                                source: "projected",
                                shot_clubs: [h.best_club_id],
                                aim_mode: "fairway",
                                best_score: h.best_score ?? null,
                                p25_score: h.p25_score ?? null,
                                expected_strokes: h.optimal_expected_strokes,
                                p75_score: h.p75_score ?? null,
                                worst_score: h.worst_score ?? null,
                                ideal_score: h.best_score ?? null,
                                trial_count: h.trial_count ?? projection.count ?? Number(count),
                                fairway_rate: h.fairway_rate,
                                water_rate: h.water_rate,
                                wind_speed_m_s: Number(wind) || 0,
                                wind_from_deg: Number(windFrom) || 0,
                              }).then((next) => {
                                onSavedChange(next);
                                setSaveNote(`Saved ${h.best_club_name} (${h.optimal_expected_strokes?.toFixed(2)} avg) for Hole ${h.hole}.`);
                              });
                            }}
                          >
                            Save
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button type="button" className="full-width" disabled={saveBusy} onClick={() => void saveAllBest()}>
              Save best plan for all 18 holes
            </button>
            <small className="note">
              Exact same seed ({projection.seed ?? seed}) and {projection.count ?? count} trials as Compare plans —
              opening any hole and hitting Compare plans reproduces these exact numbers.
            </small>
          </div>
        )}
      </div>

      {/* Shaded Landing Zones & Aiming Points Card */}
      {targetZones?.mapped && (
        <div className="optimal-zones-card">
          <div className="optimal-zones-card__head">
            <div>
              <small className="eyebrow">Shaded target zones &amp; aim points</small>
              <strong>⊕ Aim markers match each plan’s club</strong>
            </div>
            <label className="zone-toggle">
              <input
                type="checkbox"
                checked={showZones}
                onChange={(e) => setShowZones(e.target.checked)}
              />
              Shade map
            </label>
          </div>
          <div className="map-layer-toggles" role="group" aria-label="Show on map">
            <button
              type="button"
              aria-pressed={showPlanA}
              style={{ borderColor: planColors[0] }}
              onClick={() => setShowPlanA((v) => !v)}
            >
              {showPlanA ? "✓ " : ""}Plan A
            </button>
            <button
              type="button"
              aria-pressed={showPlanB}
              style={{ borderColor: planColors[1] }}
              onClick={() => setShowPlanB((v) => !v)}
            >
              {showPlanB ? "✓ " : ""}Plan B
            </button>
            <button
              type="button"
              aria-pressed={showZones}
              onClick={() => setShowZones((v) => !v)}
            >
              {showZones ? "✓ " : ""}Zones
            </button>
          </div>
          <ul className="optimal-zone-list">
            {targetZones.zones
              .filter((z) => z.kind !== "pin_inner")
              .map((z) => (
                <li key={z.id} style={{ borderLeftColor: z.color }}>
                  <strong>{z.label}</strong>
                  <small>{z.sublabel}</small>
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Saved strategy badge for this hole */}
      {savedForHole && (
        <div className="saved-badge">
          <div>
            <strong>Saved:</strong> {savedForHole.label}
            <div className="saved-badge__metrics">
              {savedForHole.best_score != null && <span>Best {savedForHole.best_score}</span>}
              {savedForHole.p25_score != null && <span>75th {savedForHole.p25_score}</span>}
              {savedForHole.expected_strokes != null && (
                <span>
                  <b>Avg {savedForHole.expected_strokes.toFixed(2)}</b>
                </span>
              )}
              {savedForHole.p75_score != null && <span>25th {savedForHole.p75_score}</span>}
              {savedForHole.worst_score != null && <span>Worst {savedForHole.worst_score}</span>}
            </div>
          </div>
          <button type="button" className="icon-btn" disabled={saveBusy} onClick={() => void clearSavedHole(hole)}>
            Clear
          </button>
        </div>
      )}

      {/* Conditions & Two Custom Plans */}
      <details className="plan-setup" open={!result}>
        <summary>
          {result
            ? `Edit plans · ${count} trials · wind ${wind} m/s`
            : "Customize Plan A & Plan B"}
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
        <div className="plan-builders">
          {renderClubSequence("Plan A", planColors[0], clubsA, setClubsA, aimA, setAimA)}
          {renderClubSequence("Plan B", planColors[1], clubsB, setClubsB, aimB, setAimB)}
        </div>
        <div className="controls">
          <select aria-label="Trials per plan" value={count} onChange={(e) => setCount(e.target.value)}>
            {[12, 24, 36, 50].map((n) => (
              <option key={n} value={n}>
                {n} trials
              </option>
            ))}
          </select>
          <button type="button" className="primary" disabled={!online || busy} onClick={() => void runCompare()}>
            {busy ? "Simulating both…" : "Compare plans"}
          </button>
          {busy && (
            <button type="button" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          )}
        </div>
        <small className="note">
          Changing Plan A or Plan B’s tee club immediately updates its shaded landing zone and ⊕ aiming point on the
          map.
        </small>
      </details>

      {!online && <small className="risk-note">Connect the matching course server to run simulations.</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saveNote && (
        <p className="ok" role="status">
          {saveNote}
        </p>
      )}

      {result && (
        <>
          {/* Winner Recommendation Banner */}
          <div className="verdict">
            <div className="kicker">
              Paired scoring · {result.recommended.a_vs_b.pairs}/{result.count} finished pairs
            </div>
            <strong>
              Recommended: {result.recommended.label} ({result.recommended.name})
            </strong>
            <div className="plan-rates">
              <span>
                <b>{result.recommended.best ?? "—"}</b>Best
              </span>
              <span>
                <b>{result.recommended.p25 ?? "—"}</b>75th
              </span>
              <span>
                <b>{result.recommended.mean?.toFixed(2) ?? "—"}</b>Avg
              </span>
              <span>
                <b>{result.recommended.p75 ?? "—"}</b>25th
              </span>
              <span>
                <b>{result.recommended.worst ?? "—"}</b>Worst
              </span>
            </div>
            {result.recommended.a_vs_b.gained != null && (
              <small>
                {result.recommended.a_vs_b.gained === 0
                  ? "Plans tied on average"
                  : `Plan ${result.recommended.a_vs_b.gained > 0 ? "A" : "B"} leads by ${Math.abs(result.recommended.a_vs_b.gained).toFixed(2)} strokes`}
                {result.recommended.a_vs_b.standard_error != null
                  ? ` (SE ${result.recommended.a_vs_b.standard_error.toFixed(2)})`
                  : ""}
              </small>
            )}
            <div className="controls">
              <button
                type="button"
                className="primary"
                disabled={saveBusy}
                onClick={() => {
                  const recIdx = result.recommended.key === "plan_a" ? 0 : 1;
                  void saveOption(result.plans[recIdx], result.recommended.key);
                }}
              >
                Save best for Hole {result.hole}
              </button>
            </div>
          </div>

          {/* Detailed Plan A vs Plan B Table */}
          <table className="comparison">
            <thead>
              <tr>
                <th>Hole {result.hole}</th>
                {result.plans.map((p, i) => (
                  <th key={i} style={{ color: planColors[i] }}>
                    {i === 0 ? "A" : "B"} · {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ["Best case", (p: PlannedOption) => p.stats.best ?? "—"],
                ["75th (good day)", (p: PlannedOption) => p.stats.p25 ?? "—"],
                ["Average", (p: PlannedOption) => p.stats.mean?.toFixed(2) ?? "—"],
                ["25th (rough day)", (p: PlannedOption) => p.stats.p75 ?? "—"],
                ["Worst case", (p: PlannedOption) => p.stats.worst ?? "—"],
                ["Tee aim", (p: PlannedOption) => angleLabel(p.tee_aim.offset_deg)],
                ["Fairway", (p: PlannedOption) => percent((p.stats.tee_surfaces.fairway ?? 0) / result.count)],
                ["Penalties", (p: PlannedOption) => percent(p.stats.penalty_holes / result.count)],
                ["Unmapped tee", (p: PlannedOption) => percent((p.stats.tee_surfaces.unknown ?? 0) / result.count)],
                ["Unfinished", (p: PlannedOption) => p.stats.unfinished],
              ].map(([label, fn]) => (
                <tr key={label as string}>
                  <th>{label as string}</th>
                  {result.plans.map((p, i) => (
                    <td key={i}>{(fn as (p: PlannedOption) => string | number)(p)}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <th>Inspect</th>
                {result.plans.map((p, i) => (
                  <td key={i}>
                    <div className="inspect-btns">
                      {p.best_index != null && (
                        <button type="button" className="tiny-btn" onClick={() => jumpToTrial(i, p.best_index!)}>
                          Best
                        </button>
                      )}
                      {p.worst_index != null && (
                        <button type="button" className="tiny-btn" onClick={() => jumpToTrial(i, p.worst_index!)}>
                          Worst
                        </button>
                      )}
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <th>Save</th>
                {result.plans.map((p, i) => (
                  <td key={i}>
                    <button
                      type="button"
                      className="tiny-btn"
                      disabled={saveBusy}
                      onClick={() => void saveOption(p, i === 0 ? "plan_a" : "plan_b")}
                    >
                      Save {i === 0 ? "A" : "B"}
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>

          {/* Replay Trials & Shots */}
          <h3>Replay shots</h3>
          <div className="quick-view-row" role="group" aria-label="Quick view">
            <button
              type="button"
              className="tiny-btn"
              onClick={() => {
                setShowPlanA(true);
                setShowPlanB(true);
              }}
            >
              Both
            </button>
            <button
              type="button"
              className="tiny-btn"
              onClick={() => {
                setShowPlanA(true);
                setShowPlanB(false);
                setSelection([0, 0]);
              }}
            >
              Only A
            </button>
            <button
              type="button"
              className="tiny-btn"
              onClick={() => {
                setShowPlanA(false);
                setShowPlanB(true);
                setSelection([1, 0]);
              }}
            >
              Only B
            </button>
            <button
              type="button"
              className="tiny-btn"
              onClick={() => {
                const targetSide = side;
                const p = result.plans[targetSide];
                setShowPlanA(targetSide === 0);
                setShowPlanB(targetSide === 1);
                if (p.best_index != null) jumpToTrial(targetSide, p.best_index);
              }}
            >
              Best
            </button>
            <button
              type="button"
              className="tiny-btn"
              onClick={() => {
                const targetSide = side;
                const p = result.plans[targetSide];
                setShowPlanA(targetSide === 0);
                setShowPlanB(targetSide === 1);
                if (p.worst_index != null) jumpToTrial(targetSide, p.worst_index);
              }}
            >
              Worst
            </button>
          </div>
          <div className="plan-tabs plan-tabs--two">
            {result.plans.map((p, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={side === i}
                style={{ borderBottomColor: planColors[i] }}
                onClick={() => setSelection([i, 0])}
              >
                {i === 0 ? "Plan A" : "Plan B"} · {p.name}
              </button>
            ))}
          </div>

          <label className="trial-picker">
            Trial
            <select
              value={trialIds[side]}
              onChange={(e) => jumpToTrial(side, Number(e.target.value))}
            >
              {result.plans[side].trials.map((t, j) => (
                <option key={j} value={j}>
                  Trial {j + 1} · {t.score ?? "unfinished"}
                  {t.penalties ? " · penalty" : ""}
                </option>
              ))}
            </select>
          </label>

          {activeTrial && (
            <div className="trial">
              {activeTrial.shots.map((s, j) => (
                <button
                  key={j}
                  type="button"
                  className="shot-jump"
                  aria-pressed={shotIndex === j}
                  onClick={() => setSelection([side, j])}
                >
                  {j + 1} · {s.phase} · {s.club} <b>{yard(s.shot.carry_m)} yd</b>
                  <small>
                    {s.lie.replaceAll("_", " ")} → {s.shot.rest.surface_class.replaceAll("_", " ")} ·{" "}
                    {yard(s.shot.distance_remaining_m ?? 0)} yd left
                  </small>
                  {s.shot.rest.surface_class === "unknown" && (
                    <small className="risk-note">{dropLabel(s.shot)}</small>
                  )}
                  {["water", "wetland", "wetlands"].includes(s.shot.rest.surface_class) && (
                    <small className="risk-note">+1 · replay from previous lie</small>
                  )}
                </button>
              ))}
              {activeTrial.putts != null && (
                <small>
                  + {activeTrial.putts} simulated putt{activeTrial.putts === 1 ? "" : "s"}
                  {activeTrial.putts >= 3 ? " (3-putt)" : ""} → Score{" "}
                  <strong>{activeTrial.score}</strong>
                </small>
              )}
            </div>
          )}

          {cloudLoading && <small>Updating shot dispersion…</small>}

          <details className="section">
            <summary>Score distribution &amp; tee mix ({side === 0 ? "Plan A" : "Plan B"})</summary>
            {Object.entries(result.plans[side].stats.scores).map(([s, n]) => (
              <div key={s} className="score-row">
                {s}
                <i
                  style={{
                    width: percent((n / Math.max(1, result.plans[side].stats.finished)) * 0.7),
                    background: planColors[side],
                  }}
                />
                {percent(n / Math.max(1, result.plans[side].stats.finished))}
              </div>
            ))}
            <SurfaceBar counts={result.plans[side].stats.tee_surfaces} />
            <button
              type="button"
              onClick={() => {
                const nextSeed = seed + 1;
                setSeed(nextSeed);
                void runCompare(nextSeed);
              }}
            >
              New random draw (seed {seed})
            </button>
          </details>
        </>
      )}

      <details className="section">
        <summary>How percentiles &amp; aiming points work</summary>
        <p className="note">
          Each plan runs paired trials using your golfer’s real bag, miss tendencies, slope, lie, wind, and mapped
          hazards. <strong>Best</strong> is the lowest simulated score, <strong>75th (good day)</strong> beats 75% of
          trials, <strong>Avg</strong> is the mean, <strong>25th (rough day)</strong> is the higher-stroke quartile, and{" "}
          <strong>Worst</strong> is the highest simulated score. Each club’s shaded zone and ⊕ aiming marker show
          where that specific club targets on the fairway or green (adjusted for your lateral miss bias), alongside the
          10–15 ft approach pin ring and par 5 layup / go-for-it zones.
        </p>
      </details>
    </section>
  );
}
