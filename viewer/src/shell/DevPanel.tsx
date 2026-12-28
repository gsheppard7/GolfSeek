import type { Manifest, Sample } from "../geo";
import { playServerDeveloperHint } from "../roundHints";
import { APP_MODES, type AppMode } from "./StatusDot";

export function DevPanel({
  courseId,
  courseDraft,
  onCourseDraft,
  onLoadCourse,
  mode,
  onMode,
  manifest,
  sample,
  featuresSource,
  modelNote,
}: {
  courseId: string;
  courseDraft: string;
  onCourseDraft: (value: string) => void;
  onLoadCourse: () => void;
  mode: AppMode;
  onMode: (mode: AppMode) => void;
  manifest: Manifest | undefined;
  sample: Sample | null;
  featuresSource: string | null;
  modelNote: string | null;
}) {
  return (
    <aside className="dev-panel" aria-label="Developer tools">
      <h2>Developer tools</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onLoadCourse();
        }}
      >
        <label>
          Course
          <input value={courseDraft} onChange={(event) => onCourseDraft(event.target.value)} />
        </label>
        <button type="submit">Load</button>
      </form>
      <label>
        Mode
        <select value={mode} onChange={(event) => onMode(event.target.value as AppMode)}>
          {APP_MODES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <h3>Diagnostics</h3>
      <p className="note">{playServerDeveloperHint(courseId)}</p>
      <p className="note">Prepare terrain with python -m golfseek.prepare --course {courseId}, then python -m golfseek.publish --course {courseId}.</p>
      {modelNote && <p className="note">{modelNote}</p>}
      {manifest && (
        <dl>
          <dt>Horizontal</dt>
          <dd>{manifest.crs_horizontal}</dd>
          <dt>Vertical</dt>
          <dd>
            {manifest.vertical_datum} ({manifest.vertical_units})
          </dd>
          <dt>Grid</dt>
          <dd>
            {manifest.width}×{manifest.height}
          </dd>
          {sample && (
            <>
              <dt>Easting, northing</dt>
              <dd>
                {sample.easting.toFixed(2)}, {sample.northing.toFixed(2)}
              </dd>
              <dt>Local X, Z</dt>
              <dd>
                {sample.xEast.toFixed(1)}, {sample.zSouth.toFixed(1)}
              </dd>
              <dt>WGS84</dt>
              <dd>
                {sample.longitude.toFixed(6)}, {sample.latitude.toFixed(6)}
              </dd>
            </>
          )}
          <dt>Surfaces</dt>
          <dd>{featuresSource || "features.geojson"}</dd>
        </dl>
      )}
      {manifest?.wgs84_transform_note && <p className="note">{manifest.wgs84_transform_note}</p>}
      <p className="note">Elevation readout uses the 1 m grid. The exaggeration slider does not change it or the shot.</p>
    </aside>
  );
}
