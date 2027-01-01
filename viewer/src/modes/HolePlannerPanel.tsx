import type { Replay } from "../courseReplay";
import { CaddieMap } from "../CaddieMap.jsx";
import { openingFor, roundOpening } from "../caddieMap";
import { matchesPlayer } from "../entry/appView";
import type { GolferMiss } from "../round";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Club } from "../round";
import { SHOT_ASSUMPTION_WARNING, type HoleShotCloud } from "../shot";
import { planColors, percent, yard, dropLabel } from "../outcomes";
import { SurfaceBar } from "../OutcomePanel";
import { InfoDisclosure } from "./InfoDisclosure";
import "./panels.css";
import type { PlanProps, PlanScene } from "./PlanPanel";
import { SimulatePanel } from "./SimulatePanel";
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

type PlannerTab = "hole" | "round";

function angleLabel(degrees: number) {
  if (!degrees) return "At pin";
  return `${Math.abs(degrees).toFixed(1)}° ${degrees > 0 ? "R" : "L"}`;
}

function buildTrialDotsCloud(plan: PlannedOption, shotIdx: number, hole: number): HoleShotCloud | null {
  const xs: number[] = [];
  const zs: number[] = [];
  const surfaces: string[] = [];
  const carries: number[] = [];
  const counts: Record<string, number> = {};
  for (const trial of plan.trials) {
    const step = trial.shots[shotIdx];
    if (!step?.shot?.rest) continue;
    xs.push(step.shot.rest.local_x_m);
    zs.push(step.shot.rest.local_z_m);
    const surf = step.shot.rest.surface_class || "unknown";
    surfaces.push(surf);
    carries.push(step.shot.carry_m);
    counts[surf] = (counts[surf] ?? 0) + 1;
  }
  if (!xs.length) return null;
  return {
    hole,
    note: `Exact landing spots from all ${xs.length} simulated trials (${plan.label}).`,
    resting_local_x_m: xs,
    resting_local_z_m: zs,
    resting_surface: surfaces,
    resting_carry_m: carries,
    modes: [],
    trajectory_count_completed: xs.length,
    surface_mix: { counts },
  };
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

type PlannerProps = Pick<PlanProps, "mode" | "onMode" | "ball" | "pin" | "onBall" | "golfer"> & {
  hole: number;
  par: number | null;
  playerId: string;
  playerName: string;
  clubs: Club[];
  wind: string;
  windFrom: string;
  online: boolean;
  onSelectHole: (h: number) => void;
  onReplay: (replay:Replay)=>void;
  onScene: (scene: PlanScene | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  onFit: () => void;
  savedStrategies: SavedStrategiesResponse | null;
  courseId: string;
  preference: string;
  dispersion: number;
  miss: GolferMiss;
  ranges: Record<string, Record<string, number>>;
  onFocus: (points: {x:number;z:number}[]) => void;
  onSavedChange: (next: SavedStrategiesResponse) => void;
};

export function HolePlannerPanel(props: PlannerProps) {
  const { mode, onMode, hole } = props;
  return (
    <>
      <div className="gs-panel planner-modes" role="group" aria-label="Hole planning">
        {([["compare", "Compare & round"], ["hole", "Auto plan"], ["shot", "Auto shot"]] as const).map(
          ([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value}
              onClick={() => { if (mode !== value) onMode(value); }}>
              {label}
            </button>
          ),
        )}
      </div>
      {mode === "shot" || mode === "hole" ? (
        <SimulatePanel key={mode + hole} {...props} />
      ) : (
        <ComparisonPanel {...props} />
      )}
    </>
  );
}

function ComparisonPanel({
  courseId, miss, ranges, preference, onFocus,
  hole,
  par,
  playerId,
  playerName,
  clubs,
  wind,
  windFrom,
  online,
  onSelectHole,
  onScene, onReplay,
  onOptimalZones,
  onFit,
  savedStrategies,
  onSavedChange,
}: PlannerProps) {
  const flightClubs = useMemo(
    () => clubs.filter((c) => c.flight !== "not_modeled" && c.typical_carry_yd),
    [clubs],
  );
  const defaults = useMemo(() => defaultPlansForHole(flightClubs, par), [flightClubs, par]);
  const [subTab, setSubTab] = useState<PlannerTab>("hole");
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
  const [trialIds, setTrialIds] = useState<[number, number]>([0, 0]);
  const [[side, shotIndex], setSelection] = useState<[number, number]>([0, 0]);
  const [showZones, setShowZones] = useState(true);
  const [showPlanA, setShowPlanA] = useState(true);
  const [showPlanB, setShowPlanB] = useState(true);
  const [targetZones, setTargetZones] = useState<OptimalZonesResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const projAbortRef = useRef<AbortController | null>(null);
  const edited = useRef(false);
  const pendingAutoRunRef = useRef<{
    hole: number;
    clubsA: string[];
    clubsB: string[];
    aimA: "fairway" | "pin";
    runSeed: number;
    runCount: number;
  } | null>(null);

  const teeClubA = clubsA[0] || "";
  const teeClubB = clubsB[0] || "";

  // Live club-specific shaded landing zones + aiming points.
  useEffect(() => {
    if (result?.target_zones && result.hole === hole && online) {
      setTargetZones(result.target_zones);
      return;
    }
    setTargetZones(null);
    if (!online) {
      onOptimalZones(null);
      return;
    }
    // Standalone zones come from the saved bag in calm air. A comparison
    // supplies its own targets for transient weather and custom spreads.
    if (Number(wind) !== 0 || result) return;
    const ctl = new AbortController();
    fetchOptimalZones(hole, playerId, ctl.signal, { clubA: teeClubA, clubB: teeClubB })
      .then((data) => {
        if (!ctl.signal.aborted && data.hole === hole && matchesPlayer(data,courseId,playerId)) setTargetZones(data);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setTargetZones(null);
      });
    return () => ctl.abort();
  }, [hole, playerId, online, teeClubA, teeClubB, wind, windFrom, preference, JSON.stringify([miss, ranges]), result]);

  useEffect(() => {
    const filtered = targetZones
      ? {
          ...targetZones,
          zones: targetZones.zones.filter((z) => {
            if (z.slot === "plan_a") return showPlanA;
            if (z.slot === "plan_b") return showPlanB;
            return true;
          }),
          routes: targetZones.routes.filter((r) => {
            if (r.id.endsWith("plan_a")) return showPlanA;
            if (r.id.endsWith("plan_b")) return showPlanB;
            return true;
          }),
        }
      : null;
    onOptimalZones(showZones ? filtered : null);
  }, [showZones, showPlanA, showPlanB, targetZones, onOptimalZones]);

  // Reset defaults on hole/profile switch; auto-run if coming from an 18-hole card click.
  useEffect(() => {
    edited.current = false;
    const saved = savedStrategies?.holes?.[String(hole)];
    const projHole = projection?.holes?.find((h) => h.hole === hole);
    const d = defaultPlansForHole(flightClubs, par);
    const pending = pendingAutoRunRef.current;

    const nextA =
      pending && pending.hole === hole
        ? pending.clubsA
        : saved?.shot_clubs?.length
          ? saved.shot_clubs
          : projHole?.best_club_id
            ? [projHole.best_club_id]
            : d.a;
    const altClubId = projHole?.alternatives?.[0]?.club_id;
    const nextB =
      pending && pending.hole === hole
        ? pending.clubsB
        : altClubId && altClubId !== nextA[0]
          ? [altClubId]
          : d.b[0] !== nextA[0]
            ? d.b
            : d.a[0] !== nextA[0]
              ? d.a
              : d.b;
    const nextAimA = pending && pending.hole === hole ? pending.aimA : (saved?.aim_mode ?? "fairway");

    setClubsA(nextA);
    setClubsB(nextB);
    setAimA(nextAimA);
    setAimB("fairway");
    setShowPlanA(true);
    setShowPlanB(true);
    setResult(null);
    setSaveNote("");
    setError("");
    onScene(null);

    if (pending && pending.hole === hole) {
      pendingAutoRunRef.current = null;
      void runCompareWith(hole, nextA, nextB, nextAimA, "fairway", pending.runSeed, pending.runCount);
    }
    return () => abortRef.current?.abort();
  }, [hole, par, playerId, flightClubs.length]);

  useEffect(() => {
    setResult(null);
    onScene(null);
    setProjection(null);
    return () => {
      abortRef.current?.abort();
      projAbortRef.current?.abort();
    };
  }, [wind, windFrom, playerId, preference, online, count, JSON.stringify([miss, ranges])]);

  // Draw ALL shots (tee -> approach -> chip -> putt guide) and the EXACT
  // resting dots from the active plan's simulated trials (zero mismatched draws).
  useEffect(() => {
    if (!result) return;
    const trials = result.plans.map((p, i) => p.trials[trialIds[i]]);
    const activeTrial = trials[side];
    const clampedIndex = Math.min(shotIndex, Math.max(0, activeTrial.shots.length - 1));
    const aims = result.plans.map((p) => p.tee_aim);
    const cloud = buildTrialDotsCloud(result.plans[side], clampedIndex, result.hole);
    onScene({
      trials,
      aims,
      pin: result.pin,
      side,
      index: clampedIndex,
      visibleSides: [showPlanA, showPlanB],
      choose: (s: number, idx: number) => setSelection([s, idx]),
      cloud,
    });
  }, [result, trialIds, side, shotIndex, showPlanA, showPlanB, onScene]);

  async function runCompareWith(
    targetHole: number,
    listA: string[],
    listB: string[],
    modeA: "fairway" | "pin",
    modeB: "fairway" | "pin",
    runSeed: number,
    runCount: number,
  ) {
    if (!online) return;
    edited.current = true;
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError("");
    setSaveNote("");
    try {
      const data = await planHoleApi(
        {
          hole: targetHole,
          player_id: playerId, preference, miss, club_ranges: ranges,
          count: runCount,
          seed: runSeed,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          plan_a: { label: "Plan A", shot_clubs: listA.filter(Boolean), aim_mode: modeA },
          plan_b: { label: "Plan B", shot_clubs: listB.filter(Boolean), aim_mode: modeB },
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      if (data.hole !== targetHole || !matchesPlayer(data,courseId,playerId)) throw new Error("Plan selection changed. Retry.");
      setResult(data);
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

  async function runCompare(overrideSeed?: number) {
    await runCompareWith(hole, clubsA, clubsB, aimA, aimB, overrideSeed ?? seed, Number(count));
  }

  function rerunWithNewSeed() {
    const nextSeed = seed + 1;
    setSeed(nextSeed);
    void runCompare(nextSeed);
  }

  function openProjectedHole(h: RoundProjectionResponse["holes"][number]) {
    const saved = savedStrategies?.holes?.[String(h.hole)];
    const d = defaultPlansForHole(flightClubs, h.par);
    const nextA = saved?.shot_clubs?.length
      ? saved.shot_clubs
      : h.best_club_id
        ? [h.best_club_id]
        : d.a;
    const altId = h.alternatives?.[0]?.club_id;
    const nextB = altId && altId !== nextA[0] ? [altId] : d.b[0] !== nextA[0] ? d.b : d.a;
    const nextAimA = saved?.aim_mode ?? "fairway";
    const runSeed = projection?.seed ?? seed;
    const runCount = projection?.count ?? Number(count);

    setSubTab("hole");
    setShowPlanA(true);
    setShowPlanB(true);

    if (h.hole === hole) {
      setClubsA(nextA);
      setClubsB(nextB);
      setAimA(nextAimA);
      setAimB("fairway");
      void runCompareWith(h.hole, nextA, nextB, nextAimA, "fairway", runSeed, runCount);
    } else {
      pendingAutoRunRef.current = { hole: h.hole, clubsA: nextA, clubsB: nextB, aimA: nextAimA, runSeed, runCount };
      onSelectHole(h.hole);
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
          player_id: playerId, preference, miss, club_ranges: ranges,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          seed,
          count: Number(count),
          refresh,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      if (!matchesPlayer(data,courseId,playerId)) throw new Error("Round selection changed. Retry.");
      setProjection(data);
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
        fairway_rate: plan.stats.tee_surfaces.fairway ? plan.stats.tee_surfaces.fairway / result.count : 0,
        penalty_rate: plan.stats.penalty_holes / result.count,
        wind_speed_m_s: Number(wind) || 0,
        wind_from_deg: Number(windFrom) || 0,
      });
      onSavedChange(next);
      setProjection(null);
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
      setProjection(null);
      setSaveNote(`Cleared saved strategy for Hole ${targetHole}.`);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaveBusy(false);
    }
  }

  async function saveProjected(onlyHole?: number) {
    if (!online || !projection || !savedStrategies || saveBusy) return;
    setSaveBusy(true);
    setSaveNote("");
    try {
      let latest = savedStrategies;
      let total = 0;
      for (const h of projection.holes) {
        if (onlyHole != null && onlyHole !== h.hole) continue;
        if (!h.mapped || !h.best_club_id || h.using_saved || h.saved_strategy || latest.holes[String(h.hole)]) continue;
        latest = await saveHoleStrategyApi({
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
        });
        onSavedChange(latest);
        setProjection(null);
        total++;
      }
      setSaveNote(`Saved ${total} new strategies. Existing plans kept.`);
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
  const projectedForHole = projection?.holes?.find((h) => h.hole === hole) ?? null;
  const opening = subTab === "hole" && result ? openingFor(hole, result) :
    projectedForHole && !savedForHole ? roundOpening(projectedForHole) : null;
  // A late initial saved-list reply may fill an untouched draft only.
  useEffect(() => {
    if (edited.current || !savedForHole?.shot_clubs.length) return;
    setClubsA(savedForHole.shot_clubs);
    setAimA(savedForHole.aim_mode ?? "fairway");
  }, [hole, savedForHole]);

  function editPlan(change: () => void) {
    edited.current = true;
    abortRef.current?.abort();
    setResult(null);
    onScene(null);
    change();
  }
  function replayTrial(side:number, index:number) {
    if (!result) return;
    const option = result.plans[side];
    jumpToTrial(side,index);
    onReplay({title:option.label+" · Trial "+(index+1),strokes:option.trials[index].shots,fullHole:true});
  }
  const recommended = result?.recommended.key === "plan_a" ? 0 : 1;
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
            <span className="club-slot__num" style={{ boxShadow: `inset 0 0 0 1px ${color}` }}>
              {idx + 1}
            </span>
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
                aria-label={`Remove ${label} shot ${idx + 1}`}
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
    <section className="mode-panel planner gs-panel">
      <div className="kicker">
        Hole {hole}
        {par ? ` · par ${par} (double bogey cap ${par + 2})` : ""} · {playerName}
      </div>
      <h2>Hole Planner</h2>
      {opening && <CaddieMap opening={opening} clubs={clubs} onFocus={onFocus}/>}
      <small>Modeled outcomes · Close rankings can change with the sample. No field calibration.
        Saved scores reflect the original run. Standalone zones use the saved bag in calm air.</small>

      {/* Clean 2-tab switcher: Compare hole vs 18-hole round */}
      <div className="planner-subtabs" role="tablist" aria-label="Hole planner view">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "hole"}
          onClick={() => setSubTab("hole")}
        >
          Compare hole
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "round"}
          onClick={() => setSubTab("round")}
        >
          18-hole round ({savedStrategies?.saved_count ?? 0}/18)
        </button>
      </div>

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

      {/* ==================== TAB 1: COMPARE HOLE ==================== */}
      {subTab === "hole" && (
        <>
          {/* Recommendation first */}
          {result && (
            <div className="verdict">
              <div className="kicker">Recommended · {result.recommended.label}</div>
              <strong>{result.recommended.name}</strong>
              <button type="button" className="primary"
                onClick={()=>replayTrial(recommended,result.plans[recommended].selected)}>
                ▶ Replay recommended hole in 3D
              </button>
              <div className="gs-lead">
                <b className="gs-num">{result.recommended.mean?.toFixed(2) ?? "—"}</b>
                <span>Expected score{result.par ? ` · par ${result.par}` : ""}</span>
              </div>
              <div className="plan-rates">
                <span>
                  <b>{result.recommended.best ?? "—"}</b>Best
                </span>
                <span>
                  <b>{result.recommended.p25 ?? "—"}</b>75th
                </span>
                <span>
                  <b>{result.recommended.p75 ?? "—"}</b>25th
                </span>
                <span>
                  <b>{result.recommended.worst ?? "—"}</b>Worst
                </span>
              </div>
              <small>
                Paired scoring · {result.recommended.a_vs_b.pairs}/{result.count} pairs
              </small>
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
                <button type="button" disabled={busy || !online} onClick={rerunWithNewSeed}>
                  {busy ? "Simulating…" : "New random draw"}
                </button>
              </div>
            </div>
          )}
          {!result && !savedForHole && !projectedForHole?.best_club_id && (
            <p className="note gs-empty">Compare Plan A and Plan B to see a recommendation and expected score.</p>
          )}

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

          {projectedForHole?.best_club_id && !result && (
            <div className="saved-badge projected-pick-badge">
              <div>
                <strong>18-hole pick:</strong> {projectedForHole.best_club_name}
                {projectedForHole.alternatives?.[0] && (
                  <small>
                    {" "}
                    (vs {projectedForHole.alternatives[0].club_name}{" "}
                    {projectedForHole.alternatives[0].expected_strokes?.toFixed(2) ?? "—"})
                  </small>
                )}
                <div className="saved-badge__metrics">
                  {projectedForHole.best_score != null && <span>Best {projectedForHole.best_score}</span>}
                  {projectedForHole.p25_score != null && <span>75th {projectedForHole.p25_score}</span>}
                  {projectedForHole.optimal_expected_strokes != null && (
                    <span>
                      <b>Avg {projectedForHole.optimal_expected_strokes.toFixed(2)}</b>
                    </span>
                  )}
                  {projectedForHole.p75_score != null && <span>25th {projectedForHole.p75_score}</span>}
                  {projectedForHole.worst_score != null && <span>Worst {projectedForHole.worst_score}</span>}
                </div>
              </div>
              <button
                type="button"
                className="tiny-btn"
                disabled={busy || !online}
                onClick={() => openProjectedHole(projectedForHole)}
              >
                {busy ? "Loading…" : "Show plan"}
              </button>
            </div>
          )}

          {/* Plan A & B club + strategy controls (always visible for quick swaps!) */}
          <div className="plan-setup plan-setup--inline">
            <div className="plan-builders">
              {renderClubSequence("Plan A", planColors[0], clubsA, v => editPlan(() => setClubsA(v)), aimA, v => editPlan(() => setAimA(v)))}
              {renderClubSequence("Plan B", planColors[1], clubsB, v => editPlan(() => setClubsB(v)), aimB, v => editPlan(() => setAimB(v)))}
            </div>
            <div className="controls">
              <button type="button" className="primary" disabled={!online || busy} onClick={() => void runCompare()}>
                {busy ? "Simulating both…" : result ? "Re-simulate" : "Compare plans"}
              </button>
              {busy && (
                <button type="button" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </button>
              )}
            </div>
            <details className="section">
              <summary>
                {count} trials · seed {seed}
              </summary>
              <div className="compact-env-row">
                <label>
                  Trials
                  <select aria-label="Trials per plan" value={count} onChange={(e) => setCount(e.target.value)}>
                    {[12, 24, 36, 50].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {result && (
                <button type="button" disabled={!online || busy} onClick={rerunWithNewSeed}>
                  New seed ({seed})
                </button>
              )}
            </details>
          </div>

          <h3>Show on map</h3>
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
            <button type="button" aria-pressed={showZones} onClick={() => setShowZones((v) => !v)}>
              {showZones ? "✓ " : ""}Zones
            </button>
          </div>

          {result && (
            <>
              {/* Full Shot-by-Shot Replay (Best / Worst / Tee / Approach / Chip / Putts) */}
              <h3>View shots</h3>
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
                    const p = result.plans[side];
                    setShowPlanA(side === 0);
                    setShowPlanB(side === 1);
                    if (p.best_index != null) jumpToTrial(side, p.best_index);
                  }}
                >
                  Best ({result.plans[side].stats.best ?? "—"})
                </button>
                <button
                  type="button"
                  className="tiny-btn"
                  onClick={() => {
                    const p = result.plans[side];
                    setShowPlanA(side === 0);
                    setShowPlanB(side === 1);
                    if (p.worst_index != null) jumpToTrial(side, p.worst_index);
                  }}
                >
                  Worst ({result.plans[side].stats.worst ?? "—"})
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
                <select value={trialIds[side]} onChange={(e) => jumpToTrial(side, Number(e.target.value))}>
                  {result.plans[side].trials.map((t, j) => (
                    <option key={j} value={j}>
                      Trial {j + 1} · {t.score ?? "unfinished"}
                      {t.putts != null && t.putts >= 3 ? " · 3-putt" : ""}
                      {t.penalties ? " · penalty" : ""}
                    </option>
                  ))}
                </select>
              </label>

              {activeTrial && (
                <div className="trial">
                  <button type="button" disabled={!activeTrial.shots.length} onClick={()=>replayTrial(side,trialIds[side])}>
                    ▶ Replay trial in 3D
                  </button>
                  {!!activeTrial.shots[shotIndex]?.shot.trajectory?.length && <button type="button"
                    onClick={()=>onReplay({title:"Shot "+(shotIndex+1),fullHole:false,strokes:[activeTrial.shots[shotIndex]]})}>
                    ▶ Replay shot {shotIndex+1} in 3D
                  </button>}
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

              {/* Side-by-side comparison table */}
              <h3>Plan A vs. Plan B</h3>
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
                    <tr key={label as string} className={label === "Average" ? "is-lead" : undefined}>
                      <th>{label as string}</th>
                      {result.plans.map((p, i) => (
                        <td key={i}>{(fn as (p: PlannedOption) => string | number)(p)}</td>
                      ))}
                    </tr>
                  ))}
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
              </details>
            </>
          )}

          {targetZones?.mapped && (
            <details className="section">
              <summary>Target zone details</summary>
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
            </details>
          )}
        </>
      )}

      {/* ==================== TAB 2: 18-HOLE ROUND ==================== */}
      {subTab === "round" && (
        <>
          {/* 18-hole Simulation Card */}
          <div className="round-strip">
            <div className="optimal-zones-card__head">
              <small className="eyebrow">18-hole simulation</small>
              <small className="note">
                seed {projection?.seed ?? seed} · {projection?.count ?? count} trials
              </small>
            </div>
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
                vs par {projection.summary.total_par}
              </small>
            )}
            <div className="round-strip__actions">
              <button
                type="button"
                className="primary"
                disabled={!online || projBusy}
                onClick={() => void loadRoundProjection(!!projection)}
              >
                {projBusy ? "Simulating 18…" : projection ? "Re-run 18 holes" : "Simulate 18 holes"}
              </button>
              {projection && (
                <button type="button" disabled={saveBusy || !savedStrategies} onClick={() => void saveProjected()}>
                  Save unsaved holes
                </button>
              )}
            </div>
          </div>

          {projection && (
            <div className="round-card-wrap round-card-wrap--tall">
              <table className="comparison round-table">
                <thead>
                  <tr>
                    <th>#</th>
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
                      <tr key={h.hole} className={h.hole === hole ? "is-current" : useSaved ? "is-saved-row" : ""}>
                        <th onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {h.hole}
                          {useSaved ? "✓" : ""}
                        </th>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {useSaved ? s.label.replace(/^Plan [AB]: /, "") : (h.best_club_name ?? "—")}
                        </td>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {(useSaved && s.best_score != null ? s.best_score : h.best_score) ?? "—"}
                        </td>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {(useSaved && s.p25_score != null ? s.p25_score : h.p25_score) ?? "—"}
                        </td>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          <strong>
                            {useSaved && s.expected_strokes != null
                              ? s.expected_strokes.toFixed(2)
                              : (h.optimal_expected_strokes?.toFixed(2) ?? "—")}
                          </strong>
                        </td>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {(useSaved && s.p75_score != null ? s.p75_score : h.p75_score) ?? "—"}
                        </td>
                        <td onClick={() => openProjectedHole(h)} style={{ cursor: "pointer" }}>
                          {(useSaved && s.worst_score != null ? s.worst_score : h.worst_score) ?? "—"}
                        </td>
                        <td>
                          {!useSaved && h.best_club_id && (
                            <button
                              type="button"
                              className="tiny-btn"
                              disabled={saveBusy || !savedStrategies || !!savedStrategies.holes[String(h.hole)]}
                              onClick={() => void saveProjected(h.hole)}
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
              <small className="note">
                Click any hole row to open it in <strong>Compare hole</strong> with its picked club, full tee →
                approach → putt replay, and Best/Worst buttons.
              </small>
            </div>
          )}

          {/* My Saved Round Card */}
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
            </div>
            {(savedStrategies?.saved_count ?? 0) > 0 && (
              <>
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
                      {Object.values(savedStrategies?.holes ?? {})
                        .sort((a, b) => a.hole - b.hole)
                        .map((s) => (
                          <tr key={s.hole} className={s.hole === hole ? "is-current" : "is-saved-row"}>
                            <th
                              onClick={() => {
                                setSubTab("hole");
                                onSelectHole(s.hole);
                              }}
                              style={{ cursor: "pointer" }}
                            >
                              {s.hole}
                            </th>
                            <td
                              onClick={() => {
                                setSubTab("hole");
                                onSelectHole(s.hole);
                              }}
                              style={{ cursor: "pointer" }}
                            >
                              <strong className="saved-label-cell">{s.label.replace(/^Plan [AB]: /, "")}</strong>
                            </td>
                            <td>{s.best_score ?? "—"}</td>
                            <td>{s.p25_score ?? "—"}</td>
                            <td>{s.expected_strokes != null ? s.expected_strokes.toFixed(2) : "—"}</td>
                            <td>{s.p75_score ?? "—"}</td>
                            <td>{s.worst_score ?? "—"}</td>
                            <td>
                              <button
                                type="button"
                                className="tiny-btn"
                                title={`Remove saved plan for hole ${s.hole}`}
                                disabled={saveBusy}
                                onClick={() => void clearSavedHole(s.hole)}
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      <InfoDisclosure badge="Model estimate" label="Assumptions" tone="warn">
        <p>{SHOT_ASSUMPTION_WARNING}</p>
        <p>Model estimates based on unverified mapping.</p>
      </InfoDisclosure>
    </section>
  );
}
