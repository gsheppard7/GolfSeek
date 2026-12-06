import { useEffect, useState } from "react";
import * as THREE from "three";
import { TerrainView } from "./Terrain";
import { parseFeatureCollection } from "./features";
import {
  metersToFeet,
  metersToYards,
  type Manifest,
  type Sample,
} from "./geo";

type Loaded = {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  ortho: THREE.Texture;
  hillshade: THREE.Texture;
  featuresGeoJson: unknown | null;
};

async function loadCourse(courseId: string): Promise<Loaded> {
  const base = `/courses/${courseId}`;
  const manifestResponse = await fetch(`${base}/manifest.json`);
  const manifestText = await manifestResponse.text();
  if (!manifestResponse.ok || !manifestText.trim().startsWith("{")) {
    throw new Error(
      `No prepared terrain for "${courseId}". From the repo root run: python -m golfseek.prepare --course ${courseId} then python -m golfseek.publish --course ${courseId}`,
    );
  }
  const manifest = JSON.parse(manifestText) as Manifest;
  const [elevationBuffer, maskBuffer, ortho, hillshade, featuresGeoJson] = await Promise.all([
    fetch(`${base}/elevation.bin`).then((response) => {
      if (!response.ok) throw new Error("elevation.bin is missing");
      return response.arrayBuffer();
    }),
    fetch(`${base}/valid-mask.bin`).then((response) => {
      if (!response.ok) throw new Error("valid-mask.bin is missing");
      return response.arrayBuffer();
    }),
    loadTexture(`${base}/texture.png`),
    loadTexture(`${base}/hillshade.png`),
    fetch(`${base}/features.geojson`)
      .then(async (response) => {
        if (response.status === 404) return null;
        if (!response.ok) return null;
        const text = await response.text();
        if (!text.trim()) return null;
        return JSON.parse(text) as unknown;
      })
      .catch(() => null),
  ]);
  const elevation = new Float32Array(elevationBuffer);
  const mask = new Uint8Array(maskBuffer);
  const expected = manifest.width * manifest.height;
  if (elevation.length !== expected || mask.length !== expected) {
    throw new Error(
      `Grid file size does not match the manifest (${elevation.length} and ${mask.length} cells, expected ${expected}).`,
    );
  }
  return { manifest, elevation, mask, ortho, hillshade, featuresGeoJson };
}

function loadTexture(url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.flipY = true;
        resolve(texture);
      },
      undefined,
      () => reject(new Error(`Could not load ${url}`)),
    );
  });
}

