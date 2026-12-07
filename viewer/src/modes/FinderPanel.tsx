export function FinderPanel({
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
  surface,
  distanceM,
  error,
}: {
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
  surface: string | null;
  distanceM: number | null;
  error: string | null;
}) {
  return (
    <section className="mode-panel">
      <h2>Ball Finder</h2>
      <p className="note">Describe the shot you already hit. The map shows a search region, not a guaranteed spot.</p>
      {error && <p className="error">{error}</p>}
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
      <div className="controls">
        <button type="button" onClick={onFind} disabled={!ready || busy}>
          {busy ? "Estimating…" : "Search region"}
        </button>
        <button type="button" onClick={onConfirm}>
          Ball was here
        </button>
      </div>
      {note && <p className="note">{note}</p>}
      {surface && <p className="note">Most likely surface in the sample: {surface}.</p>}
      {distanceM != null && <p className="note">About {Math.round(distanceM / 0.9144)} yd from the start to the search center.</p>}
    </section>
  );
}
