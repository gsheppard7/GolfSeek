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
      <nav className="main-tabs" aria-label="Tools">
        {(["finder", "plan", "shotlab"] as const).map((id, i) => (
          <button key={id} aria-pressed={mode === id} onClick={() => onMode(id)}>
            {["Find ball", "Plan hole", "Shot Lab"][i]}
          </button>
        ))}
      </nav>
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
      <p className="topbar__hole">{holeLabel}</p>
      <label>
        Card tees
        <select value={teeSetId} onChange={(event) => onTeeSet(event.target.value)}>
          {teeSets.map((tee) => (
            <option key={tee.id} value={tee.id}>
              {tee.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        All tools
        <select value={mode} onChange={(event) => onMode(event.target.value as AppMode)}>
          {APP_MODES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
              {item.ready ? "" : " (not yet)"}
            </option>
          ))}
        </select>
      </label>
      <p className="topbar__player">{playerName}</p>
      <button type="button" onClick={onDeveloper}>
        {developer ? "Hide diagnostics" : "Settings"}
      </button>
      <StatusDot state={status} />
    </header>
  );
}
