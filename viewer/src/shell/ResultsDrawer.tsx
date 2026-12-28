import type { ReactNode } from "react";
import { dropLabel } from "../outcomes";
import { SurfaceBar } from "../OutcomePanel";
import { metersToYards } from "../geo";
import type { HoleShotCloud, HoleShotResult } from "../shot";
import { Icon } from "./MapNav";

function yards(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return "—";
  return `${Math.round(metersToYards(meters))} yd`;
}

/**
 * Floating drawer on wide screens, bottom sheet on narrow ones. Collapsing hides
 * the body but keeps it mounted, so the state of the panels inside survives.
 */
export function ShellDrawer({
  id,
  className,
  name,
  title,
  meta,
  notice,
  live,
  collapsed,
  onToggle,
  bodyClassName,
  children,
}: {
  id: string;
  className: string;
  /** Landmark name, stable while the title changes. */
  name: string;
  title: string;
  meta?: string;
  /** Shown even while the drawer is collapsed. */
  notice?: ReactNode;
  live?: boolean;
  collapsed: boolean;
  onToggle: () => void;
  bodyClassName?: string;
  children?: ReactNode;
}) {
  return (
    <section
      className={`shell-drawer ${className}${collapsed ? " is-collapsed" : ""}`}
      aria-label={name}
      aria-live={live ? "polite" : undefined}
    >
      <h2 className="shell-drawer__title">
        <button
          type="button"
          className="shell-drawer__toggle"
          aria-expanded={!collapsed}
          aria-controls={id}
          title={collapsed ? `Show ${name.toLowerCase()}` : `Hide ${name.toLowerCase()}`}
          onClick={onToggle}
        >
          <span>{title}</span>
          {meta && <span className="shell-drawer__meta">{meta}</span>}
          <Icon name="chevron" />
        </button>
      </h2>
      {notice}
      <div id={id} className={`shell-drawer__body${bodyClassName ? ` ${bodyClassName}` : ""}`} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}

export function ResultsDrawer({
  label,
  shot,
  cloud,
  comparisons,
  busy,
  collapsed,
  onToggle,
}: {
  label?: string;
  shot: HoleShotResult | null;
  cloud: HoleShotCloud | null;
  comparisons: { label: string; shot: HoleShotResult }[];
  busy: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  if (!shot && !cloud && comparisons.length === 0) return null;
  const roll = shot?.model === "practice_putt";
  const counts = cloud?.surface_mix?.counts;
  const completed = cloud?.trajectory_count_completed || 0;
  const rate = (name: string) =>
    counts && completed ? `${Math.round(((counts[name] || 0) / completed) * 100)}%` : null;
  return (
    <ShellDrawer
      id="results-drawer-body"
      className="results-drawer"
      name="Results"
      title={busy ? "Simulating" : (label ?? "Result")}
      meta={collapsed && shot && !roll ? yards(shot.carry_m) : undefined}
      live
      collapsed={collapsed}
      onToggle={onToggle}
    >
      {shot && (
        <dl className="results-drawer__metrics">
          <div>
            <dt>{roll ? "Putt" : "Carry"}</dt>
            <dd>{roll ? "Practice" : yards(shot.carry_m)}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{roll ? shot.total_m?.toFixed(2) + " m" : yards(shot.total_m ?? shot.carry_m)}</dd>
          </div>
          <div>
            <dt>Remaining</dt>
            <dd>{roll ? shot.distance_remaining_m?.toFixed(2) + " m" : yards(shot.distance_remaining_m)}</dd>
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
      {shot?.rest.surface_class === "unknown" && shot.drop !== undefined && (
        <p className="risk-note">{dropLabel(shot)}</p>
      )}
      {shot?.limit_exceeded && (
        <p className="warn">
          This shot passes the player's maximum. The drawn path is the full result, not a cut-off line.
        </p>
      )}
      {shot?.warnings?.slice(0, 2).map((warning) => (
        <p key={warning} className="note">
          {warning}
        </p>
      ))}
      {label && counts && (
        <div className="drawer-outcomes">
          <small>
            {roll && completed
              ? `Holed ${(((counts.holed ?? 0) * 100) / completed).toFixed(1)}% · `
              : "Modeled finishes · "}
            {completed} draws from this lie
          </small>
          <SurfaceBar counts={counts} />
        </div>
      )}
      {cloud && !label && (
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
    </ShellDrawer>
  );
}
