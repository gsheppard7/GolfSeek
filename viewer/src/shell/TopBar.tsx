import { Icon } from "./MapNav";
import type { AppMode } from "./StatusDot";
import { StatusDot } from "./StatusDot";

export interface ScorecardHole {
  hole: number;
  name: string;
  par: number;
  yards: Record<string, number>;
  multiple_greens?: boolean;
}

export function TopBar({
  courseName,
  holeLabel,
  teeSetId,
  teeSets,
  onTeeSet,
  mode,
  onMode,
  playerName,
  driverCarryYd,
  onOpenProfiles,
  status,
  developer,
  onDeveloper,
  onHome,
}: {
  courseName: string;
  holeLabel: string;
  teeSetId: string;
  teeSets: { id: string; name: string }[];
  onTeeSet: (id: string) => void;
  /** Null while the landing view or a briefing is open, so neither tool looks active. */
  mode: AppMode | null;
  onMode: (mode: AppMode) => void;
  playerName: string;
  driverCarryYd?: number | null;
  onOpenProfiles: () => void;
  status: "checking" | "online" | "offline" | "busy";
  developer: boolean;
  onDeveloper: () => void;
  /** Opens the home view. Without it the brand is plain text, not a dead button. */
  onHome?: () => void;
}) {
  const brand = (
    <>
      <Icon name="flag" />
      <span className="topbar__names">
        <span className="eyebrow">GolfSeek</span>
        <strong>{courseName}</strong>
      </span>
    </>
  );
  return (
    <header className="topbar">
      {onHome ? (
        <button type="button" className="topbar__brand" title="Course home" onClick={onHome}>
          {brand}
          <span className="sr-only">, course home</span>
        </button>
      ) : (
        <div className="topbar__brand">{brand}</div>
      )}
      <nav className="main-tabs" aria-label="Primary tools">
        <button type="button" aria-pressed={mode === "oncourse"} onClick={() => onMode("oncourse")}>
          Caddie
        </button>
        <button type="button" aria-pressed={mode === "plan"} onClick={() => onMode("plan")}>
          Hole Planner
        </button>
        <button type="button" aria-pressed={mode === "shot"} onClick={() => onMode("shot")}>
          Shot Simulator
        </button>
      </nav>
      <p className="topbar__hole">{holeLabel}</p>
      <label className="topbar__tees">
        <span className="topbar__tees-label">Tees</span>
        <select value={teeSetId} onChange={(event) => onTeeSet(event.target.value)}>
          {teeSets.map((tee) => (
            <option key={tee.id} value={tee.id}>
              {tee.name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="profile-btn" onClick={onOpenProfiles} title="Switch or edit golfer profiles">
        <Icon name="golfer" />
        <span className="sr-only">Golfer: </span>
        <span className="profile-btn__name">{playerName}</span>
        {driverCarryYd ? <span className="profile-btn__carry">{Math.round(driverCarryYd)} yd</span> : null}
      </button>
      <StatusDot state={status} />
      <button
        type="button"
        className="dev-toggle"
        aria-pressed={developer}
        aria-label="Developer tools"
        title={developer ? "Hide developer tools" : "Show developer tools"}
        onClick={onDeveloper}
      >
        <Icon name="code" />
      </button>
    </header>
  );
}
