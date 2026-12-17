import type { Club } from "../round";
import { metersToYards } from "../geo";
import type { Sample } from "../geo";

export function ShotLabPanel({
  clubs,
  clubId,
  onClub,
  start,
  aim,
  distanceM,
  busy,
  serverOnline,
  onUseTee,
  onSimulate,
  onCancel,
  onReplay,
  onBehind,
  onIsometric,
  onTopDown,
  onFitHole,
  onFitCourse,
  topDown,
  sampleCount,
  onSampleCount,
  advanced,
  onAdvanced,
  unrestricted,
  onUnrestricted,
  windSpeed,
  onWindSpeed,
  windFrom,
  onWindFrom,
  overlayOpacity,
  onOverlayOpacity,
  exaggeration,
  onExaggeration,
  onCompare,
  error,
  mapView,
  onMapView,
  storedShots,
  storedShot,
  onStoredShot,
  onRange,
  onSaveRanges,
  rangeNote,
  lie,
  customAim,
  movePin,
  onAimPin,
  onCustomAim,
  onMovePin,
  onResetPin,
}: {
  clubs: Club[];
  clubId: string;
  onClub: (id: string) => void;
  start: Sample | null;
  aim: Sample | null;
  distanceM: number | null;
  busy: boolean;
  serverOnline: boolean;
  onUseTee: () => void;
  onSimulate: () => void;
  onCancel: () => void;
  onReplay: () => void;
  onBehind: () => void;
  onIsometric: () => void;
  onTopDown: () => void;
  onFitHole: () => void;
  onFitCourse: () => void;
  topDown: boolean;
  sampleCount: string;
  onSampleCount: (value: string) => void;
  advanced: boolean;
  onAdvanced: () => void;
  unrestricted: boolean;
  onUnrestricted: (value: boolean) => void;
  windSpeed: string;
  onWindSpeed: (value: string) => void;
  windFrom: string;
  onWindFrom: (value: string) => void;
  overlayOpacity: number;
  onOverlayOpacity: (value: number) => void;
  exaggeration: number;
  onExaggeration: (value: number) => void;
  onCompare: () => void;
  error: string | null;
  mapView: "simulated" | "stored" | "both";
  onMapView: (value: "simulated" | "stored" | "both") => void;
  storedShots: { shot: number; club: string }[];
  storedShot: number;
  onStoredShot: (shot: number) => void;
  onRange: (clubId: string, key: "typical_carry_yd" | "typical_total_yd" | "max_carry_yd" | "max_total_yd", value: number) => void;
  onSaveRanges: () => void;
  rangeNote: string | null;
  lie: string | null;
  customAim: boolean;
  movePin: boolean;
  onAimPin: () => void;
  onCustomAim: () => void;
  onMovePin: () => void;
  onResetPin: () => void;
}) {
  const ready = serverOnline && start != null && aim != null && !busy;
  const club = clubs.find((item) => item.id === clubId);
  return (
    <section className="mode-panel">
      <h2>Shot Lab</h2>
      <p className="note">Pick a hole, then click the ball. The target is the pin unless you aim somewhere else. Distances are yards.</p>
      {!serverOnline && <p className="error">Shot simulation is offline.</p>}
      {error && <p className="error">{error}</p>}
      <label>
        Club
        <select value={clubId} onChange={(event) => onClub(event.target.value)}>
          {clubs.map((club) => (
            <option key={club.id} value={club.id}>
              {club.name}
              {club.typical_carry_yd ? ` · ${club.typical_carry_yd} yd typical` : ""}
              {club.source === "provisional" ? " · provisional" : ""}
            </option>
          ))}
        </select>
      </label>
      <label>
        Show on map
        <select value={mapView} onChange={(event) => onMapView(event.target.value as "simulated" | "stored" | "both")}>
          <option value="simulated">My simulated shot</option>
          <option value="stored">Stored course shot</option>
          <option value="both">Both</option>
        </select>
      </label>
      {storedShots.length > 0 && mapView !== "simulated" && (
        <label>
          Stored shot
          <select value={storedShot} onChange={(event) => onStoredShot(Number(event.target.value))}>
            {storedShots.map((entry) => (
              <option key={entry.shot} value={entry.shot}>
                Shot {entry.shot}
                {entry.club ? ` · ${entry.club}` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {club && club.flight !== "not_modeled" && (
        <fieldset className="ranges">
          <legend>Club ranges (yards)</legend>
          {(
            [
              ["typical_carry_yd", "Typical carry"],
              ["typical_total_yd", "Typical total"],
              ["max_carry_yd", "Max carry"],
              ["max_total_yd", "Max total"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={1}
                step={1}
                value={club[key] ?? ""}
                onChange={(event) => onRange(club.id, key, Number(event.target.value))}
              />
            </label>
          ))}
          <button type="button" onClick={onSaveRanges} disabled={!serverOnline || busy}>
            Save ranges
          </button>
          {rangeNote && <p className="note">{rangeNote}</p>}
          <p className="note">These are entered distances. Ball speed is derived from them. They are not a measured fitting.</p>
        </fieldset>
      )}
      <p className="note">
        Ball {start ? "set" : "not set"}. Target {aim ? "set" : "not set"}.
        {lie ? ` Lie ${lie}.` : ""}
        {distanceM != null ? ` ${Math.round(metersToYards(distanceM))} yd to the target.` : ""}
      </p>
      {lie === "water" || lie === "wetland" || lie === "wetlands" ? (
        <p className="warn">The ball is in the water. That is a penalty, not a playable lie.</p>
      ) : null}
      <div className="controls">
        <button type="button" onClick={onUseTee}>
          Use tee
        </button>
        <button type="button" onClick={onAimPin}>
          Aim at pin
        </button>
        <button type="button" onClick={onCustomAim}>
          {customAim ? "Aiming elsewhere" : "Aim somewhere else"}
        </button>
        <button type="button" disabled={!serverOnline} onClick={onMovePin}>
          {movePin ? "Placing pin" : "Move pin"}
        </button>
        <button type="button" disabled={!serverOnline} onClick={onResetPin}>
          Reset pin
        </button>
        <button type="button" onClick={onSimulate} disabled={!ready || lie === "water" || lie === "wetland" || lie === "wetlands"}>
          {busy ? "Simulating…" : "Simulate"}
        </button>
        <button type="button" onClick={onCancel} disabled={!busy}>
          Cancel
        </button>
        <button type="button" onClick={onCompare}>
          Keep to compare
        </button>
      </div>
      <label>
        Sample size
        <select value={sampleCount} onChange={(event) => onSampleCount(event.target.value)}>
          <option value="200">Preview · 200</option>
          <option value="1000">Normal · 1,000</option>
          <option value="5000">Detailed · 5,000</option>
        </select>
      </label>
      <div className="controls">
        <button type="button" onClick={onTopDown}>
          {topDown ? "Oblique" : "Top down"}
        </button>
        <button type="button" onClick={onIsometric}>
          Isometric
        </button>
        <button type="button" onClick={onBehind} disabled={!start || !aim}>
          Behind ball
        </button>
        <button type="button" onClick={onReplay}>
          Replay
        </button>
        <button type="button" onClick={onFitHole}>
          Fit hole
        </button>
        <button type="button" onClick={onFitCourse}>
          Fit course
        </button>
      </div>
      <label>
        Overlay {overlayOpacity.toFixed(2)}
        <input type="range" min={0.05} max={0.8} step={0.05} value={overlayOpacity} onChange={(event) => onOverlayOpacity(Number(event.target.value))} />
      </label>
      <button type="button" onClick={onAdvanced}>
        {advanced ? "Hide advanced" : "Advanced"}
      </button>
      {advanced && (
        <div className="advanced">
          <label>
            Wind m/s
            <input value={windSpeed} onChange={(event) => onWindSpeed(event.target.value)} />
          </label>
          <label>
            Wind from °
            <input value={windFrom} onChange={(event) => onWindFrom(event.target.value)} />
          </label>
          <label>
            Picture height {exaggeration.toFixed(1)}×
            <input type="range" min={1} max={3} step={0.5} value={exaggeration} onChange={(event) => onExaggeration(Number(event.target.value))} />
          </label>
          <label className="check">
            <input type="checkbox" checked={unrestricted} onChange={(event) => onUnrestricted(event.target.checked)} />
            Unrestricted physics (ignores the player maximum)
          </label>
          <p className="note">Exaggeration changes only the picture. Wind is a single manual value, not a measured field.</p>
        </div>
      )}
    </section>
  );
}
