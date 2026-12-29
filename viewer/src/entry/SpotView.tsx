import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import type { HoleBriefingModel } from "./briefing";
import "./entry.css";
import {
  createSpotSession,
  POSE_UNAVAILABLE,
  routeDiagram,
  SPOT_DIAGRAM_NOTICE,
  SPOT_LOCALIZATION_NOTICE,
  SPOT_PRIVACY_NOTICE,
  spotCard,
  unavailablePoseProvider,
  type SpotCaptureKind,
  type SpotCaptureSource,
  type SpotPose,
  type SpotPoseProvider,
} from "./spotView";

export interface SpotViewProps {
  open: boolean;
  briefing: HoleBriefingModel;
  onClose: () => void;
  /** Leave out to use the browser's file inputs. */
  captureSource?: SpotCaptureSource;
  poseProvider?: SpotPoseProvider;
}

export function SpotView({ open, ...props }: SpotViewProps) {
  return open ? <SpotDialog {...props} /> : null;
}

const CHOICES: [SpotCaptureKind, string][] = [
  ["library", "Choose photo"],
  ["camera", "Take photo"],
];

function SpotDialog({
  briefing,
  onClose,
  captureSource,
  poseProvider = unavailablePoseProvider,
}: Omit<SpotViewProps, "open">) {
  const [session] = useState(() => createSpotSession());
  const { photo, error } = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const [pose, setPose] = useState<SpotPose>(POSE_UNAVAILABLE);
  const [shot, setShot] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const { hole } = briefing;

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    session.dispatch({ type: "open" });
    if (element && !element.open) element.showModal();
    return () => {
      session.dispatch({ type: "close" });
      element?.close();
      // The dialog is already out of the page here, so the browser does not restore focus itself.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [session]);

  useEffect(() => {
    const ctl = new AbortController();
    setPose(POSE_UNAVAILABLE);
    setShot(0);
    poseProvider
      .getPose({ hole, signal: ctl.signal })
      .catch(() => POSE_UNAVAILABLE)
      .then((next) => {
        if (!ctl.signal.aborted) setPose(next);
      });
    return () => ctl.abort();
  }, [poseProvider, hole]);

  function pick(event: ChangeEvent<HTMLInputElement>, kind: SpotCaptureKind) {
    const file = event.currentTarget.files?.[0];
    if (file) session.select(file, kind);
    // Let the same file be chosen again.
    event.currentTarget.value = "";
  }

  async function capture(source: SpotCaptureSource, kind: SpotCaptureKind) {
    try {
      const blob = await source.capture(kind);
      if (blob) session.select(blob, kind);
    } catch (reason) {
      session.dispatch({ type: "reject", message: reason instanceof Error ? reason.message : String(reason) });
    }
  }

  // The briefing can finish loading while this is open, with fewer steps than before.
  const shown = Math.max(0, Math.min(shot, briefing.steps.length - 1));
  const card = spotCard(briefing, shown);
  const drawn = briefing.steps.filter((step) => step.line && !step.optional);
  const route = routeDiagram(drawn.flatMap((step) => (step.line ? [step.line] : [])));
  // The tee shot can have no target line, and then the diagram starts at a later shot.
  const routeStart = drawn[0]?.stage === "tee" ? "tee" : "start of the first available line";

  return (
    <dialog
      ref={dialog}
      className="gs-entry gs-entry-spot"
      aria-label={`Spot View, hole ${hole}`}
      // Keep map shortcuts from firing behind the dialog.
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        // A dismissed file chooser also bubbles a cancel event.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="gs-entry-panel-head">
        <div>
          <p className="gs-entry-kicker">Spot View</p>
          <h2>From my spot</h2>
        </div>
        <button type="button" className="gs-entry-icon-btn" aria-label="Close Spot View" onClick={onClose}>
          ×
        </button>
      </header>

      <div className="gs-entry-spot-stage">
        {photo ? (
          <img
            src={photo.url}
            alt={`Your photo for hole ${hole}`}
            onError={() => session.dispatch({ type: "unreadable" })}
          />
        ) : (
          <p className="gs-entry-spot-empty">Add a photo of your view to see the plan beside it.</p>
        )}
        <div className="gs-entry-spot-card">
          <strong>{card.title}</strong>
          <span>{card.yardage}</span>
          {briefing.status === "loading" && <span role="status">Loading strategy for this hole…</span>}
          {briefing.steps.length > 1 && (
            <div className="gs-entry-segment" role="group" aria-label="Shot">
              {briefing.steps.map((step, i) => (
                <button key={step.id} type="button" aria-pressed={shown === i} onClick={() => setShot(i)}>
                  {step.title}
                </button>
              ))}
            </div>
          )}
          <span>{card.shot}</span>
          <b>{card.distance}</b>
          <span>{card.target}</span>
          {card.source && <small>{card.source}</small>}
          {card.advice.length > 0 && (
            <details open>
              <summary>Advice</summary>
              {card.advice.map((item) => (
                <p key={item.title}>
                  <strong>{item.title}.</strong> {item.body} <small>{item.source}</small>
                </p>
              ))}
            </details>
          )}
        </div>
        <figure className="gs-entry-spot-route">
          {route.length > 0 && (
            <svg
              viewBox="0 0 120 160"
              role="img"
              aria-label={`Overhead diagram of the target line, ${routeStart} at the bottom`}
            >
              {route.map((line, i) => (
                <g key={i}>
                  <line {...line} />
                  <circle cx={line.x1} cy={line.y1} r="3" />
                  <circle className="is-target" cx={line.x2} cy={line.y2} r="4" />
                </g>
              ))}
            </svg>
          )}
          <figcaption>{route.length ? "Overhead diagram" : "Target line unavailable"}</figcaption>
        </figure>
      </div>

      {error && (
        <div className="gs-entry-status gs-entry-status--error" role="alert">
          {error}
        </div>
      )}

      <div className="gs-entry-actions">
        {CHOICES.map(([kind, label]) =>
          captureSource ? (
            <button key={kind} type="button" className="gs-entry-btn" onClick={() => void capture(captureSource, kind)}>
              {label}
            </button>
          ) : (
            <label key={kind} className="gs-entry-btn gs-entry-file">
              {label}
              <input
                type="file"
                accept="image/*"
                {...(kind === "camera" ? { capture: "environment" as const } : {})}
                onChange={(event) => pick(event, kind)}
              />
            </label>
          ),
        )}
      </div>

      <ul className="gs-entry-spot-notes">
        <li>
          {pose.status === "available"
            ? `Position from ${pose.source}, accurate to about ${Math.round(pose.accuracyM)} m.`
            : pose.reason || SPOT_LOCALIZATION_NOTICE}
        </li>
        <li>{SPOT_DIAGRAM_NOTICE}</li>
        <li>{SPOT_PRIVACY_NOTICE}</li>
      </ul>
    </dialog>
  );
}
