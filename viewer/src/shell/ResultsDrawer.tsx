import { metersToYards } from "../geo";
import type { HoleShotCloud, HoleShotResult } from "../shot";

function yards(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return "—";
  return `${Math.round(metersToYards(meters))} yd`;
}

export function ResultsDrawer({
  shot,
  cloud,
  comparisons,
  busy,
}: {
  shot: HoleShotResult | null;
  cloud: HoleShotCloud | null;
  comparisons: { label: string; shot: HoleShotResult }[];
  busy: boolean;
}) {
  if (!shot && !cloud && comparisons.length === 0) return null;
  const counts = cloud?.surface_mix?.counts;
  const completed = cloud?.trajectory_count_completed || 0;
  const rate = (name: string) => (counts && completed ? `${Math.round(((counts[name] || 0) / completed) * 100)}%` : null);
  return (
    <section className="results-drawer" aria-live="polite">
      <h2>{busy ? "Simulating" : "Result"}</h2>
      {shot?.limit_exceeded && (
        <p className="warn">This shot passes the player's maximum. The drawn path is the full result, not a cut-off line.</p>
      )}
      {shot?.warnings?.slice(0, 2).map((warning) => (
        <p key={warning} className="note">
          {warning}
        </p>
      ))}
      {shot && (
        <dl className="results-drawer__metrics">
          <div>
            <dt>Carry</dt>
            <dd>{yards(shot.carry_m)}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{yards(shot.total_m ?? shot.carry_m)}</dd>
          </div>
          <div>
            <dt>Remaining</dt>
            <dd>{yards(shot.distance_remaining_m)}</dd>
          </div>
          <div>
            <dt>Apex</dt>
            <dd>{shot.apex_m == null ? "—" : `${shot.apex_m.toFixed(1)} m`}</dd>
          </div>
          <div>
            <dt>Landing</dt>
            <dd>{shot.landing_angle_deg == null ? "—" : `${shot.landing_angle_deg.toFixed(0)}°`}</dd>
          </div>
          <div>
            <dt>Lie</dt>
            <dd>{shot.rest.surface_class}</dd>
          </div>
        </dl>
      )}
      {cloud && (
        <p className="note">
          {completed} draws{cloud.seed != null ? `, seed ${cloud.seed}` : ""}. Carry {yards(cloud.carry_m?.p50)} median
          {cloud.carry_m ? ` (${yards(cloud.carry_m.p10)}–${yards(cloud.carry_m.p90)})` : ""}.
          {rate("fairway") ? ` Fairway ${rate("fairway")}.` : ""}
          {rate("green") ? ` Green ${rate("green")}.` : ""}
          {rate("bunker") ? ` Bunker ${rate("bunker")}.` : ""}
          {rate("water") ? ` Water ${rate("water")}.` : ""}
          {cloud.uncertainty ? ` ${cloud.uncertainty}` : " Model-estimated region, not a field calibration."}
        </p>
      )}
      {comparisons.length > 0 && (
        <table className="results-drawer__compare">
          <thead>
            <tr>
              <th>Shot</th>
              <th>Carry</th>
              <th>Total</th>
              <th>Lie</th>
            </tr>
          </thead>
          <tbody>
            {comparisons.map((item) => (
              <tr key={item.label}>
                <td>{item.label}</td>
                <td>{yards(item.shot.carry_m)}</td>
                <td>{yards(item.shot.total_m)}</td>
                <td>{item.shot.rest.surface_class}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
