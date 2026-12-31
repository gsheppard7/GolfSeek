import { positionAt, rollSpeed } from "./courseReplay";
import { useEffect, useRef, useState } from "react";
import type { CourseStudio } from "./useCourseStudio";
import { Icon } from "./shell/MapNav";
import "./courseStudio.css";

function Layers({ s }: { s: CourseStudio }) {
  const { slope, speed, stimp } = s.options;
  return (
    <>
      <div className="cs-row cs-layers">
        <button aria-pressed={slope} onClick={() => s.update({ slope: !slope })}>
          Slope
        </button>
        <button aria-pressed={speed} onClick={() => s.update({ speed: !speed })}>
          Speed
        </button>
        <label>
          Stimp{" "}
          <select
            aria-label="Assumed green speed"
            value={stimp}
            onChange={(e) => s.update({ stimp: Number(e.target.value), speed: true })}
          >
            {Array.from({ length: 11 }, (_, i) => (
              <option key={i} value={i + 5}>
                {i + 5} ft
              </option>
            ))}
          </select>
        </label>
      </div>
      {slope && (
        <small className="cs-grades">
          Downhill ↘ <i /> 0–5%+ · {s.grid!.contour_interval_m * 100} cm contours
        </small>
      )}
    </>
  );
}

/**
 * Translate metric break/aim offset into real golfer putting cues:
 * center, left/right edge, cups outside, or feet outside.
 * Regulation cup diameter = 4.25 in (0.10795 m).
 */
export function formatPuttAim(breakM: number, aimOffsetM: number, breakDirection: string): string {
  if (breakDirection === "straight" || Math.abs(breakM) < 0.025) return "Aim center";
  const side = aimOffsetM > 0 ? "right" : "left";
  const absM = Math.abs(breakM);
  if (absM < 0.065) return `Aim ${side} edge`;
  if (absM < 0.135) return `Aim 1 cup outside ${side}`;
  if (absM < 0.22) return `Aim 2 cups outside ${side}`;
  if (absM < 0.305) return `Aim 3 cups outside ${side}`;
  const feet = Math.round((absM / 0.3048) * 2) / 2;
  const ftLabel = Number.isInteger(feet) ? `${feet} ft` : `${feet.toFixed(1)} ft`;
  return `Aim ${ftLabel} outside ${side}`;
}

function Guidance({ s }: { s: CourseStudio }) {
  const r = s.read;
  if (!r) return <span role="status">{s.status}</span>;
  const distanceM = Math.hypot(r.ball_m[0] - r.cup_m[0], r.ball_m[1] - r.cup_m[1]);
  const distanceFt = Math.round(distanceM / 0.3048);
  const paceFt = Math.round(r.flat_roll_m / 0.3048);
  const aimCall = formatPuttAim(r.break_m, r.aim_offset_m, r.break_direction);
  return (
    <>
      <strong>
        {distanceFt} ft · {aimCall}
      </strong>
      <span className="cs-legend">
        Straight aim <b>Predicted roll</b>
      </span>
      <small>
        Pace like {paceFt} ft on level ground ({r.flat_roll_m.toFixed(1)} m)
      </small>
    </>
  );
}

export function GreenMenu({ s, zoom }: { s: CourseStudio; zoom: () => void }) {
  if (!s.menu || s.focused) return null;
  return (
    <section className="cs-card cs-menu" aria-label="Green layers">
      <div className="cs-row">
        <strong>Green {s.grid?.hole}</strong>
        <button onClick={() => s.setMenu(false)}>Close</button>
      </div>
      {s.grid ? (
        <>
          <Layers s={s} />
          <div className="cs-row">
            <button onClick={zoom}>Zoom green</button>
            <button className="primary" onClick={s.openGreen}>
              3D putting
            </button>
          </div>
          {(s.predicted || s.pinGap) && <Guidance s={s} />}
          <small>Estimated slope · assumed speed for practice putts only</small>
        </>
      ) : (
        <div role="status">
          {s.error} <button onClick={s.retry}>Retry</button>
        </div>
      )}
    </section>
  );
}

