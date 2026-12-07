import type { HoleShotCloud } from "./shot";
import type { AimRank, BagFile, PlayedShot, SurfaceMix } from "./round";

export function RoundPanel({
  bag,
  start,
  aim,
  distanceM,
  aimDeg,
  clubId,
  speed,
  angle,
  busy,
  message,
  shot,
  cloud,
  mix,
  guide,
  greenNote,
  bookNote,
  shots,
  onClub,
  onSpeed,
  onAngle,
  onFire,
  onPlayFromRest,
  onDrop,
  onCloud,
  onGuide,
  onGreen,
  onBook,
  onClearHole,
  onSelectShot,
  onNextTee,
  onOrbit,
  onEye,
  onReplay,
}: {
  bag: BagFile | null;
  start: { easting: number; northing: number } | null;
  aim: { easting: number; northing: number } | null;
  distanceM: number | null;
  aimDeg: number | null;
  clubId: string;
  speed: string;
  angle: string;
  busy: boolean;
  message: string | null;
  shot: PlayedShot | null;
  cloud: (HoleShotCloud & { surface_mix?: SurfaceMix; search_region?: string }) | null;
  mix: SurfaceMix | null;
  guide: { score_definition: string; aims: AimRank[] } | null;
  greenNote: string | null;
  bookNote: string | null;
  shots: PlayedShot[];
  onClub: (id: string) => void;
  onSpeed: (value: string) => void;
  onAngle: (value: string) => void;
  onFire: () => void;
  onPlayFromRest: () => void;
  onDrop: () => void;
  onCloud: () => void;
  onGuide: () => void;
  onGreen: () => void;
  onBook: () => void;
  onClearHole: (hole: number) => void;
  onSelectShot: (index: number) => void;
  onNextTee: () => void;
  onOrbit: () => void;
  onEye: () => void;
  onReplay: () => void;
}) {
  return (
    <section className="inspect shot-panel">
      <h2>Round</h2>
      <p className="warn">Launch numbers are assumptions unless they come from the bag file. Not a measured flight.</p>
      {bag?.lie_adjustments?.enabled === false && <p className="note">Lie adjustments are off. Rough does not change the launch.</p>}
      <label>
        Club
        <select id="club-select" value={clubId} onChange={(event) => onClub(event.target.value)}>
          <option value="">Assumed launch</option>
          {(bag?.clubs || []).map((club) => (
            <option key={club.id} value={club.id}>
              {club.name} ({club.carry_m} m carry target)
            </option>
          ))}
        </select>
      </label>
      <label>
        Speed m/s
        <input id="launch-speed" value={speed} onChange={(event) => onSpeed(event.target.value)} />
      </label>
      <label>
        Launch angle °
        <input id="launch-angle" value={angle} onChange={(event) => onAngle(event.target.value)} />
      </label>
      <p className="note">
        Start {start ? `${start.easting.toFixed(1)}, ${start.northing.toFixed(1)}` : "not set"}. Aim{" "}
        {aim ? `${aim.easting.toFixed(1)}, ${aim.northing.toFixed(1)}` : "not set"}.
      </p>
      {distanceM != null && aimDeg != null && (
        <p className="note">
          {distanceM.toFixed(1)} m at {aimDeg.toFixed(1)}° from east (positive toward south).
        </p>
      )}
      <div className="controls">
        <button type="button" id="fire-shot" disabled={busy || !start || aimDeg == null} onClick={onFire}>
          Fire shot
        </button>
        <button type="button" id="play-from-rest" disabled={!shot} onClick={onPlayFromRest}>
          Play from here
        </button>
        <button type="button" id="drop-ball" disabled={!aim} onClick={onDrop}>
          Drop
        </button>
        <button type="button" id="shot-cloud" disabled={busy || !start || aimDeg == null} onClick={onCloud}>
          Dispersion cloud
        </button>
        <button type="button" id="aim-guide" disabled={busy || !start || aimDeg == null} onClick={onGuide}>
          Compare aims
        </button>
        <button type="button" disabled={!aim} onClick={onGreen}>
          Green read
        </button>
        <button type="button" onClick={onBook}>
          Hole book
        </button>
        <button type="button" id="camera-orbit" onClick={onOrbit}>
          Orbit camera
        </button>
        <button type="button" id="camera-eye" disabled={!start || aimDeg == null} onClick={onEye}>
          Eye height
        </button>
        <button type="button" id="camera-replay" disabled={!shot} onClick={onReplay}>
          Replay tracer
        </button>
      </div>
      {message && <p className="warn">{message}</p>}
      {shot && (
        <dl>
          <dt>Carry</dt>
          <dd>{shot.carry_m.toFixed(1)} m</dd>
          <dt>Rest</dt>
          <dd>
            {shot.rest.easting.toFixed(1)}, {shot.rest.northing.toFixed(1)} · {shot.rest.surface_class}
          </dd>
          <dt>Rest elevation</dt>
          <dd>{shot.rest.elevation_m == null ? "nodata" : `${shot.rest.elevation_m.toFixed(2)} m`}</dd>
          <dt>Rest slope</dt>
          <dd>
            {shot.rest.slope
              ? `${shot.rest.slope.slope_deg.toFixed(1)}° · ${shot.rest.slope.slope_percent.toFixed(1)}% · downhill ${shot.rest.slope.downhill_azimuth_deg_from_north.toFixed(0)}° from north`
              : "unavailable"}
          </dd>
          {shot.club_id && (
            <>
              <dt>Club used</dt>
              <dd>{shot.club_id}</dd>
            </>
          )}
        </dl>
      )}
      {shot?.next_tee && (
        <button type="button" id="next-tee" onClick={onNextTee}>
          {shot.next_tee.tee ? `Next hole ${shot.next_tee.hole} tee` : shot.next_tee.note}
        </button>
      )}
      {cloud && (
        <p className="note">
          Search region: {cloud.search_region}. {cloud.trajectory_count_completed} draws. These are draws, not a measured pattern.
        </p>
      )}
      {mix && (
        <p className="note">
          Rests {Object.entries(mix.counts).map(([name, count]) => `${name} ${count}`).join(", ")}. Water and bunker raise search uncertainty ({mix.higher_search_uncertainty}).
        </p>
      )}
      {guide && (
        <>
          <p className="note">{guide.score_definition}</p>
          <ul>
            {guide.aims.slice(0, 3).map((row) => (
              <li key={row.aim_azimuth_deg_from_east}>
                {row.aim_azimuth_deg_from_east.toFixed(1)}° score {row.score.toFixed(2)}
              </li>
            ))}
          </ul>
        </>
      )}
      {greenNote && <p className="note">{greenNote}</p>}
      {bookNote && <p className="note">{bookNote}</p>}
      {shots.length > 0 && (
        <>
          <h3>Shots</h3>
          <ol>
            {shots.map((entry, index) => (
              <li key={`${entry.hole}-${index}`}>
                <button type="button" onClick={() => onSelectShot(index)}>
                  Hole {entry.hole ?? "?"} {entry.origin || "shot"} → {entry.rest.surface_class}
                </button>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => shot && onClearHole(shot.hole)}>
            Clear this hole
          </button>
        </>
      )}
    </section>
  );
}
