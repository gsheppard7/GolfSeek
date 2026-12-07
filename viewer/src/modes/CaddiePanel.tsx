export function CaddiePanel({
  preference,
  onPreference,
  busy,
  serverOnline,
  ready,
  onRecommend,
  result,
  error,
}: {
  preference: string;
  onPreference: (value: string) => void;
  busy: boolean;
  serverOnline: boolean;
  ready: boolean;
  onRecommend: () => void;
  result: {
    formula?: string;
    note?: string;
    recommendation?: { club_name?: string; target_label?: string; expected_cost?: number; fairway_rate?: number; water_rate?: number } | null;
    alternatives?: { club_name?: string; target_label?: string; expected_cost?: number }[];
  } | null;
  error: string | null;
}) {
  return (
    <section className="mode-panel">
      <h2>AI Caddie</h2>
      <p className="note">Recommendations come from the course polygons and a small set of simulated shots. This is a practice estimate, not a rules decision.</p>
      {!serverOnline && <p className="error">Shot simulation is offline.</p>}
      {error && <p className="error">{error}</p>}
      <label>
        Preference
        <select value={preference} onChange={(event) => onPreference(event.target.value)}>
          <option value="conservative">Conservative</option>
          <option value="balanced">Balanced</option>
          <option value="aggressive">Aggressive</option>
        </select>
      </label>
      <button type="button" onClick={onRecommend} disabled={!ready || busy}>
        {busy ? "Comparing shots…" : "Recommend"}
      </button>
      {result?.formula && <p className="note">{result.formula}</p>}
      {result?.note && <p className="note">{result.note}</p>}
      {result?.recommendation && (
        <p>
          Play {result.recommendation.club_name} toward {result.recommendation.target_label}. Estimated cost{" "}
          {result.recommendation.expected_cost?.toFixed(2)}. Fairway {Math.round((result.recommendation.fairway_rate || 0) * 100)}%. Water{" "}
          {Math.round((result.recommendation.water_rate || 0) * 100)}%.
        </p>
      )}
      {result?.alternatives?.map((item) => (
        <p key={`${item.club_name}-${item.target_label}`} className="note">
          {item.club_name} · {item.target_label} · cost {item.expected_cost?.toFixed(2)}
        </p>
      ))}
    </section>
  );
}