function Transport({ s }: { s: CourseStudio }) {
  const { clock, clip } = s;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!clock.playing) return;
    const id = window.setInterval(() => refresh((v) => v + 1), 80);
    return () => clearInterval(id);
  }, [clock, clock.playing]);
  if (!clip) return null;
  const end = clip.path.at(-1)!.t;
  const cur = positionAt(clip.path, Math.min(end, clock.seconds));
  const start = clip.path[0];
  const distYd = Math.round(Math.hypot(cur.x - start.x, cur.z - start.z) / 0.9144);
  const heightFt = Math.max(0, Math.round((cur.y - Math.min(start.y, clip.path.at(-1)!.y)) * 3.28084));
  const phase =
    clock.seconds >= end - 0.05
      ? "Rest"
      : clip.rollStartT != null && clock.seconds >= clip.rollStartT
        ? "Roll"
        : clip.putt
          ? "Roll"
          : "Flight";
  return (
    <div className="cs-transport-wrap">
      {!clip.putt && (
        <div className="cs-telemetry" aria-live="off">
          <span>
            <small>Phase</small>
            <strong>{phase}</strong>
          </span>
          <span>
            <small>Dist</small>
            <strong>{distYd} yd</strong>
          </span>
          <span>
            <small>Height</small>
            <strong>{heightFt} ft</strong>
          </span>
          {clip.carryM != null && (
            <span>
              <small>Carry</small>
              <strong>{Math.round(clip.carryM / 0.9144)} yd</strong>
            </span>
          )}
          {clip.rollM != null && (
            <span>
              <small>Roll</small>
              <strong>+{Math.round(clip.rollM / 0.9144)} yd</strong>
            </span>
          )}
          {clip.stimpFt != null && (
            <span>
              <small>Stimp</small>
              <strong>{clip.stimpFt} ft</strong>
            </span>
          )}
        </div>
      )}
      <div className="cs-row cs-transport">
        <button
          className="primary"
          onClick={() => {
            if (clock.seconds >= end && !clock.playing) {
              if (s.index === s.clips.length - 1 && s.index > 0) s.select(0);
              clock.seconds = 0;
            }
            clock.playing = !clock.playing;
            refresh((v) => v + 1);
          }}
        >
          {clock.playing ? "Pause" : clock.seconds >= end ? "Replay" : s.editing ? "Roll putt" : "Play"}
        </button>
        <input
          aria-label="Replay position"
          type="range"
          min={0}
          max={end}
          step=".001"
          value={Math.min(end, clock.seconds)}
          onChange={(e) => {
            clock.seconds = Number(e.target.value);
            clock.playing = false;
            refresh((v) => v + 1);
          }}
        />
        {s.options.speed && clip.aim && s.read && (
          <span className="cs-speed">{rollSpeed(s.read.replay.trajectory, clock.seconds).toFixed(2)} m/s</span>
        )}
        <select aria-label="Playback speed" value={s.rate} onChange={(e) => s.setRate(Number(e.target.value))}>
          {[0.25, 0.5, 1, 2].map((rate) => (
            <option value={rate} key={rate}>
              {rate}×
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function StudioControls({
  s,
  name,
  hole,
  exit,
  practice,
}: {
  s: CourseStudio;
  name: string;
  hole: number | string;
  exit: () => void;
  practice: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const { replay, clip, editing } = s;
  useEffect(() => {
    close.current?.focus();
  }, []);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") exit();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [exit]);
  return (
    <section className="cs-stage" aria-label={editing ? "3D putting" : "3D replay"}>
      <header className="cs-card">
        <div>
          <div className="kicker">
            {name} · Hole {hole}
          </div>
          <strong>{replay?.title ?? "Practice green"}</strong>
        </div>
        <button ref={close} onClick={exit}>
          Back to map
        </button>
      </header>
      <div className={"cs-card cs-console" + (editing ? " cs-editor" : "")}>
        {editing && s.grid && (
          <>
            <div className="cs-row">
              {(["ball", "cup"] as const).map((k) => (
                <button key={k} aria-pressed={s.target === k} onClick={() => s.setTarget(k)}>
                  {k === "ball" ? "Ball" : "Cup"}
                </button>
              ))}
              <button onClick={s.reset}>Reset</button>
              <button onClick={() => s.setFrame({ view: "green" })}>Fit green</button>
              <button disabled={!s.points.ball || !s.points.cup} onClick={() => s.setFrame({ view: "line" })}>
                POV behind ball
              </button>
            </div>
            <Layers s={s} />
            <small>Tap to move {s.target} · drag to orbit · pinch or scroll to zoom</small>
          </>
        )}
        {replay && (
          <>
            <div className="cs-row">
              {s.clips.map((c, i) => (
                <button key={i} aria-pressed={i === s.index} onClick={() => s.select(i)}>
                  {c.aim ? "Practice" : "Shot " + c.number}
                </button>
              ))}
              {!clip?.putt && (
                <>
                  {(
                    [
                      ["follow", "Chase"],
                      ["landing", "Landing"],
                      ["tee", "Behind tee"],
                      ["side", "Side / orbit"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      aria-pressed={s.view === id}
                      onClick={() => s.setFrame({ view: id })}
                    >
                      {label}
                    </button>
                  ))}
                </>
              )}
              {s.grid && <button onClick={practice}>3D putting</button>}
            </div>
            <strong>{clip?.label ?? "Trajectory unavailable"}</strong>
            <small>{clip?.detail}</small>
            {s.missing > 0 && <small>{s.missing} missing shot paths · only available shots replayed</small>}
            {s.index === s.clips.length - 1 && !clip?.aim && s.predicted && s.status && <small>{s.status}</small>}
          </>
        )}
        {(editing || clip?.aim) && <Guidance s={s} />}
        {editing && !s.read && s.readError && <button onClick={s.retry}>Retry</button>}
        {clip && <Transport s={s} />}
        <small>
          {editing || clip?.aim
            ? "Coarse terrain · assumed speed · no pin or score changes"
            : "Simulated trajectory · drag to rotate in orbit view"}
        </small>
      </div>
    </section>
  );
}

export function GreenLink({
  s,
  disabled,
  book,
  toggleBook,
}: {
  s: CourseStudio;
  disabled: boolean;
  book: boolean;
  toggleBook: () => void;
}) {
  return (
    <div className="cs-link">
      <button type="button" disabled={!s.grid || disabled} onClick={s.openGreen}>
        <Icon name="flag" /> {s.predicted ? "Read putt in 3D" : "3D putting"}
      </button>
      {!book && (
        <button type="button" disabled={!s.grid || disabled} onClick={toggleBook}>
          2D green book
        </button>
      )}
      {(s.predicted || s.pinGap) && (
        <small>{s.read ? s.read.flat_roll_m.toFixed(1) + " m level pace" : s.status}</small>
      )}
      {!s.grid && <small>{s.error}</small>}
    </div>
  );
}