export function App() {
  const params = new URLSearchParams(window.location.search);
  const initialCourse = params.get("course") || "sand-ridge";
  const [courseId, setCourseId] = useState(initialCourse);
  const [draft, setDraft] = useState(initialCourse);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exaggeration, setExaggeration] = useState(1);
  const [topDown, setTopDown] = useState(false);
  const [layer, setLayer] = useState<"ortho" | "hillshade">("ortho");
  const [sample, setSample] = useState<Sample | null>(null);
  const [meshElevation, setMeshElevation] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    setSample(null);
    loadCourse(courseId).then(
      (next) => {
        if (!cancelled) setLoaded(next);
      },
      (reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  const manifest = loaded?.manifest;
  const featureSummary = loaded
    ? summarizeFeatures(loaded.manifest, loaded.featuresGeoJson)
    : null;
  return (
    <div className="app">
      <aside className="panel">
        <header>
          <p className="eyebrow">GolfSeek</p>
          <h1>{manifest?.course_name || courseId}</h1>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const next = draft.trim();
            if (!next) return;
            const url = new URL(window.location.href);
            url.searchParams.set("course", next);
            window.history.replaceState(null, "", url);
            setCourseId(next);
          }}
        >
          <label>
            Course
            <input value={draft} onChange={(event) => setDraft(event.target.value)} />
          </label>
          <button type="submit">Load</button>
        </form>
        {error && <p className="error">{error}</p>}
        {!error && !loaded && <p>Loading terrain…</p>}
        {manifest && (
          <>
            <p className={manifest.verified_extent ? "ok" : "warn"}>
              {manifest.verified_extent
                ? "Extent is marked verified in the course config."
                : "Extent is not a verified course boundary."}
            </p>
            {manifest.verification_note && <p className="note">{manifest.verification_note}</p>}
            <div className="controls">
              <button type="button" onClick={() => setLayer(layer === "ortho" ? "hillshade" : "ortho")}>
                {layer === "ortho" ? "Show hillshade" : "Show orthophoto"}
              </button>
              <button type="button" onClick={() => setTopDown((value) => !value)}>
                {topDown ? "Oblique view" : "Top down"}
              </button>
              <label>
                Visual exaggeration {exaggeration.toFixed(1)}×
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={0.5}
                  value={exaggeration}
                  onChange={(event) => setExaggeration(Number(event.target.value))}
                />
              </label>
            </div>
            <p className="note">
              Drawing is {manifest.render_spacing_m} m. Elevations below are the {manifest.output_resolution_m} m
              grid. Exaggeration changes only the picture.
            </p>
            {featureSummary && (
              <p className="note">
                Surface overlay: {featureSummary.count} polygon
                {featureSummary.count === 1 ? "" : "s"} ({featureSummary.labels}). Classes are visual only and do
                not change elevation.
              </p>
            )}
            <dl>
              <dt>Horizontal</dt>
              <dd>{manifest.crs_horizontal}</dd>
              <dt>Vertical</dt>
              <dd>
                {manifest.vertical_datum} ({manifest.vertical_units})
              </dd>
              <dt>Relief</dt>
              <dd>
                {manifest.elevation_min_m.toFixed(1)}–{manifest.elevation_max_m.toFixed(1)} m
              </dd>
              <dt>Grid</dt>
              <dd>
                {manifest.width}×{manifest.height}, valid {(manifest.valid_fraction * 100).toFixed(2)}%
              </dd>
              <dt>Texture</dt>
              <dd>{(manifest.texture_coverage_fraction * 100).toFixed(1)}% of cells</dd>
            </dl>
            <section className="inspect">
              <h2>Clicked point</h2>
              {!sample && <p>Click the terrain.</p>}
              {loaded && sample && (
                <>
                  <dl>
                    <dt>Longitude</dt>
                    <dd>{sample.longitude.toFixed(6)}</dd>
                    <dt>Latitude</dt>
                    <dd>{sample.latitude.toFixed(6)}</dd>
                    <dt>Easting, northing</dt>
                    <dd>
                      {sample.easting.toFixed(2)}, {sample.northing.toFixed(2)} m
                    </dd>
                    <dt>Elevation</dt>
                    <dd>
                      {sample.elevation == null
                        ? "nodata"
                        : `${sample.elevation.toFixed(2)} m · ${metersToFeet(sample.elevation).toFixed(1)} ft · ${metersToYards(sample.elevation).toFixed(1)} yd`}
                    </dd>
                    <dt>Local X east, Z south</dt>
                    <dd>
                      {sample.xEast.toFixed(1)}, {sample.zSouth.toFixed(1)} m
                    </dd>
                  </dl>
                  {sample.elevation != null && meshElevation != null && Math.abs(sample.elevation - meshElevation) > 0.3 && (
                    <p className="note">
                      The drawn mesh differs from the analysis grid by {Math.abs(sample.elevation - meshElevation).toFixed(2)} m
                      here. The number above is the analysis grid.
                    </p>
                  )}
                  <Profile manifest={manifest} elevation={loaded.elevation} mask={loaded.mask} sample={sample} />
                </>
              )}
            </section>
            <p className="note">{manifest.wgs84_transform_note}</p>
            <p className="compass" aria-hidden="true">
              N
            </p>
          </>
        )}
      </aside>
      <main>
        {loaded && (
          <TerrainView
            manifest={loaded.manifest}
            elevation={loaded.elevation}
            mask={loaded.mask}
            texture={layer === "ortho" ? loaded.ortho : loaded.hillshade}
            exaggeration={exaggeration}
            topDown={topDown}
            featuresGeoJson={loaded.featuresGeoJson}
            onSample={(next, mesh) => {
              setSample(next);
              setMeshElevation(mesh);
            }}
          />
        )}
        {!loaded && <div className="stage-message">{error ? "Terrain is not available." : "Loading…"}</div>}
      </main>
    </div>
  );
}

function summarizeFeatures(manifest: Manifest, featuresGeoJson: unknown | null): { count: number; labels: string } | null {
  if (!featuresGeoJson) return null;
  const polygons = parseFeatureCollection(manifest, featuresGeoJson);
  if (!polygons.length) return null;
  const labels = [...new Set(polygons.map((feature) => feature.displayClass))].sort().join(", ");
  return { count: polygons.length, labels };
}

function Profile({
  manifest,
  elevation,
  mask,
  sample,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  sample: Sample;
}) {
  const width = 560;
  const height = 120;
  const row = Math.min(manifest.height - 1, Math.max(0, Math.round(sample.row)));
  const values: number[] = [];
  for (let col = 0; col < manifest.width; col += 1) {
    const index = row * manifest.width + col;
    values.push(mask[index] === 1 ? elevation[index] : Number.NaN);
  }
  const finite = values.filter((value) => Number.isFinite(value));
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const span = Math.max(max - min, 0.5);
  let path = "";
  values.forEach((value, col) => {
    if (!Number.isFinite(value)) return;
    const x = (col / (values.length - 1)) * (width - 8) + 4;
    const y = height - 16 - ((value - min) / span) * (height - 28);
    path += path ? ` L ${x} ${y}` : `M ${x} ${y}`;
  });
  const mark = (Math.round(sample.col) / (values.length - 1)) * (width - 8) + 4;
  return (
    <div className="profile">
      <p>East–west profile on this row. {min.toFixed(1)}–{max.toFixed(1)} m.</p>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Elevation cross section">
        <path d={path} fill="none" stroke="#f0d48a" strokeWidth="2" />
        <line x1={mark} x2={mark} y1={8} y2={height - 12} stroke="#f26b5b" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
