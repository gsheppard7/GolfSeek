import type { Opening } from "../caddieMap";
import { dropLabel } from "../outcomes";
import type { ReactNode } from "react";
import type { HoleShotCloud, HoleShotResult } from "../shot";

export interface RoundShotLine {
  club: string;
  lie: string;
  carryYd: number | null;
  result: string;
  opening?: Opening | null;
  shot?: HoleShotResult | null;
  cloud?: HoleShotCloud | null;
}

export interface RoundHoleResult {
  hole: number;
  par: number | null;
  shots: RoundShotLine[];
  penalties: number;
  enteredPutts?: boolean;
  putts: number | null;
  score: number | null;
  unfinished: boolean;
  note?: string;
}

export function RoundPanel({
  busy,
  serverOnline,
  status,
  holes,
  onPlay,
  onScore,
  onCancel,
  onSelectShot,
  selected,
  error,
  golfer,
}: {
  busy: boolean;
  serverOnline: boolean;
  status: string | null;
  holes: RoundHoleResult[];
  onScore?: (hole: number, putts: number) => void;
  onPlay: () => void;
  onCancel: () => void;
  onSelectShot: (hole: number, index: number) => void;
  selected: { hole: number; index: number } | null;
  error: string | null;
  golfer?: ReactNode;
}) {
  const finished = holes.filter((hole) => hole.score != null);
  const total = finished.reduce((sum, hole) => sum + (hole.score || 0), 0);
  const par = finished.reduce((sum, hole) => sum + (hole.par || 0), 0);
  return (
    <section className="mode-panel">
      <h2>Round Simulator</h2>
      <p className="note">
        Plays holes 1–18 with the same recommendation as the caddie. The execution percent chooses the highlighted rest;
        otherwise a rest is drawn from that cloud. Putts are assumed: 1 within 6 yards, otherwise 2. They are not a
        green read.
      </p>
      {!serverOnline && <p className="error">Shot simulation is offline.</p>}
      {error && <p className="error">{error}</p>}
      {status && <p className="note">{status}</p>}
      <div className="controls">
        <button type="button" onClick={onPlay} disabled={!serverOnline || busy}>
          {busy ? "Playing the round…" : "Play round"}
        </button>
        <button type="button" onClick={onCancel} disabled={!busy}>
          Cancel
        </button>
      </div>
      {finished.length > 0 && (
        <p>
          {finished.length} holes scored {total} ({total - par >= 0 ? "+" : ""}
          {total - par}). Unfinished holes are left blank.
        </p>
      )}
      {holes.map((hole) => (
        <div key={hole.hole} className="round-card">
          <p>
            Hole {hole.hole}
            {hole.par ? ` · par ${hole.par}` : ""}
            {hole.unfinished ? " · unfinished" : hole.score != null ? ` · ${hole.score}` : ""}
            {hole.putts != null ? ` · ${hole.putts} ${hole.enteredPutts ? "entered" : "assumed"} putts` : ""}
            {hole.penalties ? ` · ${hole.penalties} penalty` : ""}
            {hole.note ? ` · ${hole.note}` : ""}
          </p>
          {onScore && !busy && !hole.unfinished && hole.putts != null && (
            <form onSubmit={event => {
              event.preventDefault();
              onScore(hole.hole, Number(new FormData(event.currentTarget).get("putts")));
            }}>
              <label>Hole {hole.hole} putts
                <input key={hole.putts} type="number" name="putts" required min={1} step={1} defaultValue={hole.putts}/>
              </label>
              <button type="submit">Update simulated score</button>
            </form>
          )}
          {hole.shots.map((shot, index) => (
            <button
              key={`${hole.hole}-${index}`}
              type="button"
              className="shot-jump" disabled={busy}
              aria-pressed={selected?.hole === hole.hole && selected.index === index}
              onClick={() => onSelectShot(hole.hole, index)}
            >
              {index + 1}. {shot.club} from {shot.lie}
              {shot.carryYd != null ? `, ${shot.carryYd} yd` : ""}, finishes in {shot.result}. {dropLabel(shot.shot)}
            </button>
          ))}
        </div>
      ))}
      {golfer}
    </section>
  );
}
