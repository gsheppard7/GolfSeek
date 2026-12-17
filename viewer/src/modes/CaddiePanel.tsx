import { dropLabel } from "../outcomes";
import type { ReactNode } from "react";
import type { HoleShotCloud, HoleShotResult } from "../shot";

export interface CaddieRecommendation {
  club_id?: string;
  club_name?: string;
  target_label?: string;
  aim_azimuth_deg?: number;
  target_distance_m?: number;
  expected_cost?: number;
  fairway_rate?: number;
  green_rate?: number;
  rough_rate?: number;
  water_rate?: number;
  unknown_rate?: number;
}

export interface CaddieStep {
  club: string;
  fromLie: string;
  carryYd: number | null;
  resultLie: string;
  remainingYd: number | null;
  shot?: HoleShotResult | null;
  cloud?: HoleShotCloud | null;
}

function shotRole(step: CaddieStep, index: number): string {
  if (index === 0 && step.fromLie === "tee") return "Tee";
  if (step.resultLie === "green") return "To the green";
  return "Approach";
}

function percent(rate: number | undefined): string {
  return `${Math.round((rate || 0) * 100)}%`;
}

export function CaddiePanel({
  preference,
  onPreference,
  busy,
  serverOnline,
  ready,
  canTake,
  onStartTee,
  onRecommend,
  onTake,
  onCancel,
  medianCarryYd,
  result,
  steps,
  notice,
  error,
  golfer,
  selectedStep,
  onSelectStep,
}: {
  preference: string;
  onPreference: (value: string) => void;
  busy: boolean;
  serverOnline: boolean;
  ready: boolean;
  canTake: boolean;
  onStartTee: () => void;
  onRecommend: () => void;
  onTake: () => void;
  onCancel: () => void;
  medianCarryYd: number | null;
  result: {
    formula?: string;
    note?: string;
    recommendation?: CaddieRecommendation | null;
    alternatives?: CaddieRecommendation[];
  } | null;
  steps: CaddieStep[];
  notice: string | null;
  error: string | null;
  golfer?: ReactNode;
  selectedStep: number | null;
  onSelectStep: (index: number | null) => void;
}) {
  const recommendation = result?.recommendation;
  return (
    <section className="mode-panel">
      <h2>AI Caddie</h2>
      <p className="note">
        Pick a hole, start from the tee, and take each recommended shot. The score is a practice estimate from simulated
        lies, not a rules decision and not strokes gained.
      </p>
      {!serverOnline && <p className="error">Shot simulation is offline.</p>}
      {error && <p className="error">{error}</p>}
      {notice && <p className="warn">{notice}</p>}
      <label>
        Preference
        <select value={preference} onChange={(event) => onPreference(event.target.value)}>
          <option value="conservative">Conservative</option>
          <option value="balanced">Balanced</option>
          <option value="aggressive">Aggressive</option>
        </select>
      </label>
      <div className="controls">
        <button type="button" onClick={onStartTee} disabled={!serverOnline || busy}>
          Start from tee
        </button>
        <button type="button" onClick={onRecommend} disabled={!ready || busy}>
          {busy ? "Comparing shots…" : "Recommend"}
        </button>
        <button type="button" onClick={onTake} disabled={!canTake || busy}>
          Take the highlighted rest
        </button>
        <button type="button" onClick={onCancel} disabled={!busy}>
          Cancel
        </button>
      </div>
      <p className="note">
        Click any rest in the cloud to play that shot. The highlighted rest is the one nearest the median carry.
      </p>
      {result?.formula && <p className="note">{result.formula}</p>}
      {result?.note && <p className="note">{result.note}</p>}
      {recommendation && (
        <p>
          Play {recommendation.club_name} toward {recommendation.target_label}
          {medianCarryYd != null ? ` · ${medianCarryYd} yd median` : ""}. Fairway {percent(recommendation.fairway_rate)}
          . Green {percent(recommendation.green_rate)}. Rough {percent(recommendation.rough_rate)}. Water{" "}
          {percent(recommendation.water_rate)}. Unmapped {percent(recommendation.unknown_rate)}.
        </p>
      )}
      {result?.alternatives?.map((item) => (
        <p key={`${item.club_name}-${item.target_label}-${item.aim_azimuth_deg}`} className="note">
          {item.club_name} · {item.target_label} · fairway {percent(item.fairway_rate)} · water{" "}
          {percent(item.water_rate)}
        </p>
      ))}
      {steps.length > 0 && (
        <>
          <h3>Hole summary</h3>
          <p className="note">Every shot stays on the hole. Click one to bring its path and dispersion back.</p>
          <div className="controls">
            <button
              type="button"
              onClick={() => onSelectStep(Math.max(0, (selectedStep ?? steps.length) - 1))}
              disabled={selectedStep === 0}
            >
              Previous shot
            </button>
            <button
              type="button"
              onClick={() => onSelectStep(selectedStep == null ? null : Math.min(steps.length - 1, selectedStep + 1))}
              disabled={selectedStep == null || selectedStep >= steps.length - 1}
            >
              Next shot
            </button>
            <button type="button" onClick={() => onSelectStep(null)} disabled={selectedStep == null}>
              Latest
            </button>
          </div>
          <ol className="caddie-steps">
            {steps.map((step, index) => (
              <li key={`${step.club}-${index}`}>
                <button
                  type="button"
                  className="shot-jump"
                  aria-pressed={selectedStep === index}
                  onClick={() => onSelectStep(index)}
                >
                  {shotRole(step, index)}: {step.club} from {step.fromLie}
                  {step.carryYd != null ? `, ${step.carryYd} yd` : ""}, finishes in {step.resultLie}{" "}
                  {dropLabel(step.shot)}
                  {step.remainingYd != null ? `, ${step.remainingYd} yd left` : ""}.
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      {golfer}
    </section>
  );
}
