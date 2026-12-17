import type { HoleShotCloud } from "../shot";
import type { Club } from "../round";
import { AreaList } from "../OutcomePanel";
import { rangeError, yard } from "../outcomes";

export function FinderPanel({
  tools,
  startDir,
  curve,
  strike,
  confidence,
  carryMin,
  carryMax,
  onStartDir,
  onCurve,
  onStrike,
  onConfidence,
  onCarryMin,
  onCarryMax,
  busy,
  ready,
  onFind,
  onConfirm,
  note,
  cloud,
  error,
}: {
  tools: {
    clubs: Club[];
    club: string;
    onClub: (id: string) => void;
    lie: string;
    aim: number | null;
    distance: number | null;
    pick: string;
    onPick: (v: "start" | "aim" | "confirm") => void;
    onTee: () => void;
    onPin: () => void;
    online: boolean;
    canSave: boolean;
    active: number;
    onArea: (i: number) => void;
  };
  startDir: string;
  curve: string;
  strike: string;
  confidence: string;
  carryMin: string;
  carryMax: string;
  onStartDir: (value: string) => void;
  onCurve: (value: string) => void;
  onStrike: (value: string) => void;
  onConfidence: (value: string) => void;
  onCarryMin: (value: string) => void;
  onCarryMax: (value: string) => void;
  busy: boolean;
  ready: boolean;
  onFind: () => void;
  onConfirm: () => void;
  note: string | null;
  cloud: HoleShotCloud | null;
  error: string | null;
}) {
  const invalid = rangeError(carryMin, carryMax);
  return (
    <section className="mode-panel finder">
      <div className="kicker">Recovery · model estimate</div>
      <h2>Ball Finder</h2>
      <p className="note">Set the ball and intended line. Describe the miss to narrow your search.</p>
      <div className="controls segment">
        <button onClick={tools.onTee}>Use tee</button>
        <button aria-pressed={tools.pick === "start"} onClick={() => tools.onPick("start")}>
          Pick ball
        </button>
        <button aria-pressed={tools.pick === "aim"} onClick={() => tools.onPick("aim")}>
          Pick aim
        </button>
        <button onClick={tools.onPin}>Pin</button>
      </div>
      <div className="readout">
        <b>{tools.lie}</b>
        <span>
          {tools.aim == null
            ? "Choose a target"
            : Math.round((tools.aim + 450) % 360) + "° bearing · " + yard(tools.distance ?? 0) + " yd"}
        </span>
      </div>
      <label>
        Club used
        <select value={tools.club} onChange={(e) => tools.onClub(e.target.value)}>
          {tools.clubs
            .filter((c) => c.flight !== "not_modeled")
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.typical_carry_yd} yd
              </option>
            ))}
        </select>
      </label>
      <div className="two">
        <label>
          Started
          <select value={startDir} onChange={(event) => onStartDir(event.target.value)}>
            <option value="">Not sure</option>
            <option value="left">Left</option>
            <option value="straight">Straight</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label>
          Curved
          <select value={curve} onChange={(event) => onCurve(event.target.value)}>
            <option value="">Not sure</option>
            <option value="left">Left</option>
            <option value="straight">Straight</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label>
          Strike
          <select value={strike} onChange={(event) => onStrike(event.target.value)}>
            <option value="">Not sure</option>
            <option value="good">Good</option>
            <option value="average">Average</option>
            <option value="mishit">Mishit</option>
          </select>
        </label>
        <label>
          Confidence
          <select value={confidence} onChange={(event) => onConfidence(event.target.value)}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
        <label>
          Carry from yd
          <input value={carryMin} onChange={(event) => onCarryMin(event.target.value)} />
        </label>
        <label>
          Carry to yd
          <input value={carryMax} onChange={(event) => onCarryMax(event.target.value)} />
        </label>
      </div>
      <button className="primary wide" onClick={onFind} disabled={!ready || busy || !!invalid}>
        {busy ? "Estimating…" : "Search region"}
      </button>
      {(error || invalid) && <p className="error">{error || invalid}</p>}
      {!ready && (
        <p className="note">
          {!tools.online
            ? "Connect the matching shot server to search."
            : "Choose Use tee or pick a ball and aim on the map."}
        </p>
      )}
      {note && <p className="note">{note}</p>}
      {cloud && (
        <>
          <small>
            {cloud.completed_draws} trajectories · {cloud.resampled_count} weighted draws
          </small>
          <AreaList areas={cloud.areas ?? []} active={tools.active} onSelect={tools.onArea} />
          {cloud.distance_to_search_m != null && (
            <p>First search point · {yard(cloud.distance_to_search_m)} yd from launch</p>
          )}
          <div className="controls">
            <button aria-pressed={tools.pick === "confirm"} onClick={() => tools.onPick("confirm")}>
              Pick found ball
            </button>
            <button disabled={!tools.online || !tools.canSave || busy} onClick={onConfirm}>
              Save find
            </button>
          </div>
          {tools.pick === "confirm" && (
            <small>Click the found position on the map. Save only after checking the pink marker.</small>
          )}
        </>
      )}
    </section>
  );
}
