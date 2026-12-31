import type { HoleShotCloud } from "./shot";
import type { AimRank, BagFile, PlayedShot, SurfaceMix } from "./round";
import {
  cloudButtonLabel,
  formatCloudSummary,
  formatGuidePanel,
  formatSurfaceMixNote,
  guideButtonLabel,
  type RoundBusyAction,
} from "./roundCloudGuide";
import { fireShotButtonLabel, playedShotResultLines } from "./roundFire";
import {
  roundButtonDisabled,
  roundButtonHint,
  roundControlsSummaryHint,
  type RoundActionState,
  type RoundButtonId,
} from "./roundHints";
import { MAP_KEYBOARD_SHORTCUTS_NOTE } from "./orbitKeyboard";
import { ROUND_LAST_ACTION_ID } from "./roundLastAction";
import { USE_TEE_SHOT_BUTTON_LABEL } from "./roundTeeShot";

function RoundActionButton({
  id,
  state,
  label,
  htmlId,
  onClick,
}: {
  id: RoundButtonId;
  state: RoundActionState;
  label: string;
  htmlId?: string;
  onClick: () => void;
}) {
  const disabled = roundButtonDisabled(id, state);
  const hint = roundButtonHint(id, state);
  return (
    <div className="round-action">
      <button type="button" id={htmlId} disabled={disabled} title={hint ?? undefined} onClick={onClick}>
        {label}
      </button>
    </div>
  );
}

