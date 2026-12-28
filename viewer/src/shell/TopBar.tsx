import type { AppMode } from "./StatusDot";
import { APP_MODES, StatusDot } from "./StatusDot";

export interface ScorecardHole {
  hole: number;
  name: string;
  par: number;
  yards: Record<string, number>;
  multiple_greens?: boolean;
}

export function TopBar({
  courseName,
  courseDraft,
  onCourseDraft,
  onLoadCourse,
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
}: {
  courseName: string;
  courseDraft: string;
  onCourseDraft: (value: string) => void;
  onLoadCourse: () => void;
  holeLabel: string;
  teeSetId: string;
  teeSets: { id: string; name: string }[];
  onTeeSet: (id: string) => void;
  mode: AppMode;
  onMode: (mode: AppMode) => void;
  playerName: string;
  driverCarryYd?: number | null;
  onOpenProfiles: () => void;
  status: "checking" | "online" | "offline" | "busy";
  developer: boolean;
  onDeveloper: () => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar__brand">
        <span className="eyebrow">GolfSeek</span>
        <strong>{courseName}</strong>
      </div>
      <nav className="main-tabs" aria-label="Primary tools">
        <button type="button" aria-pressed={mode === "plan"} onClick={() => onMode("plan")}>
          Hole Planner
        </button>
        <button type="button" aria-pressed={mode === "shot"} onClick={() => onMode("shot")}>
          Shot Simulator
        </button>
      </nav>
      <button type="button" className="profile-btn" onClick={onOpenProfiles} title="Switch or edit golfer profiles">
        <span className="profile-btn__label">Golfer</span>
        <strong>
          {playerName}
          {driverCarryYd ? ` (${Math.round(driverCarryYd)} yd)` : ""}
        </strong>
      </button>
      <p className="topbar__hole">{holeLabel}</p>
      <label className="topbar__tees">
        Tees
        <select value={teeSetId} onChange={(event) => onTeeSet(event.target.value)}>
          {teeSets.map((tee) => (
            <option key={tee.id} value={tee.id}>
              {tee.name}
            </option>
          ))}
        </select>
      </label>
      <form
        className="topbar__course"
        onSubmit={(event) => {
          event.preventDefault();
          onLoadCourse();
        }}
      >
        <label>
          Course
          <input value={courseDraft} onChange={(event) => onCourseDraft(event.target.value)} />
        </label>
        <button type="submit">Load</button>
      </form>
      {developer && (
        <label>
          Legacy
          <select value={mode} onChange={(event) => onMode(event.target.value as AppMode)}>
            {APP_MODES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="button" onClick={onDeveloper}>
        {developer ? "Hide settings" : "Settings"}
      </button>
      <StatusDot state={status} />
    </header>
  );
}
