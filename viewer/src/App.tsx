import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { RoundPanel } from "./RoundPanel";
import { TerrainView, type CameraView } from "./Terrain";
import {
  formatHoleLabel,
  parseFeatureCollection,
  type HoleOverlaySelection,
  type SurfacePick,
} from "./features";
import {
  buildShotPathPoints,
  loadCourseShots,
  loadHoleShot,
  loadHoleShotCloud,
  localGroundYOffset,
  shotForHole,
  SHOT_ASSUMPTION_WARNING,
  type CourseShotsFile,
  type HoleShotCloud,
  type HoleShotResult,
} from "./shot";
import {
  metersToFeet,
  metersToYards,
  type Manifest,
  type Sample,
} from "./geo";
import { slopeAtCell } from "./lie";
import {
  clearHole,
  loadBag,
  loadRound,
  recordDrop,
  recordShot,
  requestAim,
  requestCloud,
  requestGreen,
  requestGuide,
  requestHoleBook,
  type AimRank,
  type BagFile,
  type PlayedShot,
  type SurfaceMix,
} from "./round";

const HOLE_NUMBERS = Array.from({ length: 18 }, (_, index) => index + 1);

type Loaded = {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  ortho: THREE.Texture;
  hillshade: THREE.Texture;
  featuresGeoJson: unknown | null;
  featuresSource: string | null;
  courseShots: CourseShotsFile | null;
  hole1ShotFallback: HoleShotResult | null;
  hole1ShotCloud: HoleShotCloud | null;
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
  const [
    elevationBuffer,
    maskBuffer,
    ortho,
    hillshade,
    featuresGeoJson,
    featuresSource,
    courseShots,
    hole1ShotFallback,
    hole1ShotCloud,
  ] = await Promise.all([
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
    fetch(`${base}/features-source.json`)
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json()) as { source?: string };
        return payload.source ?? null;
      })
      .catch(() => null),
    loadCourseShots(courseId),
    loadHoleShot(courseId, 1),
    loadHoleShotCloud(courseId, 1),
  ]);
  const elevation = new Float32Array(elevationBuffer);
  const mask = new Uint8Array(maskBuffer);
  const expected = manifest.width * manifest.height;
  if (elevation.length !== expected || mask.length !== expected) {
    throw new Error(
      `Grid file size does not match the manifest (${elevation.length} and ${mask.length} cells, expected ${expected}).`,
    );
  }
  return {
    manifest,
    elevation,
    mask,
    ortho,
    hillshade,
    featuresGeoJson,
    featuresSource,
    courseShots,
    hole1ShotFallback,
    hole1ShotCloud,
  };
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
  const [surfacePick, setSurfacePick] = useState<SurfacePick | null>(null);
  const [meshElevation, setMeshElevation] = useState<number | null>(null);
  const [selectedHole, setSelectedHole] = useState<HoleOverlaySelection>(1);
  const [bag, setBag] = useState<BagFile | null>(null);
  const [startPoint, setStartPoint] = useState<Sample | null>(null);
  const [aimPoint, setAimPoint] = useState<Sample | null>(null);
  const [aimDeg, setAimDeg] = useState<number | null>(null);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [clubId, setClubId] = useState("");
  const [speed, setSpeed] = useState("45");
  const [angle, setAngle] = useState("12");
  const [busy, setBusy] = useState(false);
  const [roundMessage, setRoundMessage] = useState<string | null>(null);
  const [playedShot, setPlayedShot] = useState<PlayedShot | null>(null);
  const [playedCloud, setPlayedCloud] = useState<(HoleShotCloud & { surface_mix?: SurfaceMix; search_region?: string }) | null>(null);
  const [guide, setGuide] = useState<{ score_definition: string; aims: AimRank[] } | null>(null);
  const [greenNote, setGreenNote] = useState<string | null>(null);
  const [bookNote, setBookNote] = useState<string | null>(null);
  const [roundShots, setRoundShots] = useState<PlayedShot[]>([]);
  const [isolateRound, setIsolateRound] = useState(false);
  const [cameraView, setCameraView] = useState<CameraView>({ mode: "orbit" });

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    setSample(null);
    setSurfacePick(null);
    setSelectedHole(1);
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

  useEffect(() => {
    loadBag().then(setBag).catch(() => setBag(null));
    loadRound().then((payload) => setRoundShots(payload.shots || [])).catch(() => setRoundShots([]));
  }, [courseId]);

  useEffect(() => {
    if (!startPoint || !aimPoint) {
      setAimDeg(null);
      setDistanceM(null);
      return;
    }
    requestAim(startPoint.easting, startPoint.northing, aimPoint.easting, aimPoint.northing)
      .then((payload) => {
        setAimDeg(payload.aim_azimuth_deg_from_east);
        setDistanceM(payload.distance_m);
      })
      .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)));
  }, [startPoint, aimPoint]);

  const manifest = loaded?.manifest;
  const featureSummary = loaded
    ? summarizeFeatures(loaded.manifest, loaded.featuresGeoJson)
    : null;
  const activeShot: HoleShotResult | null =
    loaded && selectedHole !== "all"
      ? shotForHole(loaded.courseShots, selectedHole) ??
        (selectedHole === 1 ? loaded.hole1ShotFallback : null)
      : null;
  const activeShotCloud: HoleShotCloud | null =
    loaded && selectedHole === 1 ? loaded.hole1ShotCloud : null;
  const missingHoles = loaded?.courseShots?.missing_holes ?? [];
  const drawnShot = isolateRound && playedShot ? playedShot : activeShot;
  const drawnCloud = isolateRound ? playedCloud : activeShotCloud;
  const clickSlope = useMemo(() => {
    if (!loaded || !sample) return null;
    return slopeAtCell(
      loaded.elevation,
      loaded.mask,
      loaded.manifest.width,
      loaded.manifest.height,
      loaded.manifest.spacing_m.x_east,
      Math.round(sample.row),
      Math.round(sample.col),
    );
  }, [loaded, sample]);

  function shotBody() {
    return {
      easting: startPoint!.easting,
      northing: startPoint!.northing,
      aim_azimuth_deg: aimDeg,
      hole: typeof selectedHole === "number" ? selectedHole : null,
      club_id: clubId || null,
      speed_m_s: Number(speed),
      launch_angle_deg: Number(angle),
    };
  }

  async function fire() {
    if (!startPoint || aimDeg == null) return;
    setBusy(true);
    setRoundMessage(null);
    try {
      const shot = await recordShot(shotBody());
      setPlayedShot(shot);
      setIsolateRound(true);
      setCameraView({ mode: "orbit" });
      const round = await loadRound();
      setRoundShots(round.shots || []);
    } catch (reason) {
      setRoundMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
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
            <p className="note" id="features-source">
              Playing surfaces: {loaded.featuresSource || "features.geojson"}. The computer map stays on disk. Verified stays false.
            </p>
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
            {(loaded.courseShots || loaded.hole1ShotFallback) && (
              <section className="inspect shot-panel">
                <h2>Assumed shot</h2>
                <label>
                  Hole
                  <select
                    id="hole-shot-select"
                    value={selectedHole === "all" ? "all" : selectedHole}
                    onChange={(event) => {
                      const next = event.target.value;
                      setSelectedHole(next === "all" ? "all" : Number(next));
                    }}
                  >
                    <option value="all">All holes (surface overlay)</option>
                    {HOLE_NUMBERS.map((hole) => (
                      <option key={hole} value={hole}>
                        {hole}
                        {missingHoles.includes(hole) ? " (no fairway / no shot)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {missingHoles.length > 0 && (
                  <p className="warn">
                    No shot result for hole{missingHoles.length === 1 ? "" : "s"}:{" "}
                    {missingHoles.join(", ")} (numbered fairway missing).
                  </p>
                )}
                {selectedHole !== "all" &&
                  !activeShot &&
                  (loaded.courseShots != null || loaded.hole1ShotFallback != null) && (
                    <p className="warn">Hole {selectedHole} has no shot path to draw.</p>
                  )}
                {selectedHole === "all" && (
                  <p className="note">All surface polygons are shown. Pick a single hole to draw an assumed shot.</p>
                )}
                {activeShot && (
                  <>
                    <h3>Hole {activeShot.hole}</h3>
                    <p className="warn">{SHOT_ASSUMPTION_WARNING}</p>
                    <p className="note">{activeShot.note}</p>
                    <dl>
                      <dt>Launch speed</dt>
                      <dd>{activeShot.launch_assumptions.speed_m_s.toFixed(1)} m/s (assumption)</dd>
                      <dt>Launch angle</dt>
                      <dd>{activeShot.launch_assumptions.launch_angle_deg.toFixed(1)}° (assumption)</dd>
                      <dt>Carry</dt>
                      <dd>{activeShot.carry_m.toFixed(1)} m</dd>
                      <dt>Rest easting, northing</dt>
                      <dd>
                        {activeShot.rest.easting.toFixed(2)}, {activeShot.rest.northing.toFixed(2)} m
                      </dd>
                      <dt>Rest surface</dt>
                      <dd>{activeShot.rest.surface_class}</dd>
                    </dl>
                    {activeShotCloud && (
                      <p className="note">
                        Monte Carlo resting cloud: {activeShotCloud.trajectory_count_completed} draws,{" "}
                        {activeShotCloud.modes.length} mode
                        {activeShotCloud.modes.length === 1 ? "" : "s"} (50% / 90% disks per mode).
                      </p>
                    )}
                  </>
                )}
              </section>
            )}
            <RoundPanel
              bag={bag}
              start={startPoint}
              aim={aimPoint}
              distanceM={distanceM}
              aimDeg={aimDeg}
              clubId={clubId}
              speed={speed}
              angle={angle}
              busy={busy}
              message={roundMessage}
              shot={playedShot}
              cloud={playedCloud}
              mix={playedCloud?.surface_mix ?? null}
              guide={guide}
              greenNote={greenNote}
              bookNote={bookNote}
              shots={roundShots}
              onClub={(id) => {
                setClubId(id);
                const club = bag?.clubs.find((entry) => entry.id === id);
                if (club) {
                  setSpeed(String(club.speed_m_s));
                  setAngle(String(club.launch_angle_deg));
                } else {
                  setSpeed("45");
                  setAngle("12");
                }
              }}
              onSpeed={setSpeed}
              onAngle={setAngle}
              onFire={() => void fire()}
              onPlayFromRest={() => {
                if (!playedShot) return;
                const rest = playedShot.rest;
                setStartPoint({
                  easting: rest.easting,
                  northing: rest.northing,
                  longitude: sample?.longitude ?? 0,
                  latitude: sample?.latitude ?? 0,
                  elevation: rest.elevation_m ?? null,
                  xEast: rest.local_x_m,
                  zSouth: rest.local_z_m,
                  row: sample?.row ?? 0,
                  col: sample?.col ?? 0,
                });
                setRoundMessage("Next start is the rest. Launch is still an assumption.");
              }}
              onDrop={() => {
                if (!sample) return;
                setStartPoint(sample);
                setRoundMessage("Drop recorded. The ball moved to the clicked point.");
                void recordDrop({
                  easting: sample.easting,
                  northing: sample.northing,
                  aim_azimuth_deg: aimDeg ?? 0,
                  hole: typeof selectedHole === "number" ? selectedHole : null,
                })
                  .then(() => loadRound())
                  .then((payload) => setRoundShots(payload.shots || []))
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)));
              }}
              onCloud={() => {
                if (!startPoint || aimDeg == null) return;
                setBusy(true);
                requestCloud({ ...shotBody(), count: 80 })
                  .then((cloud) => {
                    setPlayedCloud(cloud);
                    setIsolateRound(true);
                  })
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)))
                  .finally(() => setBusy(false));
              }}
              onGuide={() => {
                if (!startPoint || aimDeg == null) return;
                setBusy(true);
                requestGuide({ ...shotBody(), count: 8 })
                  .then(setGuide)
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)))
                  .finally(() => setBusy(false));
              }}
              onGreen={() => {
                const point = aimPoint || sample;
                if (!point) return;
                requestGreen(point.easting, point.northing)
                  .then((payload) => {
                    setGreenNote(
                      payload.drop_m == null
                        ? payload.note
                        : `${payload.note} Drop ${payload.drop_m.toFixed(2)} m along ${payload.downhill_azimuth_deg_from_north?.toFixed(0)}° from north.`,
                    );
                  })
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)));
              }}
              onBook={() => {
                requestHoleBook()
                  .then((payload) => {
                    const listed = payload.holes
                      .filter((hole) => hole.tee_to_green_m != null)
                      .slice(0, 6)
                      .map((hole) => `H${hole.hole} ${hole.tee_to_green_m?.toFixed(0)} m, bunkers ${hole.bunker_count}${hole.water ? ", water" : ""}`)
                      .join("; ");
                    setBookNote(`${payload.note} ${listed}`);
                  })
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)));
              }}
              onClearHole={(hole) => {
                clearHole(hole)
                  .then((payload) => setRoundShots(payload.shots))
                  .catch((reason: unknown) => setRoundMessage(reason instanceof Error ? reason.message : String(reason)));
              }}
              onSelectShot={(index) => {
                const shot = roundShots[index];
                if (!shot) return;
                setPlayedShot(shot);
                setIsolateRound(true);
                setCameraView({ mode: "orbit" });
              }}
              onNextTee={() => {
                const tee = playedShot?.next_tee?.tee;
                if (!tee || !sample) {
                  setRoundMessage(playedShot?.next_tee?.note || "Click a start. No tee polygon.");
                  return;
                }
                setStartPoint({ ...sample, easting: tee.easting, northing: tee.northing });
                if (playedShot?.next_tee?.hole) setSelectedHole(playedShot.next_tee.hole);
              }}
              onOrbit={() => setCameraView({ mode: "orbit" })}
              onEye={() => {
                if (!loaded || !startPoint || aimDeg == null) return;
                const groundY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, startPoint.xEast, startPoint.zSouth);
                setCameraView({ mode: "eye", x: startPoint.xEast, z: startPoint.zSouth, groundY, aimDegFromEast: aimDeg });
              }}
              onReplay={() => {
                if (!loaded || !playedShot) return;
                const points = buildShotPathPoints(playedShot).map((point) => ({
                  x: point.x,
                  y: localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, point.x, point.z),
                  z: point.z,
                }));
                setCameraView({ mode: "replay", points });
              }}
            />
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
                    {surfacePick && (
                      <>
                        <dt>Surface class</dt>
                        <dd>{surfacePick.displayClass}</dd>
                        <dt>Hole</dt>
                        <dd>{formatHoleLabel(surfacePick.hole)}</dd>
                      </>
                    )}
                    <dt>Slope</dt>
                    <dd id="lie-slope">
                      {clickSlope
                        ? `${clickSlope.slopeDeg.toFixed(2)}° · ${clickSlope.slopePercent.toFixed(2)}% · downhill ${clickSlope.downhillAzimuthDegFromNorth.toFixed(1)}° from north`
                        : "unavailable at the grid edge"}
                    </dd>
                    <dt>Vertical datum</dt>
                    <dd>{manifest.vertical_datum}</dd>
                  </dl>
                  <p className="note">Slope is the 1 m analysis grid. The exaggeration slider does not change it.</p>
                  <div className="controls">
                    <button type="button" id="set-start" onClick={() => setStartPoint(sample)}>
                      Use click as start
                    </button>
                    <button type="button" id="set-aim" onClick={() => setAimPoint(sample)}>
                      Use click as aim
                    </button>
                  </div>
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
            holeOverlaySelection={selectedHole}
            holeShot={drawnShot}
            holeShotCloud={drawnCloud}
            roundShots={isolateRound ? [] : roundShots}
            cameraView={cameraView}
            onSample={(next, mesh, surface) => {
              setSample(next);
              setMeshElevation(mesh);
              setSurfacePick(surface);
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