export function RoundPanel({
  actionState,
  playServerErrorMessage,
  bag,
  start,
  aim,
  distanceM,
  aimDeg,
  clubId,
  speed,
  angle,
  message,
  shotError,
  dropError,
  cloudError,
  guideError,
  busyAction,
  shot,
  cloud,
  mix,
  guide,
  greenNote,
  greenReadError,
  bookNote,
  holeBookError,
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
  cameraModeNote,
  lastActionLine,
  onOrbit,
  onResetView,
  onEye,
  onReplay,
  onUseTeeShot,
}: {
  actionState: RoundActionState;
  /** Set when the /api/bag probe failed; stays visible until the server answers. */
  playServerErrorMessage: string | null;
  bag: BagFile | null;
  start: { easting: number; northing: number } | null;
  aim: { easting: number; northing: number } | null;
  distanceM: number | null;
  aimDeg: number | null;
  clubId: string;
  speed: string;
  angle: string;
  message: string | null;
  /** Stays visible until the next Fire shot attempt (T92). */
  shotError: string | null;
  /** Stays visible until the next Drop attempt (T93). */
  dropError: string | null;
  /** Stays visible until the next Dispersion cloud attempt (T94). */
  cloudError: string | null;
  /** Stays visible until the next Compare aims attempt (T94). */
  guideError: string | null;
  busyAction: RoundBusyAction | null;
  shot: PlayedShot | null;
  cloud: HoleShotCloud | null;
  mix: SurfaceMix | null;
  guide: { score_definition: string; aims: AimRank[] } | null;
  greenNote: string | null;
  /** Stays visible until the next Green read attempt (T95). */
  greenReadError: string | null;
  bookNote: string | null;
  /** Stays visible until the next Hole book attempt (T95). */
  holeBookError: string | null;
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
  /** Describes the active camera mode so Orbit / eye / replay changes are obvious (T96). */
  cameraModeNote: string;
  /** Stays visible until the next round or map action (T106). */
  lastActionLine: string | null;
  onOrbit: () => void;
  onResetView: () => void;
  onEye: () => void;
  onReplay: () => void;
  onUseTeeShot: () => void;
}) {
  const controlsHint = roundControlsSummaryHint(actionState);
  const guidePanel = guide ? formatGuidePanel(guide) : null;

  return (
    <section className="inspect shot-panel">
      <h2>Round</h2>
      {playServerErrorMessage && (
        <p className="error" id="play-server-offline" role="alert">
          {playServerErrorMessage}
        </p>
      )}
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
      <div className="controls round-controls">
        <div className="round-action">
          <button type="button" id="use-tee-shot" onClick={onUseTeeShot}>
            {USE_TEE_SHOT_BUTTON_LABEL}
          </button>
        </div>
        <RoundActionButton
          id="fire"
          state={actionState}
          label={fireShotButtonLabel(actionState.busy, busyAction)}
          htmlId="fire-shot"
          onClick={onFire}
        />
        <RoundActionButton id="playFromRest" state={actionState} label="Play from here" htmlId="play-from-rest" onClick={onPlayFromRest} />
        <RoundActionButton id="drop" state={actionState} label="Drop" htmlId="drop-ball" onClick={onDrop} />
        <RoundActionButton
          id="cloud"
          state={actionState}
          label={cloudButtonLabel(actionState.busy, busyAction)}
          htmlId="shot-cloud"
          onClick={onCloud}
        />
        <RoundActionButton
          id="guide"
          state={actionState}
          label={guideButtonLabel(actionState.busy, busyAction)}
          htmlId="aim-guide"
          onClick={onGuide}
        />
        <RoundActionButton id="greenRead" state={actionState} label="Green read" onClick={onGreen} />
        <RoundActionButton id="holeBook" state={actionState} label="Hole book" onClick={onBook} />
        <RoundActionButton id="orbit" state={actionState} label="Orbit camera" htmlId="camera-orbit" onClick={onOrbit} />
        <RoundActionButton
          id="resetView"
          state={actionState}
          label="Reset view"
          htmlId="camera-reset"
          onClick={onResetView}
        />
        <RoundActionButton id="eye" state={actionState} label="Eye height" htmlId="camera-eye" onClick={onEye} />
        <RoundActionButton id="replay" state={actionState} label="Replay tracer" htmlId="camera-replay" onClick={onReplay} />
      </div>
      {lastActionLine && (
        <p className="note" id={ROUND_LAST_ACTION_ID}>
          {lastActionLine}
        </p>
      )}
      <p className="note" id="camera-mode-note">
        {cameraModeNote}
      </p>
      <p className="note" id="map-keyboard-shortcuts">
        {MAP_KEYBOARD_SHORTCUTS_NOTE}
      </p>
      {controlsHint && <p className="note round-controls-hint">{controlsHint}</p>}
      {message && <p className="warn">{message}</p>}
      {shotError && (
        <p className="error" id="fire-shot-error" role="alert">
          {shotError}
        </p>
      )}
      {dropError && (
        <p className="error" id="drop-ball-error" role="alert">
          {dropError}
        </p>
      )}
      {cloudError && (
        <p className="error" id="shot-cloud-error" role="alert">
          {cloudError}
        </p>
      )}
      {guideError && (
        <p className="error" id="aim-guide-error" role="alert">
          {guideError}
        </p>
      )}
      {greenReadError && (
        <p className="error" id="green-read-error" role="alert">
          {greenReadError}
        </p>
      )}
      {holeBookError && (
        <p className="error" id="hole-book-error" role="alert">
          {holeBookError}
        </p>
      )}
      {shot && (
        <dl id="fire-shot-result">
          {playedShotResultLines(shot).flatMap((line) => [
            <dt key={`${line.term}-term`}>{line.term}</dt>,
            <dd key={`${line.term}-detail`}>{line.detail}</dd>,
          ])}
        </dl>
      )}
      {shot?.next_tee && (
        <button type="button" id="next-tee" onClick={onNextTee}>
          {shot.next_tee.tee ? `Next hole ${shot.next_tee.hole} tee` : shot.next_tee.note}
        </button>
      )}
      {cloud && <p className="note" id="shot-cloud-summary">{formatCloudSummary(cloud)}</p>}
      {mix && <p className="note">{formatSurfaceMixNote(mix)}</p>}
      {guidePanel && (
        <>
          <p className="note" id="aim-guide-score">
            {guidePanel.scoreDefinition}
          </p>
          <ul id="aim-guide-aims">
            {guidePanel.aimLines.map((line, index) => (
              <li key={`${line}-${index}`}>{line}</li>
            ))}
          </ul>
        </>
      )}
      {greenNote && (
        <p className="note" id="green-read-note">
          {greenNote}
        </p>
      )}
      {bookNote && (
        <p className="note" id="hole-book-note">
          {bookNote}
        </p>
      )}
      {shots.length > 0 && (
        <>
          <h3>Shots</h3>
          <ol>
            {shots.map((entry, index) => (
              <li key={`${entry.hole}-${index}`}>
                <button type="button" disabled={actionState.busy} onClick={() => onSelectShot(index)}>
                  Hole {entry.hole ?? "?"} {entry.origin || "shot"} → {entry.rest.surface_class}
                </button>
              </li>
            ))}
          </ol>
          <button type="button" disabled={!shot?.hole || actionState.busy || !actionState.playServerOk} onClick={() => shot && onClearHole(shot.hole)}>
            Clear this hole
          </button>
        </>
      )}
    </section>
  );
}