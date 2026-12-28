import { useMemo } from "react";
import { areaColors, elevationProfile, percent, surfaceShares, yard, type Area, type XY } from "./outcomes";
import type { Manifest } from "./geo";
import type { HoleShotResult } from "./shot";
import { InfoDisclosure } from "./modes/InfoDisclosure";
import "./modes/panels.css";

const colors: Record<string, string> = {
  holed: "#c5ff88",
  fairway: "#89d978",
  green: "#51e6bc",
  bunker: "#ffd694",
  water: "#69c2ff",
  rough: "#dbb765",
  unknown: "#aab2be",
  deep_rough: "#ce856f",
};

export function SurfaceBar({ counts }: { counts: Record<string, number> }) {
  const shares = surfaceShares(counts);
  return (
    <div className="surface-mix gs-outcome">
      <div className="mix-track" aria-hidden="true">
        {shares.map((s) => (
          <i key={s.name} style={{ width: percent(s.share), background: colors[s.name] ?? "#ccb4ff" }} />
        ))}
      </div>
      <div className="mix-key">
        {shares.map((s) => (
          <span key={s.name} title={s.n + " outcomes"}>
            <i style={{ background: colors[s.name] ?? "#ccb4ff" }} />
            {s.name.replaceAll("_", " ")} <b>{percent(s.share)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AreaList({
  areas,
  active,
  onSelect,
}: {
  areas: Area[];
  active: number;
  onSelect: (i: number) => void;
}) {
  return (
    <section className="finder-bands gs-outcome">
      <h3>Search order</h3>
      {areas.map((a, i) => (
        <button type="button" className="zone" key={i} aria-pressed={i === active} onClick={() => onSelect(i)}>
          <span className="zone-title">
            <b style={{ color: areaColors[i] }}>Area {i + 1}</b>{" "}
            <span className="gs-num">
              {yard(a.near_m)}–{yard(a.far_m)} yd
            </span>{" "}
            <strong>{percent(a.share)}</strong>
          </span>
          <SurfaceBar counts={a.surfaces} />
          {i === active && (
            <span className="coverage">
              {a.bands.map((b, j) => (
                <span key={b.target}>
                  <i style={{ background: areaColors[i], opacity: j ? 0.45 : 1 }} />
                  {percent(b.target)} {j ? "outer" : "core"} · {b.inside}/{a.count} inside ({percent(b.coverage)})
                </span>
              ))}
            </span>
          )}
          {a.sparse && <small>Few unique rests · high uncertainty</small>}
        </button>
      ))}
      <InfoDisclosure badge="Model only" label="What the shares mean">
        <p>
          Each share uses all weighted draws. The outer outline includes the core. Percentages describe the model only.
        </p>
      </InfoDisclosure>
    </section>
  );
}

export function ShotProfile({
  shot,
  grid,
  onHover,
}: {
  shot: HoleShotResult;
  grid: { manifest: Manifest; elevation: Float32Array; mask: Uint8Array };
  onHover: (p: XY | null) => void;
}) {
  const pts = useMemo(() => elevationProfile(shot, grid.manifest, grid.elevation, grid.mask), [shot, grid]);
  if (!pts.length) return null;
  const lo = Math.min(...pts.map((p) => p.ground ?? p.height)),
    hi = Math.max(...pts.map((p) => Math.max(p.ground ?? p.height, p.height)));
  const dist = pts[pts.length - 1].distance || 1;
  const x = (d: number) => 10 + (300 * d) / dist,
    y = (h: number) => 104 - (80 * (h - lo)) / Math.max(hi - lo, 1);
  const ground = pts
    .map((p, i) =>
      p.ground == null ? "" : (pts[i - 1]?.ground != null ? "L" : "M") + x(p.distance) + "," + y(p.ground),
    )
    .join(" ");
  const contacts = shot.bounces?.length
    ? shot.bounces
    : [{ x: shot.first_contact.local_x_m, z: shot.first_contact.local_z_m }];
  return (
    <details
      className="section gs-outcome"
      onToggle={(e) => {
        if (!e.currentTarget.open) onHover(null);
      }}
    >
      <summary>
        {shot.model === "practice_putt" ? "Roll & terrain · " : "Flight & terrain · "}
        <span className="gs-num">
          {shot.model === "practice_putt" ? dist.toFixed(1) + " m" : yard(dist) + " yd"}
        </span>
      </summary>
      <svg
        viewBox="0 0 320 125"
        role="img"
        aria-label="Flight and terrain elevation"
        onPointerLeave={() => onHover(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const d = ((((e.clientX - r.left) * 320) / r.width - 10) / 300) * dist;
          onHover(pts.find((p) => p.distance >= d) ?? pts[pts.length - 1]);
        }}
      >
        <path d={ground} fill="none" stroke="#abdf59" strokeWidth="3" />
        <polyline
          points={pts.map((p) => x(p.distance) + "," + y(p.height)).join(" ")}
          fill="none"
          stroke="#66d8ff"
          strokeWidth="1.6"
        />
        {contacts.map((b, i) => {
          const pt = pts.reduce((best, p) =>
            Math.hypot(p.x - b.x, p.z - b.z) < Math.hypot(best.x - b.x, best.z - b.z) ? p : best,
          );
          return <circle key={i} cx={x(pt.distance)} cy={y(pt.height)} r={i ? 2 : 4} fill="#fbbe60" />;
        })}
        <circle cx="310" cy={y(pts[pts.length - 1].height)} r="4" fill="white" />
        <text x="5" y="13" fill="white" fontSize="11">
          {hi.toFixed(1)} m
        </text>
        <text x="5" y="121" fill="white" fontSize="11">
          {lo.toFixed(1)} m
        </text>
      </svg>
      <small>
        Blue path · green terrain · gold contacts · white rest. Hover to locate on the map. Assumed path, elevation in
        meters.
      </small>
    </details>
  );
}
