import { useEffect, useRef, useState, type ReactNode } from "react";
import "./entry.css";
import { LAUNCH_CARDS, landingSummary, launchDelay, shown, UNAVAILABLE, type LandingInput, type LaunchId } from "./landing";

export interface LandingViewProps extends LandingInput {
  playerName?: string | null;
  /** Course or server problems, shown above the summary. */
  notice?: ReactNode;
  onPlayHole: () => void;
  onPlanHole: () => void;
  onSimulateShot: () => void;
  onOpenProfile: () => void;
}

const ICONS: Record<LaunchId, string> = {
  play: "M7 21V3l10 4-10 4M4 21h9",
  plan: "M4 20c0-7 14-5 14-13M4 20h.01M18 4v.01M14 7h8",
  simulate: "M3 19C7 6 15 5 21 14M21 14v-5M21 14h-5",
  profile: "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-5 4-7 8-7s8 2 8 7",
};

export function LandingView(props: LandingViewProps) {
  const summary = landingSummary(props);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  function launch(id: LaunchId) {
    if (leaving) return;
    const go = {
      play: props.onPlayHole,
      plan: props.onPlanHole,
      simulate: props.onSimulateShot,
      profile: props.onOpenProfile,
    }[id];
    const delay = launchDelay(id, window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (!delay) {
      go();
      return;
    }
    setLeaving(true);
    timer.current = setTimeout(() => {
      setLeaving(false);
      go();
    }, delay);
  }

  const stats: [string, string, string][] = [
    ["Par", shown(summary.par), summary.holeCount ? `${summary.holeCount} holes on the scorecard` : "Scorecard"],
    [
      "Yards",
      shown(summary.yards),
      summary.teeName ? `${summary.teeName} tees · scorecard` : "Selected tee · scorecard",
    ],
    [
      "Mapped",
      summary.mappedCount == null ? UNAVAILABLE : `${summary.mappedCount}${summary.holeCount ? ` / ${summary.holeCount}` : ""}`,
      "Holes on the course map",
    ],
    ["Saved", shown(summary.savedCount), "Hole strategies for this golfer"],
  ];

  return (
    <div className={leaving ? "gs-entry gs-entry-landing is-leaving" : "gs-entry gs-entry-landing"} tabIndex={-1}>
      <header className="gs-entry-hero">
        <div className="gs-entry-hero-art" aria-hidden="true">
          <i className="gs-entry-hill gs-entry-hill--far" />
          <i className="gs-entry-hill gs-entry-hill--mid" />
          <i className="gs-entry-hill gs-entry-hill--near" />
          <i className="gs-entry-flag" />
        </div>
        <div className="gs-entry-hero-text">
          <p className="gs-entry-kicker">GolfSeek</p>
          <h1>{summary.courseName}</h1>
          <span className={`gs-entry-badge gs-entry-badge--${summary.verification}`}>{summary.verificationText}</span>
        </div>
      </header>

      <div className="gs-entry-landing-body">
        {props.notice}
        <section className="gs-entry-summary" aria-label="Course summary">
          <dl>
            {stats.map(([label, value, note]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={value === UNAVAILABLE ? "is-missing" : undefined}>{value}</dd>
                <dd className="gs-entry-stat-note">{note}</dd>
              </div>
            ))}
          </dl>
          {summary.verificationNote && (
            <details>
              <summary>About this map</summary>
              <p>{summary.verificationNote}</p>
            </details>
          )}
        </section>

        <nav className="gs-entry-launch" aria-label="Start">
          {LAUNCH_CARDS.map((card) => (
            <button
              key={card.id}
              type="button"
              className={`gs-entry-launch-card gs-entry-launch-card--${card.id}`}
              data-launch={card.id}
              onClick={() => launch(card.id)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={ICONS[card.id]} />
              </svg>
              <strong>{card.title}</strong>
              <span>{card.id === "profile" && props.playerName ? `${props.playerName}. ${card.text}` : card.text}</span>
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
