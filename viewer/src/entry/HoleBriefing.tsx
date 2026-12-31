import type { SimulationCard } from "../caddieMap";
import { CaddieMap, CaddieControls, type CaddieControlsProps } from "../CaddieMap.jsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { yard, type XY } from "../outcomes";
import type { OptimalZonesResponse } from "../plannerApi";
import {
  pinDistanceText,
  strokesText,
  ZONE_STAGES,
  zoneStyle,
  type ZoneScene,
  type ZoneStageId,
} from "../strategyZones";
import { MODEL_ESTIMATE_NOTE, SOURCE_LABELS, type BriefingStep, type HoleBriefingModel } from "./briefing";
import "./entry.css";
import { HolePicker } from "./HolePicker";
import { shown, UNAVAILABLE } from "./landing";
import { useHoleBriefing, type HoleBriefingInputs } from "./useHoleBriefing";

export interface HoleBriefingProps extends HoleBriefingInputs {
  controls?: CaddieControlsProps;
  onDecision?: (card: SimulationCard) => void;
  /** Course or server problems, shown above the panel. */
  notice?: ReactNode;
  onSelectHole: (hole: number) => void;
  /** Local meters to frame on the map. */
  onFocusStep: (points: XY[]) => void;
  onZones: (scene: ZoneScene | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  onOpenPlanner: (hole: number) => void;
  onOpenSimulator: (hole: number) => void;
  onOpenSpotView: () => void;
  /** Reports every change to the briefing, so Spot View can follow one that is still loading. */
  onBriefing?: (briefing: HoleBriefingModel | null) => void;
  onClose: () => void;
}

/** The Play a Hole flow. Mount it in the shell dock, where the tool drawer otherwise sits. */
export function HoleBriefing(props: HoleBriefingProps) {
  const { hole } = props;
  const playerId = props.controls?.value.playerId ?? props.playerId;
  const teeSet = props.controls?.tees.find(t => t.id === props.controls?.value.teeId) ?? props.teeSet;
  const { model, optimalZones, zoneMap, runPlan, cancelPlan, retry } = useHoleBriefing(props.controls ? {
    ...props, ...props.controls.value,
    teeSet,
  } : props);
  const [picking, setPicking] = useState(false);
  const [activeStep, setActiveStep] = useState<string | null>(null);
  const [wantedStage, setWantedStage] = useState<ZoneStageId>("tee");
  const [zoneId, setZoneId] = useState<string | null>(null);

  useEffect(() => {
    // The hole strip can also change the hole while the picker is open.
    setPicking(false);
    setActiveStep(null);
    setWantedStage("tee");
    setZoneId(null);
  }, [hole, playerId]);

  const stage = zoneMap?.stages.find((item) => item.id === wantedStage) ?? zoneMap?.stages[0] ?? null;
  const scene = useMemo<ZoneScene | null>(
    () =>
      stage && hole != null
        ? {
            hole,
            zones: stage.zones,
            selected: stage.zones.some((zone) => zone.id === zoneId) ? zoneId : null,
            choose: setZoneId,
          }
        : null,
    [stage, hole, zoneId],
  );

  // Read callbacks through a ref so inline handlers cannot retrigger these effects.
  const handlers = useRef(props);
  handlers.current = props;
  useEffect(() => handlers.current.onZones(scene), [scene]);
  useEffect(() => handlers.current.onOptimalZones(optimalZones), [optimalZones]);
  useEffect(() => handlers.current.onBriefing?.(model), [model]);
  useEffect(
    () => () => {
      handlers.current.onZones(null);
      handlers.current.onOptimalZones(null);
      handlers.current.onBriefing?.(null);
    },
    [],
  );

  const dock = useRef<HTMLDivElement>(null);
  const showPicker = !model || picking;
  useEffect(() => {
    // Swapping panels removes the control that was used. Keep keyboard focus here.
    if (document.activeElement === document.body) dock.current?.focus({ preventScroll: true });
  }, [showPicker, hole]);

  const panel =
    !model || picking ? (
      <HolePicker
        holes={props.holes}
        teeSet={teeSet}
        selected={hole}
        mappedHoles={props.mappedHoles}
        savedStrategies={props.courseId && props.savedStrategies?.course_id !== props.courseId ? null : props.savedStrategies}
        playerId={playerId}
        onSelectHole={(next) => {
          setPicking(false);
          props.onSelectHole(next);
        }}
        onClose={model ? () => setPicking(false) : props.onClose}
      />
    ) : (
      <BriefingCard
        model={model}
        controls={props.controls}
        onDecision={props.onDecision}
        clubs={props.clubs}
        onFocus={props.onFocusStep}
        activeStep={activeStep}
        stage={stage?.id ?? null}
        selectedZone={scene?.selected ?? null}
        onStep={(step) => {
          setActiveStep(step.id);
          setWantedStage(step.stage);
          if (step.points.length) props.onFocusStep(step.points);
        }}
        onStage={setWantedStage}
        onZone={setZoneId}
        onRunPlan={runPlan}
        onCancelPlan={cancelPlan}
        onRetry={retry}
        onPickHole={() => setPicking(true)}
        onSelectHole={props.onSelectHole}
        onOpenPlanner={() => props.onOpenPlanner(model.hole)}
        onOpenSimulator={() => props.onOpenSimulator(model.hole)}
        onOpenSpotView={props.onOpenSpotView}
        onClose={props.onClose}
      />
    );

  return (
    <div ref={dock} className="gs-entry gs-entry-dock" tabIndex={-1}>
      {props.notice}
      {panel}
    </div>
  );
}

export interface BriefingCardProps {
  controls?: CaddieControlsProps;
  onDecision?: (card: SimulationCard) => void;
  clubs?: HoleBriefingInputs["clubs"];
  onFocus?: HoleBriefingProps["onFocusStep"];
  model: HoleBriefingModel;
  activeStep: string | null;
  stage: ZoneStageId | null;
  selectedZone: string | null;
  onStep: (step: BriefingStep) => void;
  onStage: (stage: ZoneStageId) => void;
  onZone: (id: string) => void;
  onRunPlan: () => void;
  onCancelPlan: () => void;
  onRetry: () => void;
  onPickHole: () => void;
  onSelectHole: (hole: number) => void;
  onOpenPlanner: () => void;
  onOpenSimulator: () => void;
  onOpenSpotView: () => void;
  onClose: () => void;
}

const STATUS_TEXT: Partial<Record<HoleBriefingModel["status"], string>> = {
  loading: "Loading strategy for this hole…",
  offline: "Shot simulation is offline. Scorecard and saved details still show here.",
  error: "Strategy could not be loaded for this hole.",
  partial: "Part of this briefing could not be loaded.",
  unmapped: "This hole is not mapped yet, so there are no target lines, zones or hazard warnings.",
};

const yards = (meters: number | null) => (meters == null ? null : `${yard(meters)} yd`);

/** Presentation only, so every state can be rendered without a server. */
export function BriefingCard(props: BriefingCardProps) {
  const { model, activeStep, stage, selectedZone } = props;
  const stages = ZONE_STAGES.filter(([id]) => [...model.best, ...model.avoid].some((item) => item.stage === id));
  const failed = model.status === "error" || model.status === "partial";
  const statusText = STATUS_TEXT[model.status];
  return (
    <section
      className="gs-entry gs-entry-panel gs-entry-briefing"
      aria-label={`Hole ${model.hole} briefing`}
      data-status={model.status}
    >
      <header className="gs-entry-panel-head">
        <button
          type="button"
          className="gs-entry-icon-btn"
          aria-label="Previous hole"
          disabled={model.hole <= 1}
          onClick={() => props.onSelectHole(model.hole - 1)}
        >
          ‹
        </button>
        <button type="button" className="gs-entry-hole-title" title="Choose another hole" onClick={props.onPickHole}>
          <span className="gs-entry-kicker">Hole {model.hole} ▾</span>
          {model.name && <strong>{model.name}</strong>}
        </button>
        <button
          type="button"
          className="gs-entry-icon-btn"
          aria-label="Next hole"
          disabled={model.hole >= 18}
          onClick={() => props.onSelectHole(model.hole + 1)}
        >
          ›
        </button>
        <button type="button" className="gs-entry-icon-btn" aria-label="Close briefing" onClick={props.onClose}>
          ×
        </button>
      </header>

      <dl className="gs-entry-numbers">
        <div>
          <dt>Scorecard par</dt>
          <dd className={model.par == null ? "is-missing" : undefined}>{shown(model.par)}</dd>
        </div>
        <div>
          <dt>{model.teeName ? `Scorecard yards, ${model.teeName}` : "Scorecard yards"}</dt>
          <dd className={model.yards == null ? "is-missing" : undefined}>{shown(model.yards)}</dd>
        </div>
      </dl>
      {model.opening && <CaddieMap opening={model.opening} onSelect={props.onDecision} clubs={props.clubs} onFocus={props.onFocus}
        avoid={model.avoid.filter(a => a.stage === "tee").map(a => a.zone)}/>}
      {props.controls && <CaddieControls {...props.controls}/>}

      {(statusText || model.problems.length > 0) && (
        <div className={`gs-entry-status gs-entry-status--${model.status}`} role={failed ? "alert" : "status"}>
          {statusText && <p>{statusText}</p>}
          {model.problems.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
          {failed && (
            <button type="button" className="gs-entry-btn" data-action="retry" onClick={props.onRetry}>
              Try again
            </button>
          )}
        </div>
      )}

      {(model.strategy === "none" || model.strategy === "unknown") && (
        <div className="gs-entry-empty">
          <p>
            {model.strategy === "none"
              ? "No saved strategy for this hole."
              : "Saved strategies are not available right now."}
          </p>
          {model.canRunPlan && (
            <button type="button" className="gs-entry-btn is-primary" data-action="run-plan" onClick={props.onRunPlan}>
              Simulate a plan
            </button>
          )}
          {model.planStatus === "loading" && (
            <p role="status">
              Simulating two plans…{" "}
              <button type="button" className="gs-entry-btn" onClick={props.onCancelPlan}>
                Cancel
              </button>
            </p>
          )}
          {model.planProblem && <p role="alert">{model.planProblem}</p>}
        </div>
      )}

      {model.steps.length > 0 && (
        <>
          <h3>Tee to green</h3>
          <ol className="gs-entry-steps">
            {model.steps.map((step) => (
              <li key={step.id}>
                <button
                  type="button"
                  className={step.optional ? "gs-entry-step is-optional" : "gs-entry-step"}
                  data-step={step.id}
                  aria-pressed={activeStep === step.id}
                  title={step.points.length ? "Show this shot on the map" : "No map position for this shot"}
                  onClick={() => props.onStep(step)}
                >
                  <span className="gs-entry-step-title">
                    {step.optional && "Option · "}
                    {step.title}
                  </span>
                  <strong>{step.club ?? "Club unavailable"}</strong>
                  <b>{yards(step.distanceM) ?? "—"}</b>
                  <span className="gs-entry-step-target">
                    {step.target ?? "Target line unavailable"}
                    {step.remainingM != null && ` · ${yards(step.remainingM)} to the pin`}
                  </span>
                  {activeStep === step.id && step.detail && <span className="gs-entry-step-detail">{step.detail}</span>}
                  <small>{SOURCE_LABELS[step.source]}</small>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}

      {model.status !== "unmapped" && model.status !== "loading" && (
        <>
          <h3>Watch for</h3>
          {model.hazardNote && <p className="gs-entry-note">{model.hazardNote}</p>}
          {model.hazards.length > 0 && (
            <>
              <ul className="gs-entry-hazards">
                {model.hazards.slice(0, 3).map((hazard) => (
                  <li key={hazard.id}>
                    {hazard.text}
                    {hazard.lowConfidence && " (low confidence)"}
                  </li>
                ))}
              </ul>
              {model.hazards.length > 3 && (
                <p className="gs-entry-note">{model.hazards.length - 3} more in the zones below.</p>
              )}
              <small className="gs-entry-source">{SOURCE_LABELS[model.hazards[0].source]}</small>
            </>
          )}
        </>
      )}

      {model.cards.length > 0 && (
        <div className="gs-entry-cards">
          {model.cards.map((card) => (
            <article key={card.id} className={`gs-entry-card gs-entry-card--${card.id}`}>
              <strong>{card.title}</strong>
              <p>{card.body}</p>
              <small>{SOURCE_LABELS[card.source]}</small>
            </article>
          ))}
        </div>
      )}

      {stages.length > 0 && (
        <details className="gs-entry-zones">
          <summary>Best and avoid zones</summary>
          <div className="gs-entry-segment" role="group" aria-label="Shot">
            {stages.map(([id, name]) => (
              <button key={id} type="button" aria-pressed={stage === id} onClick={() => props.onStage(id)}>
                {name}
              </button>
            ))}
          </div>
          {(["best", "avoid"] as const).map((group) => (
            <div key={group} data-zones={group}>
              <h4>{group === "best" ? "Best" : "Avoid"}</h4>
              <ul>
                {model[group]
                  .filter((item) => item.stage === stage)
                  .map(({ zone }) => (
                    <li key={zone.id}>
                      <button
                        type="button"
                        className="gs-entry-zone"
                        aria-pressed={selectedZone === zone.id}
                        onClick={() => props.onZone(zone.id)}
                      >
                        <b style={{ color: zoneStyle(zone).color }}>{zoneStyle(zone).label}</b> {zone.title}
                        <small>
                          {pinDistanceText(zone)} · {strokesText(zone.deltaStrokes)}
                          {zone.lowConfidence && " · low confidence"}
                        </small>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          <small className="gs-entry-source">{SOURCE_LABELS.zones}</small>
        </details>
      )}

      <footer className="gs-entry-actions">
        <button type="button" className="gs-entry-btn is-primary" data-action="planner" onClick={props.onOpenPlanner}>
          Hole Planner
        </button>
        <button type="button" className="gs-entry-btn" data-action="simulator" onClick={props.onOpenSimulator}>
          Shot Simulator
        </button>
        <button type="button" className="gs-entry-btn" data-action="spot" onClick={props.onOpenSpotView}>
          From My Spot
        </button>
      </footer>
      <p className="gs-entry-note">
        {MODEL_ESTIMATE_NOTE}
        {model.mappedLengthM != null && ` Mapped tee to pin: ${yards(model.mappedLengthM) ?? UNAVAILABLE}.`}
      </p>
    </section>
  );
}
