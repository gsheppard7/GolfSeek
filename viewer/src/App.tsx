import { useCourseStudio } from "./useCourseStudio";
import { GreenLink, GreenMenu, StudioControls } from "./CourseStudio";
import { finish, type Replay } from "./courseReplay";
import { GreenExplorer } from "./GreenExplorer.jsx";
import { greenBookPoint } from "./roundGreenBook";
import { CaddieMap, CaddieControls, type CaddieControlsProps } from "./CaddieMap.jsx";
import { strategyOpening, type Risk, type SimulationCard } from "./caddieMap";
import { advanceToTee, matchesPlayer, scorePutts } from "./entry/appView";
import { checkCourse } from "./courseHealth";
import {
  rangeError,
  playOutcome,
  selectedRest,
  areaShares,
  areaColors,
  percent,
  planColors,
  type XY,
} from "./outcomes";
import { ShotProfile, SurfaceBar } from "./OutcomePanel";
import type { PlanBall, PlanMode, PlanScene } from "./modes/PlanPanel";
import { shotReplay } from "./modes/autoShot";
import { HolePlannerPanel } from "./modes/HolePlannerPanel";
import { FirstPersonHud } from "./FirstPersonAimpoint";
import { OnCoursePanel } from "./modes/OnCoursePanel";
import { ShotSimulatorPanel } from "./modes/ShotSimulatorPanel";
import { ProfilesModal } from "./shell/ProfilesModal";
import {
  fetchSavedStrategies,
  type FullProfile,
  type OptimalZonesResponse,
  type SavedStrategiesResponse,
  type ShotBrowserOverlay,
} from "./plannerApi";
import { pinDistanceText, strokesText, zoneAt, zoneStyle, type ZoneScene } from "./strategyZones";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoundPanel } from "./RoundPanel";
import {
  boundsFromSurfacePolygons,
  formatCameraModeNote,
  formatHoleNotOnMapNote,
  reduceCameraCommand,
  reduceCameraView,
  shouldIgnoreEyeClick,
  shouldIgnoreReplayClick,
  type CameraView,
  type LocalBoundsXZ,
} from "./roundCamera";
import { TerrainView } from "./Terrain";
import { Icon, MapButton, MapNav } from "./shell/MapNav";
import { mapKeyboardEffect, type OrbitKeyboardCommand } from "./orbitKeyboard";
import {
  filterSurfacePolygonsForHoleView,
  formatHoleLabel,
  parseFeatureCollection,
  pickSurfacePolygon,
  type HoleOverlaySelection,
  type SurfacePick,
} from "./features";
import {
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
  loadTeeShots,
  STORED_TEE_SHOT_PANEL_NOTE,
  eastingNorthingToLocal,
  teeShotForHole,
  teeShotsForHole,
  teeShotToHoleShotResult,
  type StoredTeeShotRecord,
  type TeeShotsFile,
} from "./teeShot";
import { metersToFeet, metersToYards, sampleGrid, type Manifest, type Sample } from "./geo";
import { reduceRoundClickSetAim, reduceRoundClickSetStart, reduceRoundTerrainClick } from "./roundClick";
import { slopeAtCell } from "./lie";
import {
  clearHole,
  confirmFind,
  loadBag,
  loadPins,
  loadPlayer,
  resetPin,
  savePin,
  savePlayerRanges,
  loadRound,
  recordDrop,
  recordShot,
  requestCloud,
  requestFind,
  requestGreen,
  requestGuide,
  requestHoleBook,
  requestStrategy,
  type AimRank,
  type BagFile,
  type Club,
  type GolferMiss,
  type PlayedShot,
  type SurfaceMix,
} from "./round";
import { DevPanel } from "./shell/DevPanel";
import { HoleRail } from "./shell/HoleRail";
import { ResultsDrawer, ShellDrawer } from "./shell/ResultsDrawer";
import { APP_MODES, type AppMode } from "./shell/StatusDot";
import { TopBar } from "./shell/TopBar";
import {
  changeView,
  followHole,
  frameBounds,
  HoleBriefing,
  LANDING,
  LandingView,
  mapClicksEdit,
  mapInsets,
  mapShortcutsActive,
  spotBriefing,
  SpotView,
  visibleOverlays,
  type AppView,
  type EntryHole,
  type HoleBriefingModel,
  type ViewAction,
} from "./entry";
import { CaddiePanel, type CaddieStep } from "./modes/CaddiePanel";
import { ExplorePanel } from "./modes/ExplorePanel";
import { GolferFields } from "./modes/GolferFields";
import { RoundPanel as RoundSimulatorPanel, type RoundHoleResult } from "./modes/RoundPanel";
import { finderView, type FinderResult } from "./finder";
import { FinderPanel } from "./modes/FinderPanel";
import { ShotLabPanel } from "./modes/ShotLabPanel";
import {
  cloudFailedOutcome,
  cloudServerOfflineOutcome,
  guideFailedOutcome,
  guideServerOfflineOutcome,
  shouldIgnoreCloudClick,
  shouldIgnoreGuideClick,
  type RoundBusyAction,
} from "./roundCloudGuide";
import { shouldIgnoreFireShotClick } from "./roundFire";
import {
  applyPlayFromRest,
  dropFailedOutcome,
  dropServerOfflineOutcome,
  dropSucceededOutcome,
  planDropAttempt,
  shouldIgnoreDropClick,
  shouldIgnorePlayFromRestClick,
} from "./roundPlayDrop";
import {
  formatGreenReadNote,
  formatHoleBookNote,
  greenReadFailedOutcome,
  greenReadServerOfflineOutcome,
  holeBookFailedOutcome,
  holeBookServerOfflineOutcome,
  shouldIgnoreGreenReadClick,
  shouldIgnoreHoleBookClick,
} from "./roundGreenBook";
import { appLayoutClassName, panelAsideClassName, togglePanelCollapsed } from "./layoutPanel";
import { MapHoleSwitcher } from "./holeMapSwitcherLayer";
import { playServerOfflineMessage, type RoundActionState } from "./roundHints";
import { formatRoundLastActionLine, type RoundLastAction } from "./roundLastAction";
import { loadStoredTeeShotAttempt, storedTeeOverrideFromRoundState, type StoredTeeRoundAnchor } from "./roundTeeShot";

const HOLE_NUMBERS = Array.from({ length: 18 }, (_, index) => index + 1);
/** Stable while the scorecard is missing, so the briefing does not recompute on every render. */
const NO_HOLES: EntryHole[] = [];

/** Narrow screens open on the map, with both sheets reduced to their handles. */
function startsNarrow(): boolean {
  return window.matchMedia("(max-width: 800px)").matches;
}

type Loaded = {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  ortho: THREE.Texture;

  featuresGeoJson: unknown | null;
  featuresSource: string | null;
  courseShots: CourseShotsFile | null;
  teeShots: TeeShotsFile | null;
  hole1ShotFallback: HoleShotResult | null;
  hole1ShotCloud: HoleShotCloud | null;
};

async function loadCourse(courseId: string): Promise<Loaded> {
  const base = `/courses/${courseId}`;
  const manifestResponse = await fetch(`${base}/manifest.json`);
  const manifestText = await manifestResponse.text();
  if (!manifestResponse.ok || !manifestText.trim().startsWith("{")) {
    throw new Error(`Terrain for ${courseId} is not available.`);
  }
  const manifest = JSON.parse(manifestText) as Manifest;
  const [
    elevationBuffer,
    maskBuffer,
    ortho,
    featuresGeoJson,
    featuresSource,
    courseShots,
    teeShots,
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
    loadTeeShots(courseId),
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
    featuresGeoJson,
    featuresSource,
    courseShots,
    teeShots,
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
  const courseId = initialCourse;
  const [hillshade, setHillshade] = useState<THREE.Texture | null>(null);
  const [healthError, setHealthError] = useState("");
  const [retry, setRetry] = useState(0);
  const [switcher, setSwitcher] = useState(false);
  const [planMode, setPlanMode] = useState<PlanMode>("compare");
  const [planBall, setPlanBall] = useState<PlanBall | null>(null);
  const [plan, setPlan] = useState<PlanScene | null>(null);
  const [view, setView] = useState<AppView>(LANDING);
  const [zoneScene, setZoneScene] = useState<ZoneScene | null>(null);
  /** The open briefing as it loads. Spot View reads it live instead of keeping a copy. */
  const [briefing, setBriefing] = useState<HoleBriefingModel | null>(null);
  const [spotOpen, setSpotOpen] = useState(false);
  const spot = spotBriefing(spotOpen, view, briefing);
  const [pick, setPick] = useState<"start" | "aim" | "confirm" | "browse">("start");
  const [found, setFound] = useState<Sample | null>(null);
  const [zone, setZone] = useState(0);
  const [hover, setHover] = useState<XY | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [showDots, setShowDots] = useState(true);
  const [draft, setDraft] = useState(initialCourse);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exaggeration, setExaggeration] = useState(1);
  const [topDown, setTopDown] = useState(true);
  const [layer, setLayer] = useState<"ortho" | "hillshade">("ortho");
  const [sample, setSample] = useState<Sample | null>(null);
  const [surfacePick, setSurfacePick] = useState<SurfacePick | null>(null);
  const [meshElevation, setMeshElevation] = useState<number | null>(null);
  const [selectedHole, setSelectedHole] = useState<HoleOverlaySelection>(1);
  const [bag, setBag] = useState<BagFile | null>(null);
  const [playServerOk, setPlayServerOk] = useState<boolean | null>(null);
  const [startPoint, setStartPoint] = useState<Sample | null>(null);
  const [aimPoint, setAimPoint] = useState<Sample | null>(null);
  const [aimDeg, setAimDeg] = useState<number | null>(null);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [clubId, setClubId] = useState("");
  const [speed, setSpeed] = useState("45");
  const [angle, setAngle] = useState("12");
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<RoundBusyAction | null>(null);
  const [roundMessage, setRoundMessage] = useState<string | null>(null);
  const [fireShotError, setFireShotError] = useState<string | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [playedShot, setPlayedShot] = useState<PlayedShot | null>(null);
  const [playedCloud, setPlayedCloud] = useState<HoleShotCloud | null>(null);
  const [guide, setGuide] = useState<{ score_definition: string; aims: AimRank[] } | null>(null);
  const [greenNote, setGreenNote] = useState<string | null>(null);
  const [greenReadError, setGreenReadError] = useState<string | null>(null);
  const [bookNote, setBookNote] = useState<string | null>(null);
  const [holeBookError, setHoleBookError] = useState<string | null>(null);
  const [roundShots, setRoundShots] = useState<PlayedShot[]>([]);
  const [isolateRound, setIsolateRound] = useState(false);
  const [mapView, setMapView] = useState<"simulated" | "stored" | "both">("stored");
  const [storedShotNumber, setStoredShotNumber] = useState(1);
  const [rangeNote, setRangeNote] = useState<string | null>(null);
  const [pins, setPins] = useState<
    { hole: number; easting: number | null; northing: number | null; source: string | null }[]
  >([]);
  const [customAim, setCustomAim] = useState(false);
  const [movePin, setMovePin] = useState(false);
  const [clubTouched, setClubTouched] = useState(false);
  const [ballLie, setBallLie] = useState<string | null>(null);
  const [cameraView, setCameraView] = useState<CameraView>({ mode: "orbit" });
  const [orbitFrameSeq, setOrbitFrameSeq] = useState(0);
  const [northResetSeq, setNorthResetSeq] = useState(0);
  const compassRef = useRef<HTMLButtonElement>(null);
  const [orbitHoleBounds, setOrbitHoleBounds] = useState<LocalBoundsXZ | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [drawerCollapsed, setDrawerCollapsed] = useState(startsNarrow);
  const [resultsCollapsed, setResultsCollapsed] = useState(startsNarrow);
  const [orbitNudgeSeq, setOrbitNudgeSeq] = useState(0);
  const [orbitNudge, setOrbitNudge] = useState<OrbitKeyboardCommand | null>(null);
  const [lastAction, setLastAction] = useState<RoundLastAction | null>(null);
  const [storedTeeRoundAnchor, setStoredTeeRoundAnchor] = useState<StoredTeeRoundAnchor | null>(null);
  const [appMode, setAppMode] = useState<AppMode>("plan");
  const [profileId, setProfileId] = useState("default");
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [savedError, setSavedError] = useState(false);
  const [savedRetry, setSavedRetry] = useState(0);
  const [savedReply, setSavedStrategies] = useState<SavedStrategiesResponse | null>(null);
  const savedStrategies = matchesPlayer(savedReply, courseId, profileId) ? savedReply : null;
  const activeProfile = useRef(profileId);
  const saveRevision = useRef(0);
  const [shotBall, setShotBall] = useState<Sample | null>(null);
  const [shotTarget, setShotTarget] = useState<Sample | null>(null);
  const [shotTargetMode, setShotTargetMode] = useState<"pin" | "custom">("pin");
  const [shotPickMode, setShotPickMode] = useState<"ball" | "target">("ball");
  const [shotOverlay, setShotOverlay] = useState<ShotBrowserOverlay | null>(null);
  const [shotCloud, setShotCloud] = useState<HoleShotCloud | null>(null);
  const [oncourseBall, setOncourseBall] = useState<Sample | null>(null);
  const [oncourseEnd, setOncourseEnd] = useState<Sample | null>(null);
  const [oncoursePickMode, setOncoursePickMode] = useState<"ball" | "end">("ball");
  const [oncourseStimp, setOncourseStimp] = useState(10);
  const [povPickBall, setPovPickBall] = useState(false);
  const [optimalZones, setOptimalZones] = useState<OptimalZonesResponse | null>(null);
  const [developerMode, setDeveloperMode] = useState(() => new URLSearchParams(window.location.search).has("dev"));
  const [teeSetId, setTeeSetId] = useState("double_diamond");
  const [scorecard, setScorecard] = useState<{
    name?: string;
    tee_sets?: { id: string; name: string }[];
    holes: { hole: number; name: string; par: number; yards: Record<string, number>; multiple_greens?: boolean }[];
  } | null>(null);
  const [playerName, setPlayerName] = useState("Default golfer");
  const [playerClubs, setPlayerClubs] = useState<Club[]>([]);
  const [golferMiss, setGolferMiss] = useState<GolferMiss>({
    lateral_bias_yd: 0,
    distance_bias_yd: 0,
    execution_rate: 0.7,
  });
  const [editClubId, setEditClubId] = useState("driver");
  const [roundHoles, setRoundHoles] = useState<RoundHoleResult[]>([]);
  const [roundStatus, setRoundStatus] = useState<string | null>(null);
  const [sampleCount, setSampleCount] = useState("200");
  const [windSpeed, setWindSpeed] = useState("0");
  const [windFrom, setWindFrom] = useState("0");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [unrestricted, setUnrestricted] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState(0.42);
  const [comparisons, setComparisons] = useState<{ label: string; shot: PlayedShot }[]>([]);
  const [strategyResult, setStrategyResult] = useState<Awaited<ReturnType<typeof requestStrategy>> | null>(null);
  const [greenZoom, setGreenZoom] = useState(false);
  const [practice, setPractice] = useState(false);
  const [briefingChoice, setBriefingChoice] = useState<SimulationCard | null>(null);
  const [alternative, setAlternative] = useState<SimulationCard | null>(null);
  const [dispersion, setDispersion] = useState(1);
  const [caddieSteps, setCaddieSteps] = useState<CaddieStep[]>([]);
  const [caddieNotice, setCaddieNotice] = useState<string | null>(null);
  const [caddieReview, setCaddieReview] = useState<number | null>(null);
  const [roundReview, setRoundReview] = useState<{ hole: number; index: number } | null>(null);
  const [finderResult, setFinderResult] = useState<FinderResult | null>(null);
  const [preference, setPreference] = useState<Risk>("balanced");
  const [startDir, setStartDir] = useState("");
  const [curve, setCurve] = useState("");
  const [strike, setStrike] = useState("");
  const [confidence, setConfidence] = useState("medium");
  const [carryMin, setCarryMin] = useState("");
  const [carryMax, setCarryMax] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  function applyRoundClickState(
    next: { start: Sample | null; aim: Sample | null },
    options?: { outsideGrid?: boolean },
  ) {
    if (options?.outsideGrid) {
      setLastAction({ kind: "click_outside_grid" });
      return;
    }
    if (storedTeeRoundAnchor) {
      const part = storedTeeOverrideFromRoundState(storedTeeRoundAnchor, next);
      if (part) {
        setLastAction({ kind: "stored_tee_override", part });
        setStoredTeeRoundAnchor(null);
      }
    }
    stopRequest();
    if (appMode === "caddie") {
      setStrategyResult(null);
      setPlayedCloud(null);
      setPlayedShot(null);
    }
    setGuide(null);
    setGreenNote(null);
    setStartPoint(next.start);
    setAimPoint(next.aim);
  }

  function useStoredTeeShotForRound() {
    if (!loaded || typeof selectedHole !== "number") return;
    const attempt = loadStoredTeeShotAttempt(
      selectedHole,
      appMode === "finder" ? teeShotForHole(loaded.teeShots, selectedHole, 1) : storedTeeShot,
      loaded.manifest,
      loaded.elevation,
      loaded.mask,
    );
    if (attempt.kind !== "ok") {
      setRoundMessage(attempt.message);
      return;
    }
    setStartPoint(attempt.start);
    setAimPoint(customAim && appMode !== "finder" ? attempt.aim : (pinSample ?? attempt.aim));
    setBallLie("tee");
    setClubTouched(false);
    setStoredTeeRoundAnchor(attempt.anchor);
    setRoundMessage(attempt.message);
    setLastAction({ kind: "stored_tee_loaded" });
  }

  function resetMapView() {
    setGreenZoom(false);
    setOrbitHoleBounds(null);
    setCameraView({ mode: "orbit" });
    setOrbitFrameSeq((seq) => seq + 1);
    setLastAction({ kind: "camera_changed", detail: "reset_view" });
  }

  function applyHoleOverlaySelection(next: HoleOverlaySelection, advancing = false) {
    setGreenZoom(false);
    if (!advancing && appMode === "rounds" && busy) {
      stopRequest();
      setRoundStatus("Round canceled.");
    }
    if (next !== selectedHole || advancing) {
      if (!advancing) stopRequest();
      setGreenNote(null);
      setGuide(null);
      setGreenReadError(null);
      setFireShotError(null);
      setPractice(false);
      setReplay(null);
      setPlan(null);
      setPlanBall(null);
      setRoundReview(null);
      setPlayedCloud(null);
      setPlayedShot(null);
      setFinderResult(null);
      setFound(null);
      setPick("start");
      setBallLie(null);
      setStartPoint(null);
      setAimPoint(null);
      setCustomAim(false);
      setStrategyResult(null);
      setZoneScene(null);
      setOptimalZones(null);
      setSpotOpen(false);
      setShotBall(null);
      setShotTarget(null);
      setShotTargetMode("pin");
      setShotPickMode("ball");
      setShotOverlay(null);
      setShotCloud(null);
      setOncourseBall(null);
      setOncourseEnd(null);
      setOncoursePickMode("ball");
    }
    setView((current) => followHole(current, next));
    setSwitcher(false);
    setSelectedHole(next);
    setStoredTeeRoundAnchor(null);
    setCaddieSteps([]);
    setCaddieNotice(null);
    setCaddieReview(null);
    if (!loaded) return;
    const allPolygons = featurePolygons;
    if (next === "all") {
      setOrbitHoleBounds(null);
      setCameraView({ mode: "orbit" });
      setOrbitFrameSeq((seq) => seq + 1);
      return;
    }
    const forHole = filterSurfacePolygonsForHoleView(allPolygons, next);
    const bounds = boundsFromSurfacePolygons(forHole);
    if (bounds) {
      setOrbitHoleBounds(bounds);
      setCameraView({ mode: "orbit" });
      setOrbitFrameSeq((seq) => seq + 1);
      setLastAction({ kind: "camera_changed", detail: "hole_frame" });
    } else {
      setOrbitHoleBounds(null);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setError(null);
    setSample(null);
    setSurfacePick(null);
    setSelectedHole(1);
    setOrbitHoleBounds(null);
    setLastAction(null);
    setStoredTeeRoundAnchor(null);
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
    if (layer !== "hillshade" || hillshade) return;
    let stale = false;
    loadTexture(`/courses/${courseId}/hillshade.png`)
      .then((tex) => {
        if (stale) tex.dispose();
        else setHillshade(tex);
      })
      .catch(() => {
        if (!stale) {
          setLayer("ortho");
          setError("Hillshade is unavailable.");
        }
      });
    return () => {
      stale = true;
    };
  }, [layer, courseId, hillshade]);

  useEffect(() => {
    let stale = false;
    fetch(`/scorecards/${courseId}.json`)
      .then((r) => r.json())
      .then((v) => {
        if (!stale) setScorecard(v);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [courseId]);

  useEffect(() => {
    if (!loaded) return;
    const ctl = new AbortController();
    setPlayServerOk(null);
    setHealthError("");
    checkCourse(loaded.manifest, ctl.signal)
      .then(async () => {
        const [bag, player, pins, round] = await Promise.all([
          loadBag(courseId),
          loadPlayer(),
          loadPins(),
          loadRound(),
        ]);
        if (ctl.signal.aborted) return;
        setBag(bag);
        if (activeProfile.current === player.id) {
          setPlayerName(player.name || "Default golfer");
          setPlayerClubs(player.clubs || []);
          setClubId((id) => id || player.clubs?.[0]?.id || "driver");
          if (player.miss)
            setGolferMiss({
              lateral_bias_yd: player.miss.lateral_bias_yd ?? 0,
              distance_bias_yd: player.miss.distance_bias_yd ?? 0,
              execution_rate: player.miss.execution_rate ?? 0.7,
            });
        }
        setPins(pins.pins || []);
        setRoundShots(round.shots || []);
        setPlayServerOk(true);
      })
      .catch((err) => {
        if (ctl.signal.aborted) return;
        setPlayServerOk(false);
        setHealthError(err.message || "Shot simulation is offline.");
        setLastAction({ kind: "server_unavailable" });
      });
    return () => ctl.abort();
  }, [courseId, loaded, retry]);

  useEffect(() => {
    if (!playServerOk) return;
    let stale = false;
    setSavedError(false);
    const revision = saveRevision.current;
    fetchSavedStrategies(profileId)
      .then((res) => {
        if (stale || revision !== saveRevision.current) return;
        if (matchesPlayer(res, courseId, profileId)) setSavedStrategies(res);
        else setSavedError(true);
      })
      .catch(() => { if (!stale && revision === saveRevision.current) setSavedError(true); });
    return () => {
      stale = true;
    };
  }, [playServerOk, profileId, courseId, savedRetry]);

  useEffect(() => {
    if (!playServerOk) {
      setBookNote(null);
      setGreenNote(null);
      setGreenReadError(null);
      setHoleBookError(null);
    }
  }, [playServerOk]);

  // Only a change of round-wide inputs cancels automatic advancement.
  useEffect(() => {
    stopRequest();
    setStrategyResult(null);
    setAlternative(null);
    setGuide(null);
    setGreenNote(null);
    setCaddieReview(null);
    setCaddieSteps([]);
    setCaddieNotice(null);
    setRoundReview(null);
    setRoundHoles([]);
    setRoundStatus(null);
    setPlayedCloud(null);
    setPlayedShot(null);
    setReplay(null);
    setPlan(null);
    setShotOverlay(null);
    setShotCloud(null);
    setOptimalZones(null);
    setZoneScene(null);
  }, [courseId, profileId, playerClubs, golferMiss, teeSetId, pins, windSpeed, windFrom, dispersion, preference, unrestricted, playServerOk]);

  useEffect(() => {
    const reframe = () => setOrbitFrameSeq(seq => seq + 1);
    window.addEventListener("resize", reframe);
    return () => window.removeEventListener("resize", reframe);
  }, []);
  // A view change removes the control that caused it. Move focus on instead of losing it.
  // The briefing does this itself, because it also swaps between its picker and card.
  const lastScreen = useRef(view.screen);
  useEffect(() => {
    if (lastScreen.current === view.screen) return;
    lastScreen.current = view.screen;
    if (view.screen === "briefing" || document.activeElement !== document.body) return;
    document
      .querySelector<HTMLElement>(view.screen === "landing" ? ".gs-entry-landing" : ".mode-drawer .shell-drawer__toggle")
      ?.focus({ preventScroll: true });
  }, [view.screen]);

  useEffect(() => {
    if (!startPoint || !aimPoint) {
      setAimDeg(null);
      setDistanceM(null);
      return;
    }
    const east = aimPoint.easting - startPoint.easting;
    const north = aimPoint.northing - startPoint.northing;
    setDistanceM(Math.hypot(east, north));
    setAimDeg((Math.atan2(-north, east) * 180) / Math.PI);
  }, [startPoint, aimPoint]);

  const pinRecord = typeof selectedHole === "number" ? pins.find((pin) => pin.hole === selectedHole) : undefined;
  const pinSample = useMemo(() => {
    if (!loaded || pinRecord?.easting == null || pinRecord.northing == null) return null;
    const local = eastingNorthingToLocal(loaded.manifest, pinRecord.easting, pinRecord.northing);
    return sampleGrid(loaded.manifest, loaded.elevation, loaded.mask, local.local_x_m, local.local_z_m);
  }, [loaded, pinRecord]);

  useEffect(() => {
    if (clubTouched || distanceM == null) return;
    const yards = metersToYards(distanceM);
    const flight = playerClubs.filter((club) => club.flight !== "not_modeled" && club.typical_carry_yd);
    if (!flight.length) return;
    const best = flight.reduce((left, right) =>
      Math.abs((left.typical_carry_yd || 0) - yards) <= Math.abs((right.typical_carry_yd || 0) - yards) ? left : right,
    );
    setClubId(best.id);
  }, [clubTouched, distanceM, playerClubs]);

  const manifest = loaded?.manifest;

  const storedShotsOnHole = loaded && selectedHole !== "all" ? teeShotsForHole(loaded.teeShots, selectedHole) : [];
  const storedTeeShot: StoredTeeShotRecord | null =
    loaded && selectedHole !== "all"
      ? (teeShotForHole(loaded.teeShots, selectedHole, storedShotNumber) ?? storedShotsOnHole[0] ?? null)
      : null;
  const activeShot = useMemo<HoleShotResult | null>(
    () =>
      loaded && selectedHole !== "all"
        ? storedTeeShot
          ? teeShotToHoleShotResult(storedTeeShot, loaded.manifest)
          : (shotForHole(loaded.courseShots, selectedHole) ?? (selectedHole === 1 ? loaded.hole1ShotFallback : null))
        : null,
    [loaded, storedTeeShot, selectedHole],
  );
  const activeShotCloud: HoleShotCloud | null =
    loaded && selectedHole === 1 && !storedTeeShot ? loaded.hole1ShotCloud : null;
  const missingHoles = loaded?.teeShots?.missing_holes ?? loaded?.courseShots?.missing_holes ?? [];
  const showSimulated = mapView !== "stored";
  const showStored = mapView !== "simulated";
  const caddieReviewStep = appMode === "caddie" && caddieReview != null ? caddieSteps[caddieReview] : null;
  const roundReviewHole = appMode === "rounds" ? roundHoles.find((hole) => hole.hole === roundReview?.hole) : null;
  const roundReviewLine = roundReviewHole && roundReview ? roundReviewHole.shots[roundReview.index] : null;
  const decision = caddieReviewStep ? caddieReviewStep.opening : roundReviewLine ? roundReviewLine.opening :
    typeof selectedHole === "number" && (appMode === "caddie" || appMode === "rounds")
      ? strategyOpening(selectedHole, strategyResult) : null;
  const activeDecision = decision?.alternatives.find(card => card === alternative) ?? decision?.card;
  const previewingAlternative = !!decision && activeDecision !== decision.card;
  useEffect(() => setAlternative(null), [decision?.card]);
  const focusedShot = caddieReviewStep?.shot || roundReviewLine?.shot || playedShot;
  const focusedCloud = caddieReviewStep?.cloud || roundReviewLine?.cloud || playedCloud;
  const drawnShot =
    (appMode === "caddie" || appMode === "rounds") && focusedShot
      ? focusedShot
      : showSimulated && playedShot
        ? playedShot
        : showStored
          ? activeShot
          : null;
  const drawnCloud =
    (appMode === "caddie" || appMode === "rounds") && focusedCloud
      ? focusedCloud
      : showSimulated && playedCloud
        ? playedCloud
        : showStored
          ? activeShotCloud
          : null;
  const reviewShots: HoleShotResult[] =
    appMode === "caddie"
      ? caddieSteps.flatMap((step) => (step.shot ? [step.shot] : []))
      : appMode === "rounds"
        ? ((roundReviewHole ?? roundHoles.find((h) => h.hole === selectedHole))?.shots.flatMap((step) =>
            step.shot ? [step.shot] : [],
          ) ?? [])
        : [];
  const holeTraces = reviewShots.filter((shot) => shot !== focusedShot);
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
  const featurePolygons = useMemo(() => {
    if (!loaded?.featuresGeoJson) return [];
    return parseFeatureCollection(loaded.manifest, loaded.featuresGeoJson);
  }, [loaded]);

  const featureSummary = useMemo(() => summarizeFeatures(featurePolygons), [featurePolygons]);
  function fitHole() {
    setGreenZoom(false);
    if (!loaded || typeof selectedHole !== "number") return;
    const bounds = boundsFromSurfacePolygons(filterSurfacePolygonsForHoleView(featurePolygons, selectedHole));
    if (bounds) {
      setOrbitHoleBounds(bounds);
      setCameraView({ mode: "orbit" });
      setOrbitFrameSeq((n) => n + 1);
    }
  }
  useEffect(() => {
    if (loaded) fitHole();
  }, [loaded]);

  function focusPoints(points: XY[], pad = 6) {
    setGreenZoom(false);
    if (!loaded || !points.length) return;
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z);
    const groundY = Math.max(
      ...points.map((p) => localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, p.x, p.z)),
    );
    setOrbitHoleBounds({
      minX: Math.min(...xs) - pad,
      maxX: Math.max(...xs) + pad,
      minZ: Math.min(...zs) - pad,
      maxZ: Math.max(...zs) + pad,
      groundY,
    });
    setTopDown(true);
    setCameraView({ mode: "orbit" });
    setOrbitFrameSeq((n) => n + 1);
  }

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

  const roundActionState: RoundActionState = {
    hasStart: startPoint != null,
    hasAim: aimDeg != null,
    hasFiredShot: playedShot != null,
    playServerOk: playServerOk === true,
    busy,
  };
  const playServerErrorMessage = playServerOk === false ? playServerOfflineMessage(courseId) : null;
  const railHoles = scorecard?.holes?.length
    ? scorecard.holes
    : HOLE_NUMBERS.map((hole) => ({ hole, name: `Hole ${hole}`, par: 0, yards: {} as Record<string, number> }));
  const mappedHoles = new Set<number>(
    featurePolygons.map((polygon) => polygon.hole).filter((hole): hole is number => hole != null),
  );
  const selectedScorecard =
    typeof selectedHole === "number" ? railHoles.find((hole) => hole.hole === selectedHole) : undefined;
  const holeLabel = selectedScorecard
    ? `Hole ${selectedScorecard.hole}${selectedScorecard.name ? ` · ${selectedScorecard.name}` : ""}${selectedScorecard.par ? ` · par ${selectedScorecard.par}` : ""}`
    : "Course";
  const clubsForLab = playerClubs.length ? playerClubs : bag?.clubs || [];
  const incompleteNote =
    typeof selectedHole === "number" && !mappedHoles.has(selectedHole)
      ? `Hole ${selectedHole} is not on the hand map yet. You can still look around the course.`
      : null;

  function ballisticBody(count?: number, seed = 1) {
    return {
      easting: startPoint!.easting,
      northing: startPoint!.northing,
      aim_azimuth_deg: aimDeg,
      hole: typeof selectedHole === "number" ? selectedHole : null,
      club_id: clubId || "driver",
      player_id: profileId,
      miss: golferMiss,
      model: "ballistic",
      mode: unrestricted ? "unrestricted" : "player",
      wind_speed_m_s: Number(windSpeed) || 0,
      wind_from_deg: Number(windFrom) || 0,
      count,
      seed,
      club_ranges: (() => {
        const club = clubsForLab.find((item) => item.id === (clubId || "driver"));
        if (!club) return undefined;
        return {
          club_id: club.id,
          ...rangeEntry(club),
        };
      })(),
    };
  }

  function armRequest() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    return controller.signal;
  }

  function stopRequest() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setBusyAction(null);
  }

  async function simulateBallistic() {
    if (ballLie === "water" || ballLie === "wetland" || ballLie === "wetlands") {
      setFireShotError("The ball is in the water. That is a penalty, not a playable lie.");
      return;
    }
    if (!startPoint || aimDeg == null || !playServerOk) {
      setFireShotError(
        playServerOk === false ? playServerOfflineMessage(courseId) : "Set the ball and a target on the course.",
      );
      return;
    }
    const signal = armRequest();
    setBusyAction("fire");
    setFireShotError(null);
    setCloudError(null);
    try {
      const seed = Math.floor(Math.random() * 1_000_000_000);
      const cloud = await requestCloud(ballisticBody(Number(sampleCount), seed), signal);
      if (signal.aborted) return;
      setPlayedCloud(cloud);
      setPlayedShot(cloud.highlight ?? null);
      setIsolateRound(true);
      setMapView("simulated");
      setLastAction({ kind: "fired" });
    } catch (reason) {
      if (signal.aborted || (reason instanceof DOMException && reason.name === "AbortError")) return;
      setFireShotError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (abortRef.current?.signal === signal) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  function sampleFromEasting(easting: number, northing: number): Sample | null {
    if (!loaded) return null;
    const local = eastingNorthingToLocal(loaded.manifest, easting, northing);
    return sampleGrid(loaded.manifest, loaded.elevation, loaded.mask, local.local_x_m, local.local_z_m);
  }

  function rangeEntry(club: Club) {
    const entry: Record<string, number> = {};
    const keys = [
      "typical_carry_yd",
      "typical_total_yd",
      "max_carry_yd",
      "max_total_yd",
      "carry_std_yd",
      "lateral_std_yd",
      "mishit_probability",
    ] as const;
    for (const key of keys) {
      const value = club[key];
      if (typeof value === "number") entry[key] =
        key === "carry_std_yd" || key === "lateral_std_yd" ? value * dispersion : value;
    }
    return entry;
  }

  function clubRangeBag() {
    const bag: Record<string, Record<string, number>> = {};
    for (const club of clubsForLab) bag[club.id] = rangeEntry(club);
    return bag;
  }

  async function recommendStrategy(origin?: { easting: number; northing: number }) {
    const easting = origin?.easting ?? startPoint?.easting;
    const northing = origin?.northing ?? startPoint?.northing;
    if (easting == null || northing == null || !playServerOk) return;
    const aim = pinSample
      ? (Math.atan2(-(pinSample.northing - northing), pinSample.easting - easting) * 180) / Math.PI
      : (aimDeg ?? 0);
    const signal = armRequest();
    setBusyAction("cloud");
    setFireShotError(null);
    setCaddieNotice(null);
    setCaddieReview(null);
    setStrategyResult(null);
    try {
      const fetched = await fetchRecommendation({
        easting,
        northing,
        aim,
        hole: typeof selectedHole === "number" ? selectedHole : null,
        signal,
        count: Number(sampleCount) || 200,
      });
      if (signal.aborted) return;
      const result = fetched.result;
      const cloud = fetched.cloud;
      setStrategyResult(result);
      const recommendation = result.recommendation;
      if (!recommendation?.club_id || recommendation.aim_azimuth_deg == null || !cloud) return;
      setClubId(recommendation.club_id);
      setPlayedCloud(cloud);
      setPlayedShot(cloud.highlight ?? null);
      setIsolateRound(true);
      setMapView("simulated");
      setCustomAim(true);
      const distance = recommendation.target_distance_m ?? cloud.carry_m?.p50 ?? 150;
      const rad = (recommendation.aim_azimuth_deg * Math.PI) / 180;
      const aimSample = sampleFromEasting(easting + distance * Math.cos(rad), northing - distance * Math.sin(rad));
      if (aimSample) setAimPoint(aimSample);
    } catch (reason) {
      if (signal.aborted || (reason instanceof DOMException && reason.name === "AbortError")) return;
      setFireShotError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (abortRef.current?.signal === signal) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  async function fetchRecommendation(args: {
    easting: number;
    northing: number;
    aim: number;
    hole: number | null;
    signal: AbortSignal;
    count: number;
  }) {
    const shared = {
      candidate_model: "caddie.v1",
      profile_spread: true,
      easting: args.easting,
      northing: args.northing,
      hole: args.hole,
      player_id: profileId,
      miss: golferMiss,
      model: "ballistic",
      mode: unrestricted ? "unrestricted" : "player",
      wind_speed_m_s: Number(windSpeed) || 0,
      wind_from_deg: Number(windFrom) || 0,
      club_ranges: clubRangeBag(),
    };
    const result = await requestStrategy(
      { ...shared, club_id: clubId || "driver", aim_azimuth_deg: args.aim, count: 16, seed: 7, preference },
      args.signal,
    );
    const recommendation = result.recommendation;
    if (!recommendation?.club_id || recommendation.aim_azimuth_deg == null) return { result, cloud: null };
    const cloud = await requestCloud(
      {
        ...shared,
        club_id: recommendation.club_id,
        aim_azimuth_deg: recommendation.aim_azimuth_deg,
        ...(recommendation.carry_target_yd != null ? { carry_target_yd: recommendation.carry_target_yd } : {}),
        count: args.count,
        seed: Math.floor(Math.random() * 1_000_000_000),
      },
      args.signal,
    );
    return { result, cloud };
  }

  function yardsApart(easting: number, northing: number, otherEasting: number, otherNorthing: number) {
    return metersToYards(Math.hypot(easting - otherEasting, northing - otherNorthing));
  }

  async function playChosenRest(selected: PlayedShot) {
    if (caddieReview != null || busy || !strategyResult?.recommendation) return;
    const outcome = playOutcome(selected);
    const point = outcome.next ?? selected.rest;
    const remaining = pinSample
      ? yardsApart(point.easting, point.northing, pinSample.easting, pinSample.northing)
      : null;
    const steps = [
      ...caddieSteps,
      {
        club: strategyResult.recommendation.club_name || "Shot",
        opening: decision,
        fromLie: ballLie || "unknown",
        carryYd: Math.round(metersToYards(selected.carry_m)),
        resultLie: selected.rest.surface_class,
        remainingYd: remaining == null ? null : Math.round(remaining),
        shot: selected,
        cloud: playedCloud,
      },
    ];
    setCaddieReview(null);
    setCaddieSteps(steps);
    setStrategyResult(null);
    setPlayedShot(selected);
    if (!outcome.next) {
      setCaddieNotice(
        outcome.replay
          ? "Water penalty. Start again from the previous lie."
          : "One stroke penalty. No mapped drop is available on valid terrain.",
      );
      return;
    }
    const next = sampleFromEasting(point.easting, point.northing);
    if (!next) {
      setCaddieNotice("No valid terrain at the next position.");
      return;
    }
    setStartPoint(next);
    setBallLie(point.surface_class);
    setClubTouched(false);
    if (point.surface_class === "green") {
      const putts = remaining != null && remaining <= 6 ? 1 : 2;
      const penalties = steps.reduce((sum, step) => sum + (step.shot ? playOutcome(step.shot).penalty : 0), 0);
      setCaddieNotice(
        `On the green after ${steps.length} swings and ${penalties} penalty strokes. Assumed putts ${putts}. Hole score ${steps.length + penalties + putts}.`,
      );
      return;
    }
    setCustomAim(false);
    if (pinSample) setAimPoint(pinSample);
    await recommendStrategy({ easting: point.easting, northing: point.northing });
  }

  function playHighlightedRest() {
    if (playedShot) void playChosenRest(playedShot);
  }

  function playRestIndex(index: number) {
    if (!loaded || !playedCloud || !playedShot || caddieReview != null) return;
    if (playedCloud.resting_local_x_m[index] == null || playedCloud.resting_local_z_m[index] == null) return;
    void playChosenRest(selectedRest(playedShot, playedCloud, index, loaded.manifest, pinSample));
  }

  async function playRound() {
    if (!loaded || !playServerOk) return;
    const signal = armRequest();
    setBusyAction("cloud");
    setFireShotError(null);
    setRoundHoles([]);
    setPractice(false);
    setCustomAim(false);
    setMapView("simulated");
    setIsolateRound(true);
    const played: RoundHoleResult[] = [];
    try {
      for (let hole = 1; hole <= 18; hole += 1) {
        if (signal.aborted) break;
        applyHoleOverlaySelection(hole, true);
        setRoundStatus(`Hole ${hole}`);
        const pin = pins.find((item) => item.hole === hole && item.easting != null && item.northing != null);
        const attempt = loadStoredTeeShotAttempt(
          hole,
          teeShotForHole(loaded.teeShots, hole, 1),
          loaded.manifest,
          loaded.elevation,
          loaded.mask,
        );
        const par = scorecard?.holes.find((item) => item.hole === hole)?.par ?? null;
        if (attempt.kind !== "ok" || pin?.easting == null || pin.northing == null) {
          played.push({
            hole,
            par,
            shots: [],
            penalties: 0,
            putts: null,
            score: null,
            unfinished: true,
            note: attempt.kind !== "ok" ? attempt.message : "This hole has no pin on a traced green.",
          });
          setRoundHoles([...played]);
          continue;
        }
        let easting = attempt.start.easting;
        let northing = attempt.start.northing;
        let lie = "tee";
        const shots: RoundHoleResult["shots"] = [];
        let penalties = 0;
        let finished = false;
        let putts: number | null = null;
        setStartPoint(attempt.start);
        setBallLie("tee");
        const pinAim = sampleFromEasting(pin.easting, pin.northing);
        if (pinAim) setAimPoint(pinAim);
        for (let swing = 0; swing < 8; swing += 1) {
          if (signal.aborted) return;
          setRoundStatus(`Hole ${hole} · shot ${swing + 1}`);
          const aim = (Math.atan2(-(pin.northing - northing), pin.easting - easting) * 180) / Math.PI;
          const fetched = await fetchRecommendation({ easting, northing, aim, hole, signal, count: 40 });
          if (signal.aborted) return;
          const recommendation = fetched.result.recommendation;
          const cloud = fetched.cloud;
          if (!recommendation || !cloud?.highlight?.rest) break;
          setStrategyResult(fetched.result);
          setPlayedCloud(cloud);
          let actual: PlayedShot = cloud.highlight;
          setClubId(recommendation.club_id || "");
          const useHighlight = Math.random() < golferMiss.execution_rate;
          if (!useHighlight && cloud.resting_local_x_m.length) {
            const index = Math.floor(Math.random() * cloud.resting_local_x_m.length);
            actual = selectedRest(cloud.highlight, cloud, index, loaded.manifest, {
              easting: pin.easting,
              northing: pin.northing,
            });
          }
          setPlayedShot(actual);
          shots.push({
            opening: strategyOpening(hole, fetched.result),
            club: recommendation.club_name || "Shot",
            lie,
            carryYd: Math.round(metersToYards(actual.carry_m)),
            result: actual.rest.surface_class,
            shot: actual,
            cloud,
          });
          setRoundReview(null);
          const { next, replay, penalty } = playOutcome(actual);
          penalties += penalty;
          if (!next && !replay) break;
          if (next) {
            easting = next.easting;
            northing = next.northing;
            lie = next.surface_class;
            const landed = sampleFromEasting(easting, northing);
            if (landed) {
              setStartPoint(landed);
              setBallLie(lie);
            }
            if (lie === "green") {
              putts = yardsApart(easting, northing, pin.easting, pin.northing) <= 6 ? 1 : 2;
              finished = true;
            }
          }
          const row: RoundHoleResult = {
            hole,
            par,
            shots: [...shots],
            penalties,
            putts,
            score: finished && putts != null ? shots.length + penalties + putts : null,
            unfinished: !finished,
          };
          const nextHoles = played.filter((item) => item.hole !== hole);
          nextHoles.push(row);
          nextHoles.sort((a, b) => a.hole - b.hole);
          played.splice(0, played.length, ...nextHoles);
          setRoundHoles(nextHoles.map((item) => ({ ...item, shots: [...item.shots] })));
          if (finished) break;
        }
        if (!finished) {
          const row: RoundHoleResult = {
            hole,
            par,
            shots: [...shots],
            penalties,
            putts,
            score: null,
            unfinished: true,
            note: "Stopped before the green. No score was guessed.",
          };
          const nextHoles = played.filter((item) => item.hole !== hole);
          nextHoles.push(row);
          nextHoles.sort((a, b) => a.hole - b.hole);
          played.splice(0, played.length, ...nextHoles);
          setRoundHoles(nextHoles.map((item) => ({ ...item, shots: [...item.shots] })));
        }
      }
      setRoundStatus(signal.aborted ? "Round canceled." : "Round complete.");
    } catch (reason) {
      if (signal.aborted) return;
      if (reason instanceof DOMException && reason.name === "AbortError") {
        setRoundStatus("Round canceled.");
        return;
      }
      setFireShotError(reason instanceof Error ? reason.message : String(reason));
      setRoundStatus("The round stopped on an error.");
    } finally {
      if (abortRef.current?.signal === signal) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  const finderRequest =
    appMode === "finder" && startPoint && aimDeg != null
      ? {
          ...ballisticBody(200),
          observed_start: startDir || null,
          observed_curve: curve || null,
          strike: strike || null,
          confidence,
          carry_min_yd: carryMin.trim() ? Number(carryMin) : null,
          carry_max_yd: carryMax.trim() ? Number(carryMax) : null,
        }
      : null;
  const finderKey = JSON.stringify([courseId, finderRequest, carryMin, carryMax]);
  const finder = appMode === "finder" ? finderView(finderKey, finderResult) : null;

  // Pins may arrive after a search from a stored tee. Keep its submitted aim
  // until the inputs change or the golfer leaves Finder.
  const keepFinderAim = finder?.keepAim ?? false;
  useEffect(() => {
    if (customAim || !pinSample || keepFinderAim) return;
    setAimPoint(pinSample);
  }, [customAim, pinSample, keepFinderAim]);

  const oncourse = appMode === "oncourse";
  const planning = appMode === "plan";
  const shooting = appMode === "shot";
  const autoShot = planning && planMode === "shot";
  const showPlan = useCallback((scene: PlanScene | null) => {
    setPlan(scene);
    if (!scene) {
      setReplay(null);
      setPovPickBall(false);
      setCameraView((current) => current.mode === "eye" ? { mode: "orbit" } : current);
    }
  }, []);

  function placePlanBall(point: Sample | null, surface?: string) {
    showPlan(null);
    if (!point) {
      setPlanBall(null);
      return;
    }
    // A miss may land on another fairway. Resolve across the whole course.
    const picked = pickSurfacePolygon(featurePolygons, point.xEast, point.zSouth);
    setPlanBall({ point, lie: surface ?? picked?.canonicalClass ?? "unknown", greenHole: picked?.hole });
  }
  // Never draw another hole's zones while a panel remounts or a late reply arrives.
  const { zones: zoneView, optimalZones: shownOptimalZones } = visibleOverlays(view, appMode, selectedHole, {
    zones: zoneScene,
    optimalZones,
  });
  const pickedZone = zoneView?.zones.find((item) => item.id === zoneView.selected);
  const showRoundMarkers = !oncourse && !planning && !shooting && !roundReviewLine && !caddieReviewStep;
  const planStep = planning && plan ? plan.trials[plan.side].shots[plan.index] : null;
  const viewShot = planning
    ? (planStep?.shot ?? null)
    : shooting || oncourse
      ? (shotOverlay?.idealShot ?? shotCloud?.highlight ?? null)
      : finder
        ? null
        : appMode === "shotlab"
          ? drawnShot
          : focusedShot;
  const trial = planning && plan ? plan.trials[plan.side] : null;
  const shotSeed = finish(trial ? trial.shots.at(-1)?.shot : viewShot);
  const greenBall = shotSeed ?? greenBookPoint(shooting ? shotBall : planning ? planBall?.point : startPoint);
  const studio = useCourseStudio({
    manifest, book:practice, hole:selectedHole, online:!!playServerOk && view.screen!=="landing",
    ball:greenBall,
    cup:greenBookPoint(pinSample), replay,
  });
  const shortcuts = mapShortcutsActive(view, profilesOpen || spot != null || practice || studio.focused);
  useEffect(() => {
    if (!loaded || !shortcuts) return;
    function onKeyDown(event: KeyboardEvent) {
      const effect = mapKeyboardEffect(event.key, document.activeElement);
      if (effect.type === "none") return;
      event.preventDefault();
      switch (effect.type) {
        case "resetView":
          resetMapView();
          break;
        case "orbit":
          setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
          setLastAction({ kind: "camera_changed", detail: "orbit" });
          break;
        case "pan":
        case "zoom":
        case "rotate":
          setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
          setOrbitNudge(effect);
          setOrbitNudgeSeq((seq) => seq + 1);
          setLastAction({ kind: "camera_changed", detail: "keyboard" });
          break;
        default:
          break;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loaded, shortcuts]);


  function zoomGreen() {
    if (!studio.bounds) return;
    const {x,z,size}=studio.bounds;
    focusPoints([{x,z},{x:x+size,z:z+size}],1);
    setGreenZoom(true);
    studio.setMenu(false);
  }

  function playReplay(next:Replay) {
    studio.begin();
    setSwitcher(false);
    setReplay(next);
  }
  function playShot(shot:HoleShotResult,club="") {
    playReplay({title:"Single shot",fullHole:false,strokes:[{shot,club,phase:"Shot"}]});
  }
  function exitStudio() {
    setReplay(null);
    studio.close();
  }
  const viewCloud = planning
    ? (plan?.cloud ?? null)
    : shooting
      ? shotCloud
      : finder
        ? finder.layers.holeShotCloud
        : appMode === "shotlab"
          ? drawnCloud
          : focusedCloud;
  const areas = viewCloud?.areas ?? [];
  const [pendingKey, setPendingKey] = useState("");
  const finderKeyRef = useRef(finderKey);
  finderKeyRef.current = finderKey;
  useEffect(() => {
    setFound(null);
    setZone(0);
    setPick((p) => (p === "confirm" ? "start" : p));
  }, [finderKey]);
  useEffect(() => {
    setZone(0);
  }, [viewCloud]);
  useEffect(() => {
    setHover(null);
  }, [viewShot, appMode]);
  function selectArea(i: number) {
    setZone(i);
    const pts = areas[i]?.bands[1]?.points ?? [];
    if (planStep?.phase === "Putt" && plan) {
      const start = planStep.shot.start;
      focusPoints([...pts, plan.pin, { x: start.local_x_m, z: start.local_z_m }], 1.5);
    } else if (planStep?.decision) {
      focusPoints([...pts, planStep.decision.aim, planStep.decision.target]);
    } else focusPoints(pts);
  }

  async function findBall() {
    if (!finderRequest || !playServerOk || busy || rangeError(carryMin, carryMax)) return;
    const signal = armRequest();
    setFinderResult({ key: finderKey });
    setFound(null);
    setPick("browse");
    setZone(0);
    setShowDots(true);
    try {
      const cloud = await requestFind(finderRequest, signal);
      if (!signal.aborted && finderKeyRef.current === finderKey) {
        setFinderResult({ key: finderKey, cloud });
        focusPoints(cloud.areas?.flatMap((a) => a.bands[1].points) ?? []);
      }
    } catch (reason) {
      if (signal.aborted) return;
      setFinderResult({ key: finderKey, error: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  async function confirmBallHere() {
    if (!found || busy || !playServerOk || !finderRequest || !viewCloud || pendingKey) return;
    const current = { key: finderKey, cloud: viewCloud };
    setPendingKey(finderKey);
    try {
      const result = await confirmFind({
        course_id: courseId,
        hole: finderRequest.hole,
        club_id: finderRequest.club_id,
        easting: found.easting,
        northing: found.northing,
        request: finderRequest,
        seed: viewCloud.seed,
        observation: { observed_start: startDir, observed_curve: curve, strike, confidence },
      });
      if (!result.saved) throw new Error("The find was not saved.");
      if (finderKeyRef.current === finderKey) {
        setFound(null);
        setPick("browse");
        setFinderResult({ ...current, note: "Find saved on this computer." });
      }
    } catch (reason) {
      if (finderKeyRef.current === finderKey)
        setFinderResult({ ...current, error: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setPendingKey("");
    }
  }

  function toggleToolbarPov() {
    if (cameraView.mode === "eye") {
      setCameraView({ mode: "orbit" });
      fitHole();
      return;
    }
    if (!loaded || typeof selectedHole !== "number") return;
    if (shotOverlay?.clubs.length) {
      const opt = shotOverlay.clubs.find((c) => c.isOptimal) ?? shotOverlay.clubs[0];
      openFirstPersonPov({
        startX: shotOverlay.start.x,
        startZ: shotOverlay.start.z,
        targetX: opt.aim.x,
        targetZ: opt.aim.z,
        pinX: pinSample?.xEast,
        pinZ: pinSample?.zSouth,
        clubLabel: opt.label,
        aimText: "Aimpoint",
        distanceYd: Math.round(Math.hypot(opt.aim.x - shotOverlay.start.x, opt.aim.z - shotOverlay.start.z) / 0.9144),
      });
      return;
    }
    if (planStep?.shot) {
      const start = planStep.shot.start;
      const aim = planStep.decision?.aim ?? plan?.aims[plan.side]?.target ?? planStep.shot.rest;
      const tx = "x" in aim ? aim.x : aim.local_x_m;
      const tz = "z" in aim ? aim.z : aim.local_z_m;
      openFirstPersonPov({
        startX: start.local_x_m,
        startZ: start.local_z_m,
        targetX: tx,
        targetZ: tz,
        pinX: pinSample?.xEast,
        pinZ: pinSample?.zSouth,
        clubLabel: planStep.club,
        aimText: "Planned aim",
        distanceYd: Math.round(Math.hypot(tx - start.local_x_m, tz - start.local_z_m) / 0.9144),
      });
      return;
    }
    const ballPt = autoShot ? planBall?.point : oncourseBall ?? shotBall ?? startPoint;
    if (ballPt && pinSample) {
      const targetPt = !autoShot && shotTargetMode === "custom" && shotTarget ? shotTarget : pinSample;
      openFirstPersonPov({
        startX: ballPt.xEast,
        startZ: ballPt.zSouth,
        targetX: targetPt.xEast,
        targetZ: targetPt.zSouth,
        pinX: pinSample.xEast,
        pinZ: pinSample.zSouth,
        clubLabel: `Hole ${selectedHole}`,
        aimText: targetPt === pinSample ? "Toward pin" : "Aimpoint",
        distanceYd: Math.round(Math.hypot(targetPt.xEast - ballPt.xEast, targetPt.zSouth - ballPt.zSouth) / 0.9144),
      });
      return;
    }
    if (storedTeeShot) {
      const attempt = loadStoredTeeShotAttempt(
        selectedHole,
        storedTeeShot,
        loaded.manifest,
        loaded.elevation,
        loaded.mask,
      );
      if (attempt.kind === "ok") {
        const tgt = pinSample ?? attempt.aim;
        openFirstPersonPov({
          startX: attempt.start.xEast,
          startZ: attempt.start.zSouth,
          targetX: tgt.xEast,
          targetZ: tgt.zSouth,
          pinX: pinSample?.xEast,
          pinZ: pinSample?.zSouth,
          clubLabel: `Hole ${selectedHole} tee`,
          aimText: pinSample ? "Tee view to pin" : "Tee view",
          distanceYd: Math.round(Math.hypot(tgt.xEast - attempt.start.xEast, tgt.zSouth - attempt.start.zSouth) / 0.9144),
        });
      }
    }
  }

  // Keep First-Person POV snapped to whichever ball/shot is currently selected.
  useEffect(() => {
    if (cameraView.mode !== "eye" || !loaded || typeof selectedHole !== "number") return;
    if (shotOverlay?.clubs.length) {
      const opt = shotOverlay.clubs.find((c) => c.isOptimal) ?? shotOverlay.clubs[0];
      const next = {
        startX: shotOverlay.start.x,
        startZ: shotOverlay.start.z,
        targetX: opt.aim.x,
        targetZ: opt.aim.z,
        pinX: pinSample?.xEast,
        pinZ: pinSample?.zSouth,
        clubLabel: opt.label,
        aimText: "Aimpoint",
        distanceYd: Math.round(Math.hypot(opt.aim.x - shotOverlay.start.x, opt.aim.z - shotOverlay.start.z) / 0.9144),
      };
      if (
        Math.hypot(cameraView.x - next.startX, cameraView.z - next.startZ) > 0.5 ||
        Math.hypot((cameraView.targetX ?? 0) - next.targetX, (cameraView.targetZ ?? 0) - next.targetZ) > 0.5
      ) {
        const groundY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, next.startX, next.startZ);
        const targetY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, next.targetX, next.targetZ);
        const pinY =
          next.pinX != null && next.pinZ != null
            ? localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, next.pinX, next.pinZ)
            : undefined;
        setCameraView((cur) =>
          cur.mode === "eye"
            ? {
                ...cur,
                x: next.startX,
                z: next.startZ,
                groundY,
                aimDegFromEast: (Math.atan2(next.targetZ - next.startZ, next.targetX - next.startX) * 180) / Math.PI,
                targetX: next.targetX,
                targetZ: next.targetZ,
                targetY,
                pinX: next.pinX,
                pinZ: next.pinZ,
                pinY,
                clubLabel: next.clubLabel,
                aimText: next.aimText,
                distanceYd: next.distanceYd,
              }
            : cur,
        );
      }
      return;
    }
    if (planStep?.shot) {
      const start = planStep.shot.start;
      const aim = planStep.decision?.aim ?? plan?.aims[plan.side]?.target ?? planStep.shot.rest;
      const tx = "x" in aim ? aim.x : aim.local_x_m;
      const tz = "z" in aim ? aim.z : aim.local_z_m;
      if (
        Math.hypot(cameraView.x - start.local_x_m, cameraView.z - start.local_z_m) > 0.5 ||
        Math.hypot((cameraView.targetX ?? 0) - tx, (cameraView.targetZ ?? 0) - tz) > 0.5
      ) {
        const groundY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, start.local_x_m, start.local_z_m);
        const targetY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, tx, tz);
        setCameraView((cur) =>
          cur.mode === "eye"
            ? {
                ...cur,
                x: start.local_x_m,
                z: start.local_z_m,
                groundY,
                aimDegFromEast: (Math.atan2(tz - start.local_z_m, tx - start.local_x_m) * 180) / Math.PI,
                targetX: tx,
                targetZ: tz,
                targetY,
                clubLabel: planStep.club,
                aimText: "Planned aim",
                distanceYd: Math.round(Math.hypot(tx - start.local_x_m, tz - start.local_z_m) / 0.9144),
              }
            : cur,
        );
      }
    }
  }, [cameraView.mode, shotOverlay, planStep, loaded, selectedHole, pinSample]);

  function openFirstPersonPov(opts: {
    startX: number;
    startZ: number;
    targetX: number;
    targetZ: number;
    pinX?: number;
    pinZ?: number;
    clubLabel: string;
    aimText: string;
    distanceYd: number;
  }) {
    if (!loaded) return;
    const groundY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, opts.startX, opts.startZ);
    const targetY = localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, opts.targetX, opts.targetZ);
    const pinY =
      opts.pinX != null && opts.pinZ != null
        ? localGroundYOffset(loaded.manifest, loaded.elevation, loaded.mask, opts.pinX, opts.pinZ)
        : undefined;
    const aimDeg = (Math.atan2(opts.targetZ - opts.startZ, opts.targetX - opts.startX) * 180) / Math.PI;
    if (window.innerWidth <= 800) setDrawerCollapsed(true);
    setCameraView({
      mode: "eye",
      x: opts.startX,
      z: opts.startZ,
      groundY,
      aimDegFromEast: aimDeg,
      targetX: opts.targetX,
      targetZ: opts.targetZ,
      targetY,
      pinX: opts.pinX,
      pinZ: opts.pinZ,
      pinY,
      clubLabel: opts.clubLabel,
      aimText: opts.aimText,
      distanceYd: opts.distanceYd,
      snapSeq: Date.now(),
    });
  }

  function showIsometric() {
    const bounds = orbitHoleBounds;
    setTopDown(false);
    setCameraView({
      mode: "isometric",
      x: bounds ? (bounds.minX + bounds.maxX) / 2 : (startPoint?.xEast ?? 0),
      z: bounds ? (bounds.minZ + bounds.maxZ) / 2 : (startPoint?.zSouth ?? 0),
    });
    setLastAction({ kind: "camera_changed", detail: "orbit" });
  }

  function showBehindBall() {
    if (!loaded || !startPoint || aimDeg == null) return;
    const groundY = localGroundYOffset(
      loaded.manifest,
      loaded.elevation,
      loaded.mask,
      startPoint.xEast,
      startPoint.zSouth,
    );
    setCameraView({
      mode: "eye",
      x: startPoint.xEast,
      z: startPoint.zSouth,
      groundY,
      aimDegFromEast: aimDeg,
    });
    setLastAction({ kind: "camera_changed", detail: "eye" });
  }

  async function fire() {
    if (shouldIgnoreFireShotClick(roundActionState)) {
      if (!playServerOk) {
        setFireShotError(playServerOfflineMessage(courseId));
        setLastAction({ kind: "server_unavailable" });
      }
      return;
    }
    const signal = armRequest();
    setBusyAction("fire");
    setFireShotError(null);
    try {
      const shot = await recordShot(shotBody());
      if (signal.aborted) return;
      setPlayedShot(shot);
      setIsolateRound(true);
      setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
      setLastAction({ kind: "fired" });
      const round = await loadRound();
      if (!signal.aborted) setRoundShots(round.shots || []);
    } catch (reason) {
      if (!signal.aborted) setFireShotError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!signal.aborted) stopRequest();
    }
  }

  const golferFields = (
    <GolferFields
      clubs={clubsForLab}
      clubId={editClubId}
      onClubId={setEditClubId}
      miss={golferMiss}
      onMiss={setGolferMiss}
      onClub={(id, key, value) => {
        setPlayerClubs((clubs) =>
          clubs.map((club) => (club.id === id ? { ...club, [key]: value, source: "entered_in_viewer" } : club)),
        );
      }}
      onSave={() => {
        if (!playServerOk) return;
        void savePlayerRanges(playerClubs, golferMiss, profileId)
          .then((payload) => {
            if (activeProfile.current !== profileId) return;
            setPlayerClubs(payload.clubs || playerClubs);
            if (payload.miss)
              setGolferMiss({
                lateral_bias_yd: payload.miss.lateral_bias_yd || 0,
                distance_bias_yd: payload.miss.distance_bias_yd || 0,
                execution_rate: payload.miss.execution_rate ?? 0.7,
              });
            setRangeNote("Golfer saved.");
          })
          .catch((reason) => setRangeNote(reason instanceof Error ? reason.message : String(reason)));
      }}
      busy={busy}
      note={rangeNote}
    />
  );

  const landingNote =
    (appMode === "caddie" || appMode === "rounds") && focusedShot
      ? `${caddieReviewStep?.club || roundReviewLine?.club || strategyResult?.recommendation?.club_name || "Shot"} · ${Math.round(metersToYards(focusedShot.carry_m))} yd · ${
          pinSample
            ? Math.round(
                yardsApart(focusedShot.rest.easting, focusedShot.rest.northing, pinSample.easting, pinSample.northing),
              )
            : "—"
        } yd to the pin`
      : null;

  function loadDraftCourse() {
    const next = draft.trim();
    if (!next) return;
    const url = new URL(window.location.href);
    url.searchParams.set("course", next);
    window.location.assign(url);
  }

  function placeShotOnTee() {
    if (!loaded || typeof selectedHole !== "number") return;
    const attempt = loadStoredTeeShotAttempt(
      selectedHole,
      teeShotForHole(loaded.teeShots, selectedHole, 1),
      loaded.manifest,
      loaded.elevation,
      loaded.mask,
    );
    if (attempt.kind === "ok") {
      setShotBall(attempt.start);
      setShotPickMode("ball");
    }
  }

  function go(action: ViewAction) {
    const next = changeView(view, appMode, action);
    if (!next) return;
    resetTools(next.mode);
    setView(next.view);
    if (next.openDrawer) setDrawerCollapsed(false);
    if (next.fromTee) placeShotOnTee();
  }

  function changeMode(mode: AppMode) {
    go({ type: "tool", mode });
  }

  function resetTools(mode: AppMode) {
    setGreenZoom(false);
    setPractice(false);
    if (appMode === "rounds" && busy) setRoundStatus("Round canceled.");
    setZone(0);
    setShowDots(true);
    setFound(null);
    setStrategyResult(null);
    setRoundReview(null);
    setCaddieReview(null);
    setPlayedShot(null);
    setPlayedCloud(null);
    stopRequest();
    setMovePin(false);
    setPlan(null);
    setPlanBall(null);
    setReplay(null);
    setPlanMode("compare");
    setShotOverlay(null);
    setShotCloud(null);
    setOptimalZones(null);
    setZoneScene(null);
    setSpotOpen(false);
    setSwitcher(false);
    setAppMode(mode);
    setPick(mode === "finder" ? "browse" : "start");
    fitHole();
  }

  function toggleDeveloper() {
    // Legacy modes are developer tools, so hiding the tools leaves them too.
    if (developerMode && !planning && !shooting) changeMode("plan");
    setDeveloperMode(!developerMode);
  }

  const conditions: CaddieControlsProps = {
    // Top bar already owns the profile and scorecard tee pickers.
    players: [], tees: [],
    value: { playerId: profileId, teeId: teeSetId, wind: windSpeed, windFrom, dispersion, risk: preference },
    onChange(patch) {
      if (patch.wind != null) setWindSpeed(patch.wind);
      if (patch.windFrom != null) setWindFrom(patch.windFrom);
      if (patch.risk) setPreference(patch.risk);
      if (patch.dispersion != null) setDispersion(patch.dispersion);
    },
  };
  const contextKey = JSON.stringify([courseId, profileId, teeSetId, pins, playServerOk]);
  const onLanding = view.screen === "landing";
  const inTools = view.screen === "tools";
  const notice = (
    <>
      {playServerOk && savedError && (
        <div className="server-note" role="alert">
          Saved plans unavailable. <button type="button" onClick={() => setSavedRetry(n => n + 1)}>Retry plans</button>
        </div>
      )}
      {healthError && (
        <div className="server-note" role="alert">
          {healthError} <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </div>
      )}
      {error && (
        <p className="server-note" role="alert">
          {error}
        </p>
      )}
    </>
  );
  // Frame around the panels, so a hole does not sit behind the briefing or an open drawer.
  const framedBounds =
    orbitHoleBounds && topDown
      ? frameBounds(
          orbitHoleBounds,
          window.innerWidth,
          window.innerHeight,
          mapInsets(window.innerWidth, window.innerHeight, {
            view,
            drawer: !drawerCollapsed,
            developer: developerMode,
          }),
        )
      : orbitHoleBounds;

  return (
    <div
      className={`${appLayoutClassName(inTools && drawerCollapsed)}${developerMode ? " app--dev" : ""}${onLanding ? " app--landing" : ""}${studio.focused ? " cs-focused" : ""}`}
    >
      <TopBar
        courseName={manifest?.course_name || courseId}
        holeLabel={holeLabel}
        teeSetId={teeSetId}
        teeSets={
          scorecard?.tee_sets?.length
            ? scorecard.tee_sets
            : [
                { id: "double_diamond", name: "Double Diamond" },
                { id: "diamond", name: "Diamond" },
                { id: "fazio", name: "Fazio" },
                { id: "square", name: "Square" },
                { id: "circle", name: "Circle - Ladies" },
              ]
        }
        onTeeSet={setTeeSetId}
        onHome={() => go({ type: "home" })}
        mode={inTools ? appMode : null}
        onMode={changeMode}
        playerName={playerName}
        driverCarryYd={playerClubs.find((c) => c.id === "driver")?.typical_carry_yd ?? null}
        onOpenProfiles={() => setProfilesOpen(true)}
        status={busy ? "busy" : playServerOk == null ? "checking" : playServerOk ? "online" : "offline"}
        developer={developerMode}
        onDeveloper={toggleDeveloper}
      />
      <ProfilesModal
        open={profilesOpen}
        activeId={profileId}
        onClose={() => setProfilesOpen(false)}
        onSelect={(profile: FullProfile) => {
          activeProfile.current = profile.id;
          setProfileId(profile.id);
          if (!profile.miss) setGolferMiss({ lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 });
          setPlayerName(profile.name);
          setPlayerClubs(profile.clubs || []);
          if (profile.miss) {
            setGolferMiss({
              lateral_bias_yd: profile.miss.lateral_bias_yd ?? 0,
              distance_bias_yd: profile.miss.distance_bias_yd ?? 0,
              execution_rate: profile.miss.execution_rate ?? 0.7,
            });
          }
          setPlan(null);
          setShotOverlay(null);
          setShotCloud(null);
        }}
      />
      {spot && <SpotView open briefing={spot} onClose={() => setSpotOpen(false)} />}
      {onLanding ? (
        <LandingView
          scorecard={scorecard}
          manifest={manifest ?? null}
          teeSetId={teeSetId}
          mappedHoles={loaded ? mappedHoles : null}
          savedStrategies={savedStrategies}
          playerId={profileId}
          playerName={playerName}
          notice={notice}
          onPlayHole={() => go({ type: "play" })}
          onPlanHole={() => go({ type: "tool", mode: "plan" })}
          onSimulateShot={() => go({ type: "tool", mode: "shot" })}
          onOpenProfile={() => setProfilesOpen(true)}
        />
      ) : (
        <HoleRail
          holes={railHoles}
          teeSetId={teeSetId}
          selected={selectedHole === "all" ? 1 : selectedHole}
          mapped={mappedHoles}
          onSelect={(hole) => applyHoleOverlaySelection(hole)}
        />
      )}
      {view.screen === "briefing" && (
        <div className="shell-dock shell-dock--briefing">
          <HoleBriefing
            controls={conditions}
            onDecision={setBriefingChoice}
            courseId={courseId}
            hole={view.hole}
            holes={scorecard?.holes ?? NO_HOLES}
            teeSet={scorecard?.tee_sets?.find((tee) => tee.id === teeSetId) ?? null}
            mappedHoles={loaded ? mappedHoles : null}
            savedStrategies={savedStrategies}
            online={playServerOk}
            playerId={profileId}
            clubs={playerClubs}
            miss={golferMiss}
            wind={windSpeed}
            windFrom={windFrom}
            pin={
              pinRecord?.easting != null && pinRecord.northing != null
                ? { easting: pinRecord.easting, northing: pinRecord.northing }
                : null
            }
            pinLocal={pinSample ? { x: pinSample.xEast, z: pinSample.zSouth } : null}
            notice={notice}
            onSelectHole={(hole) => applyHoleOverlaySelection(hole)}
            onFocusStep={(points) => focusPoints(points)}
            onZones={setZoneScene}
            onOptimalZones={setOptimalZones}
            onOpenPlanner={() => go({ type: "tool", mode: "plan" })}
            onOpenSimulator={() => go({ type: "tool", mode: "shot" })}
            onOpenSpotView={() => setSpotOpen(true)}
            onBriefing={setBriefing}
            onClose={() => go({ type: "home" })}
          />
        </div>
      )}
      {inTools && (
      <div className="shell-dock">
      <ShellDrawer
        id="mode-drawer-body"
        className="mode-drawer"
        name="Tools"
        title={APP_MODES.find((item) => item.id === appMode)?.label ?? "Tools"}
        collapsed={drawerCollapsed}
        onToggle={() => setDrawerCollapsed(togglePanelCollapsed(drawerCollapsed))}
        bodyClassName="mode-column"
        notice={notice}
      >
        {typeof selectedHole === "number" && (planning || shooting || appMode === "rounds" || appMode === "caddie" || appMode === "shotlab") &&
          <>
          <GreenLink s={studio} disabled={busy} book={practice} toggleBook={()=>{setPractice(true);zoomGreen()}}/>
          {practice && studio.grid && !replay && <GreenExplorer courseId={courseId} hole={selectedHole}
            key={JSON.stringify([selectedHole,greenBall,greenBookPoint(pinSample)])}
            linked={{grid:studio.grid,points:studio.points,speed:studio.options.stimp,read:studio.read,readError:studio.readError,retry:studio.retry}}
            onPreview={studio.preview}
            initialBall={greenBall}
            initialCup={greenBookPoint(pinSample)} onClose={() => {setPractice(false);fitHole()}}/>
          }</>}
        {(planning || shooting || appMode === "rounds" || appMode === "caddie") && <CaddieControls {...conditions}/>}
        {decision && <CaddieMap opening={decision} clubs={playerClubs} onFocus={focusPoints} onSelect={setAlternative}/>}
        {previewingAlternative && <small>Alternative preview. Return to the recommendation to play its simulated rest.</small>}
        {oncourse &&
          (typeof selectedHole === "number" && playerClubs.length ? (
            <OnCoursePanel
              hole={selectedHole}
              par={selectedScorecard?.par || null}
              totalHoles={scorecard?.holes?.length || 18}
              playerId={profileId}
              playerName={playerName}
              clubs={playerClubs}
              ranges={clubRangeBag()}
              miss={golferMiss}
              wind={windSpeed}
              windFrom={windFrom}
              onWind={setWindSpeed}
              onWindFrom={setWindFrom}
              greenStimp={oncourseStimp}
              onGreenStimp={(v) => {
                setOncourseStimp(v);
                studio.update({ stimp: v });
              }}
              online={!!playServerOk}
              mapBall={oncourseBall}
              mapEnd={oncourseEnd}
              pickMode={oncoursePickMode}
              onPickMode={setOncoursePickMode}
              onSelectHole={(h) => applyHoleOverlaySelection(h)}
              onOverlay={setShotOverlay}
              onOptimalZones={setOptimalZones}
              onReplay={playShot}
              onPov={openFirstPersonPov}
              onOpenGreen={() => {
                if (studio.grid) studio.openGreen();
                else {
                  setPractice(true);
                  zoomGreen();
                }
              }}
              onClearMapPoints={() => {
                setOncourseBall(null);
                setOncourseEnd(null);
                setOncoursePickMode("ball");
              }}
              onProfileUpdated={() => {
                fetch(`/api/profiles/${encodeURIComponent(profileId)}`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((p: FullProfile | null) => {
                    if (!p || p.id !== activeProfile.current) return;
                    setPlayerName(p.name);
                    setPlayerClubs(p.clubs || []);
                    if (p.miss) {
                      setGolferMiss({
                        lateral_bias_yd: p.miss.lateral_bias_yd ?? 0,
                        distance_bias_yd: p.miss.distance_bias_yd ?? 0,
                        execution_rate: p.miss.execution_rate ?? 0.7,
                      });
                    }
                  })
                  .catch(() => {});
              }}
            />
          ) : (
            <p>Choose a mapped hole and connect its shot server to use Caddie.</p>
          ))}
        {planning &&
          (typeof selectedHole === "number" && playerClubs.length ? (
            <HolePlannerPanel
              mode={planMode}
              onMode={(mode) => {
                setPractice(false);
                setOptimalZones(null);
                setZoneScene(null);
                placePlanBall(null);
                setPlanMode(mode);
              }}
              ball={planBall}
              pin={pinSample}
              golfer={golferFields}
              onBall={(position) => {
                const point = position && sampleFromEasting(position.easting, position.northing);
                placePlanBall(point, position?.surface_class);
              }}
              onReplay={playReplay}
              key={contextKey}
              courseId={courseId}
              preference={preference}
              miss={golferMiss}
              ranges={clubRangeBag()}
              dispersion={dispersion}
              onFocus={focusPoints}
              hole={selectedHole}
              par={selectedScorecard?.par || null}
              playerId={profileId}
              playerName={playerName}
              clubs={playerClubs}
              wind={windSpeed}
              windFrom={windFrom}
              online={!!playServerOk}
              onSelectHole={(h) => applyHoleOverlaySelection(h)}
              onScene={showPlan}
              onOptimalZones={setOptimalZones}
              onFit={fitHole}
              savedStrategies={savedStrategies}
              onSavedChange={(reply) => {
                if (!matchesPlayer(reply, courseId, activeProfile.current)) return;
                saveRevision.current++;
                setSavedError(false);
                setSavedStrategies(reply);
              }}
            />
          ) : (
            <p>Choose a mapped hole and connect its shot server to plan holes.</p>
          ))}
        {shooting &&
          (typeof selectedHole === "number" && playerClubs.length ? (
            <ShotSimulatorPanel
              onReplay={playShot}
              onPov={openFirstPersonPov}
              preview={shotCloud?.highlight}
              key={contextKey}
              hole={selectedHole}
              par={selectedScorecard?.par || null}
              playerId={profileId}
              playerName={playerName}
              clubs={playerClubs}
              ball={shotBall}
              target={shotTargetMode === "pin" ? pinSample : shotTarget}
              targetMode={shotTargetMode}
              pickMode={shotPickMode}
              onPickMode={setShotPickMode}
              onTargetMode={setShotTargetMode}
              onUseTee={placeShotOnTee}
              onClearBall={() => {
                setShotBall(null);
                setShotOverlay(null);
                setShotCloud(null);
              }}
              wind={windSpeed}
              windFrom={windFrom}
              courseId={courseId}
              ranges={clubRangeBag()}
              miss={golferMiss}
              preference={preference}
              online={!!playServerOk}
              onOverlay={setShotOverlay}
              onOptimalZones={setOptimalZones}
              onPreviewCloud={setShotCloud}
            />
          ) : (
            <p>Choose a mapped hole and connect its shot server to simulate shots.</p>
          ))}
        {appMode === "explore" && (
          <ExplorePanel
            topDown={topDown}
            onTopDown={() => {
              setTopDown((value) => !value);
              setCameraView({ mode: "orbit" });
              setOrbitFrameSeq((seq) => seq + 1);
            }}
            onIsometric={showIsometric}
            onFitHole={() => applyHoleOverlaySelection(typeof selectedHole === "number" ? selectedHole : 1)}
            onFitCourse={resetMapView}
            onFlyover={() => {
              if (!startPoint || !aimPoint) {
                resetMapView();
                return;
              }
              setCameraView({
                mode: "replay",
                points: [
                  { x: startPoint.xEast, y: 50, z: startPoint.zSouth },
                  { x: (startPoint.xEast + aimPoint.xEast) / 2, y: 90, z: (startPoint.zSouth + aimPoint.zSouth) / 2 },
                  { x: aimPoint.xEast, y: 35, z: aimPoint.zSouth },
                ],
              });
            }}
            overlayOpacity={overlayOpacity}
            onOverlayOpacity={setOverlayOpacity}
            layer={layer}
            onLayer={() => setLayer((value) => (value === "ortho" ? "hillshade" : "ortho"))}
            incomplete={incompleteNote}
          />
        )}
        {appMode === "shotlab" && (
          <ShotLabPanel
            clubs={clubsForLab}
            clubId={clubId || clubsForLab[0]?.id || ""}
            onClub={(id) => {
              setClubTouched(true);
              setClubId(id);
            }}
            start={startPoint}
            aim={aimPoint}
            distanceM={distanceM}
            busy={busy}
            serverOnline={playServerOk === true}
            onUseTee={useStoredTeeShotForRound}
            onSimulate={() => void simulateBallistic()}
            onCancel={stopRequest}
            onReplay={() => {
              if (!loaded || !playedShot) return;
              playShot(playedShot);
            }}
            onBehind={showBehindBall}
            onIsometric={showIsometric}
            onTopDown={() => {
              setTopDown((value) => !value);
              setCameraView({ mode: "orbit" });
              setOrbitFrameSeq((seq) => seq + 1);
            }}
            onFitHole={() => applyHoleOverlaySelection(typeof selectedHole === "number" ? selectedHole : 1)}
            onFitCourse={resetMapView}
            topDown={topDown}
            sampleCount={sampleCount}
            onSampleCount={setSampleCount}
            advanced={advancedOpen}
            onAdvanced={() => setAdvancedOpen((value) => !value)}
            unrestricted={unrestricted}
            onUnrestricted={setUnrestricted}
            windSpeed={windSpeed}
            onWindSpeed={setWindSpeed}
            windFrom={windFrom}
            onWindFrom={setWindFrom}
            overlayOpacity={overlayOpacity}
            onOverlayOpacity={setOverlayOpacity}
            exaggeration={exaggeration}
            onExaggeration={setExaggeration}
            onCompare={() => {
              if (!playedShot) return;
              const club = clubsForLab.find((item) => item.id === clubId);
              setComparisons((items) => [...items, { label: club?.name || "Shot", shot: playedShot }].slice(-3));
            }}
            error={fireShotError || cloudError}
            mapView={mapView}
            onMapView={setMapView}
            storedShots={storedShotsOnHole.map((entry) => ({ shot: entry.shot, club: "" }))}
            storedShot={storedTeeShot?.shot ?? storedShotNumber}
            onStoredShot={setStoredShotNumber}
            onRange={(id, key, value) => {
              setPlayerClubs((clubs) =>
                clubs.map((club) => (club.id === id ? { ...club, [key]: value, source: "entered_in_viewer" } : club)),
              );
              setRangeNote(null);
            }}
            onSaveRanges={() => {
              if (!playServerOk) return;
              void savePlayerRanges(playerClubs, undefined, profileId)
                .then(() => setRangeNote("Ranges saved for this player."))
                .catch((reason) => setRangeNote(reason instanceof Error ? reason.message : String(reason)));
            }}
            rangeNote={rangeNote}
            lie={ballLie}
            customAim={customAim}
            movePin={movePin}
            onAimPin={() => {
              setCustomAim(false);
              setMovePin(false);
              if (pinSample) setAimPoint(pinSample);
            }}
            onCustomAim={() => {
              setCustomAim(true);
              setMovePin(false);
            }}
            onMovePin={() => playServerOk && setMovePin((value) => !value)}
            onResetPin={() => {
              if (!playServerOk || typeof selectedHole !== "number") return;
              void resetPin(selectedHole)
                .then((payload) => setPins(payload.pins || []))
                .catch((reason) => setFireShotError(reason instanceof Error ? reason.message : String(reason)));
            }}
          />
        )}
        {appMode === "caddie" && (
          <CaddiePanel
            busy={busy}
            serverOnline={playServerOk === true}
            ready={playServerOk === true && startPoint != null}
            canTake={
              !previewingAlternative && playedShot?.rest != null &&
              caddieNotice == null &&
              caddieReview == null &&
              !!strategyResult?.recommendation
            }
            onStartTee={() => {
              setCaddieSteps([]);
              setStrategyResult(null);
              setPlayedShot(null);
              setPlayedCloud(null);
              setCaddieNotice(null);
              setCaddieReview(null);
              setCustomAim(false);
              useStoredTeeShotForRound();
              if (pinSample) setAimPoint(pinSample);
            }}
            onRecommend={() => void recommendStrategy()}
            onTake={playHighlightedRest}
            onCancel={stopRequest}
            medianCarryYd={
              playedCloud?.carry_m?.p50 == null ? null : Math.round(metersToYards(playedCloud.carry_m.p50))
            }
            result={decision ? null : strategyResult}
            steps={caddieSteps}
            notice={caddieNotice}
            error={fireShotError}
            golfer={golferFields}
            selectedStep={caddieReview}
            onSelectStep={(index) => {
              setCaddieReview(index);
              setMapView("simulated");
              setIsolateRound(true);
            }}
          />
        )}
        {appMode === "rounds" && (
          <RoundSimulatorPanel
            busy={busy}
            serverOnline={playServerOk === true}
            status={roundStatus}
            holes={roundHoles}
            onPlay={() => void playRound()}
            onScore={(hole, putts) => setRoundHoles(rows => rows.map(row => row.hole === hole ? scorePutts(row, putts) : row))}
            onCancel={() => { stopRequest(); setRoundStatus("Round canceled."); }}
            onSelectShot={(hole, index) => {
              setPractice(false);
              if (selectedHole !== hole) applyHoleOverlaySelection(hole);
              setRoundReview({ hole, index });
              setMapView("simulated");
              setIsolateRound(true);
            }}
            selected={roundReview}
            error={fireShotError}
            golfer={golferFields}
          />
        )}
        {finder && (
          <FinderPanel
            tools={{
              clubs: clubsForLab,
              club: clubId,
              onClub: (id) => {
                setClubTouched(true);
                setClubId(id);
              },
              lie: startPoint ? (ballLie ?? "unknown") : "No ball",
              aim: aimDeg,
              distance: distanceM,
              pick,
              onPick: (v) => {
                setPick(v);
                setFound(null);
                if (v !== "confirm") fitHole();
              },
              onTee: () => {
                setPick("start");
                setCustomAim(false);
                useStoredTeeShotForRound();
                fitHole();
              },
              onPin: () => {
                setCustomAim(false);
                setAimPoint(pinSample);
                setPick("start");
              },
              online: !!playServerOk,
              canSave: !!found && !pendingKey,
              active: zone,
              onArea: selectArea,
            }}
            startDir={startDir}
            curve={curve}
            strike={strike}
            confidence={confidence}
            carryMin={carryMin}
            carryMax={carryMax}
            onStartDir={setStartDir}
            onCurve={setCurve}
            onStrike={setStrike}
            onConfidence={setConfidence}
            onCarryMin={setCarryMin}
            onCarryMax={setCarryMax}
            busy={busy || !!pendingKey}
            ready={playServerOk === true && finderRequest != null}
            onFind={() => void findBall()}
            onConfirm={() => void confirmBallHere()}
            note={finder.note}
            cloud={finder.layers.holeShotCloud}
            error={finder.error}
          />
        )}
        {!finder && !planning && !shooting && viewCloud && viewCloud.surface_mix && (
          <section className="section">
            <h3>Shot outcomes · {viewCloud.trajectory_count_completed} draws</h3>
            <SurfaceBar counts={viewCloud.surface_mix.counts} />
            <small>Model sample from the selected lie. Unknown means outside classified polygons.</small>
          </section>
        )}
        {viewShot && loaded && <ShotProfile shot={viewShot} grid={loaded} onHover={setHover} />}
      </ShellDrawer>
      {!finder && (
        <ResultsDrawer
          label={
            planStep && plan
              ? `${planStep.decision ? "Shot " : plan.side ? "B" : "A"}${plan.shotNumber ?? plan.index + 1} · ${planStep.phase} · ${planStep.club} from ${planStep.lie}`
              : undefined
          }
          shot={viewShot}
          cloud={viewCloud}
          comparisons={appMode === "shotlab" ? comparisons : []}
          busy={busy}
          collapsed={resultsCollapsed}
          onToggle={() => setResultsCollapsed(togglePanelCollapsed(resultsCollapsed))}
        />
      )}
      </div>
      )}
      {developerMode && (
        <div className="dev-column">
          <DevPanel
            courseId={courseId}
            courseDraft={draft}
            onCourseDraft={setDraft}
            onLoadCourse={loadDraftCourse}
            mode={appMode}
            onMode={changeMode}
            manifest={manifest}
            sample={sample}
            featuresSource={loaded?.featuresSource ?? null}
            modelNote={playedShot?.model || null}
          />
          <aside className={panelAsideClassName(panelCollapsed)}>
            <button
              type="button"
              className="panel-collapse"
              aria-expanded={!panelCollapsed}
              onClick={() => setPanelCollapsed(togglePanelCollapsed(panelCollapsed))}
            >
              {panelCollapsed ? "Controls" : "Hide controls"}
            </button>
            <div className="panel-body">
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
                    <button
                      type="button"
                      onClick={() => {
                        const nextTopDown = !topDown;
                        setLastAction({ kind: "camera_changed", detail: nextTopDown ? "top_down" : "oblique" });
                        setTopDown(nextTopDown);
                        setCameraView({ mode: "orbit" });
                        setOrbitFrameSeq((seq) => seq + 1);
                      }}
                    >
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
                    Playing surfaces: {loaded.featuresSource || "features.geojson"}. The computer map stays on disk.
                    Verified stays false.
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
                  {(loaded.courseShots || loaded.teeShots || loaded.hole1ShotFallback) && (
                    <section className="inspect shot-panel">
                      <h2>{storedTeeShot ? "Stored tee shot" : "Assumed shot"}</h2>
                      <label>
                        Hole
                        <select
                          id="hole-shot-select"
                          value={selectedHole === "all" ? "all" : selectedHole}
                          onChange={(event) => {
                            const raw = event.target.value;
                            applyHoleOverlaySelection(raw === "all" ? "all" : Number(raw));
                          }}
                        >
                          <option value="all">All holes (surface overlay)</option>
                          {HOLE_NUMBERS.map((hole) => (
                            <option key={hole} value={hole}>
                              {hole}
                              {missingHoles.includes(hole)
                                ? loaded.teeShots
                                  ? " (not on hand map)"
                                  : " (no fairway / no shot)"
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      {missingHoles.length > 0 && (
                        <p className="warn">
                          No stored tee shot for hole{missingHoles.length === 1 ? "" : "s"}: {missingHoles.join(", ")}
                          {loaded.teeShots ? " (no stored tee shot)." : " (numbered fairway missing)."}
                        </p>
                      )}
                      {selectedHole !== "all" &&
                        loaded.featuresGeoJson != null &&
                        boundsFromSurfacePolygons(filterSurfacePolygonsForHoleView(featurePolygons, selectedHole)) ==
                          null && (
                          <p className="warn" id="hole-not-on-map">
                            {formatHoleNotOnMapNote(selectedHole)}
                          </p>
                        )}
                      {selectedHole !== "all" &&
                        !activeShot &&
                        (loaded.courseShots != null || loaded.hole1ShotFallback != null) && (
                          <p className="warn">Hole {selectedHole} has no shot path to draw.</p>
                        )}
                      {selectedHole === "all" && (
                        <p className="note">
                          All surface polygons are shown. Pick a single hole to draw an assumed shot.
                        </p>
                      )}
                      {activeShot && (
                        <>
                          <h3>Hole {activeShot.hole}</h3>
                          <p className="warn">{storedTeeShot ? STORED_TEE_SHOT_PANEL_NOTE : SHOT_ASSUMPTION_WARNING}</p>
                          <p className="note">{activeShot.note}</p>
                          <dl>
                            {storedTeeShot && (
                              <>
                                <dt>Tee easting, northing</dt>
                                <dd>
                                  {storedTeeShot.start.easting.toFixed(2)}, {storedTeeShot.start.northing.toFixed(2)} m
                                </dd>
                                <dt>Aim azimuth</dt>
                                <dd>
                                  {activeShot.launch_assumptions.aim_azimuth_deg_from_east.toFixed(1)}° from east
                                  (assumption)
                                </dd>
                              </>
                            )}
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
                    actionState={roundActionState}
                    playServerErrorMessage={playServerErrorMessage}
                    bag={bag}
                    start={startPoint}
                    aim={aimPoint}
                    distanceM={distanceM}
                    aimDeg={aimDeg}
                    clubId={clubId}
                    speed={speed}
                    angle={angle}
                    message={roundMessage}
                    shotError={fireShotError}
                    dropError={dropError}
                    cloudError={cloudError}
                    guideError={guideError}
                    busyAction={busyAction}
                    shot={playedShot}
                    cloud={playedCloud}
                    mix={
                      playedCloud?.surface_mix &&
                      "note" in playedCloud.surface_mix &&
                      "higher_search_uncertainty" in playedCloud.surface_mix
                        ? (playedCloud.surface_mix as SurfaceMix)
                        : null
                    }
                    guide={guide}
                    greenNote={greenNote}
                    greenReadError={greenReadError}
                    bookNote={bookNote}
                    holeBookError={holeBookError}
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
                      if (shouldIgnorePlayFromRestClick(roundActionState) || !playedShot || !loaded) return;
                      if (playedShot.rest.surface_class === "unknown" && !playedShot.drop) {
                        setRoundMessage("No playable drop available.");
                        return;
                      }
                      setBallLie((playedShot.drop ?? playedShot.rest).surface_class);
                      const { start, message } = applyPlayFromRest(playedShot, loaded.manifest);
                      setStartPoint(start);
                      setRoundMessage(message);
                    }}
                    onDrop={() => {
                      if (shouldIgnoreDropClick(roundActionState)) {
                        if (!playServerOk) {
                          const offline = dropServerOfflineOutcome(courseId);
                          setDropError(offline.dropError);
                          setLastAction({ kind: "server_unavailable" });
                        }
                        return;
                      }
                      if (!sample || aimDeg == null) return;
                      setDropError(null);
                      const { body, priorStart } = planDropAttempt(
                        sample,
                        aimDeg,
                        typeof selectedHole === "number" ? selectedHole : null,
                        startPoint,
                      );
                      const signal = armRequest();
                      void recordDrop(body)
                        .then(() => {
                          if (signal.aborted) return;
                          const outcome = dropSucceededOutcome(sample);
                          setStartPoint(outcome.nextStart);
                          setRoundMessage(outcome.successMessage);
                          setLastAction({ kind: "dropped" });
                          return loadRound();
                        })
                        .then((payload) => { if (!signal.aborted && payload) setRoundShots(payload.shots || []); })
                        .catch((reason: unknown) => {
                          if (signal.aborted) return;
                          const outcome = dropFailedOutcome(reason);
                          setDropError(outcome.dropError);
                          setStartPoint(priorStart);
                        })
                        .finally(() => { if (!signal.aborted) stopRequest(); });
                    }}
                    onCloud={() => {
                      if (shouldIgnoreCloudClick(roundActionState)) {
                        if (!playServerOk) {
                          setCloudError(cloudServerOfflineOutcome(courseId).cloudError);
                        }
                        return;
                      }
                      setCloudError(null);
                      const signal = armRequest();
                      setBusyAction("cloud");
                      requestCloud({ ...shotBody(), count: 80 }, signal)
                        .then((cloud) => {
                          if (signal.aborted) return;
                          setPlayedCloud(cloud);
                          setGuide(null);
                          setIsolateRound(true);
                        })
                        .catch((reason: unknown) => !signal.aborted && setCloudError(cloudFailedOutcome(reason).cloudError))
                        .finally(() => {
                          if (!signal.aborted) stopRequest();
                        });
                    }}
                    onGuide={() => {
                      if (shouldIgnoreGuideClick(roundActionState)) {
                        if (!playServerOk) {
                          setGuideError(guideServerOfflineOutcome(courseId).guideError);
                        }
                        return;
                      }
                      setGuideError(null);
                      const signal = armRequest();
                      setBusyAction("guide");
                      requestGuide({ ...shotBody(), count: 8 }, signal)
                        .then((payload) => {
                          if (signal.aborted) return;
                          setGuide(payload);
                          setPlayedCloud(null);
                        })
                        .catch((reason: unknown) => !signal.aborted && setGuideError(guideFailedOutcome(reason).guideError))
                        .finally(() => {
                          if (!signal.aborted) stopRequest();
                        });
                    }}
                    onGreen={() => {
                      if (shouldIgnoreGreenReadClick(roundActionState)) {
                        if (!playServerOk) {
                          setGreenReadError(greenReadServerOfflineOutcome(courseId).greenReadError);
                        }
                        return;
                      }
                      const point = aimPoint || sample;
                      if (!point) return;
                      setGreenReadError(null);
                      const signal = armRequest();
                      requestGreen(point.easting, point.northing, signal)
                        .then((payload) => {
                          if (!signal.aborted) setGreenNote(formatGreenReadNote(payload));
                        })
                        .catch((reason: unknown) => !signal.aborted && setGreenReadError(greenReadFailedOutcome(reason).greenReadError))
                        .finally(() => { if (!signal.aborted) stopRequest(); });
                    }}
                    onBook={() => {
                      if (shouldIgnoreHoleBookClick(roundActionState)) {
                        if (!playServerOk) {
                          setHoleBookError(holeBookServerOfflineOutcome(courseId).holeBookError);
                        }
                        return;
                      }
                      setHoleBookError(null);
                      requestHoleBook(courseId)
                        .then((payload) => {
                          setBookNote(formatHoleBookNote(payload));
                        })
                        .catch((reason: unknown) => {
                          setBookNote(null);
                          setHoleBookError(holeBookFailedOutcome(reason).holeBookError);
                        });
                    }}
                    onClearHole={(hole) => {
                      if (!playServerOk) return;
                      const signal = armRequest();
                      clearHole(hole)
                        .then((payload) => {
                          if (signal.aborted) return;
                          setRoundShots(payload.shots);
                          setPlayedShot(null);
                          setPlayedCloud(null);
                          setReplay(null);
                        })
                        .catch((reason: unknown) =>
                          !signal.aborted && setRoundMessage(reason instanceof Error ? reason.message : String(reason)),
                        ).finally(() => { if (!signal.aborted) stopRequest(); });
                    }}
                    onSelectShot={(index) => {
                      const shot = roundShots[index];
                      if (!shot) return;
                      stopRequest();
                      if (shot.hole && shot.hole !== selectedHole) applyHoleOverlaySelection(shot.hole);
                      setPlayedCloud(null);
                      setMapView("simulated");
                      setPlayedShot(shot);
                      setIsolateRound(true);
                      setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
                    }}
                    onNextTee={() => {
                      if (advanceToTee(playedShot?.next_tee, sampleFromEasting, applyHoleOverlaySelection, setStartPoint)) {
                        setBallLie("tee");
                        setCustomAim(false);
                      } else {
                        setRoundMessage(playedShot?.next_tee?.note || "Next tee terrain unavailable.");
                      }
                    }}
                    cameraModeNote={formatCameraModeNote(cameraView)}
                    lastActionLine={formatRoundLastActionLine(lastAction)}
                    onOrbit={() => {
                      setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
                      setLastAction({ kind: "camera_changed", detail: "orbit" });
                    }}
                    onResetView={resetMapView}
                    onEye={() => {
                      if (shouldIgnoreEyeClick(roundActionState) || !loaded || !startPoint || aimDeg == null) return;
                      const groundY = localGroundYOffset(
                        loaded.manifest,
                        loaded.elevation,
                        loaded.mask,
                        startPoint.xEast,
                        startPoint.zSouth,
                      );
                      setCameraView((view) =>
                        reduceCameraView(view, {
                          type: "eye",
                          x: startPoint.xEast,
                          z: startPoint.zSouth,
                          groundY,
                          aimDegFromEast: aimDeg,
                        }),
                      );
                      setLastAction({ kind: "camera_changed", detail: "eye" });
                    }}
                    onReplay={() => {
                      if (shouldIgnoreReplayClick(roundActionState) || !loaded || !playedShot) return;
                      playShot(playedShot);
                      setLastAction({ kind: "camera_changed", detail: "replay" });
                    }}
                    onUseTeeShot={useStoredTeeShotForRound}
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
                        <p className="note">
                          Slope is the 1 m analysis grid. The exaggeration slider does not change it.
                        </p>
                        <div className="controls">
                          <button
                            type="button"
                            id="set-start"
                            onClick={() => {
                              const result = reduceRoundClickSetStart(
                                { start: startPoint, aim: aimPoint },
                                sample,
                                manifest,
                              );
                              applyRoundClickState(result.state, { outsideGrid: result.outsideGrid });
                            }}
                          >
                            Use click as start
                          </button>
                          <button
                            type="button"
                            id="set-aim"
                            onClick={() => {
                              const result = reduceRoundClickSetAim(
                                { start: startPoint, aim: aimPoint },
                                sample,
                                manifest,
                              );
                              applyRoundClickState(result.state, { outsideGrid: result.outsideGrid });
                            }}
                          >
                            Use click as aim
                          </button>
                        </div>
                        {sample.elevation != null &&
                          meshElevation != null &&
                          Math.abs(sample.elevation - meshElevation) > 0.3 && (
                            <p className="note">
                              The drawn mesh differs from the analysis grid by{" "}
                              {Math.abs(sample.elevation - meshElevation).toFixed(2)} m here. The number above is the
                              analysis grid.
                            </p>
                          )}
                        <Profile manifest={manifest} elevation={loaded.elevation} mask={loaded.mask} sample={sample} />
                      </>
                    )}
                  </section>
                  <p className="note">{manifest.wgs84_transform_note}</p>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
      {/* React 18 has no typed inert prop. The attribute keeps focus off the covered map. */}
      <main className="map-stage" {...(onLanding ? { inert: "" } : {})}>
        {loaded && (
          <div className="map-pane">
            <div className="map-toolbar" role="group" aria-label="Map view">
              <button
                type="button"
                title="Choose hole"
                aria-expanded={switcher}
                aria-controls="map-hole-switcher"
                onClick={() => {studio.setMenu(false);setSwitcher(!switcher)}}
              >
                <span className="sr-only">Choose hole, now </span>#{selectedHole}
                <Icon name="chevron" />
              </button>
              {typeof selectedHole==="number" && <button type="button" aria-expanded={studio.menu}
                aria-pressed={studio.menu} onClick={()=>{
                  setSwitcher(false); studio.setMenu(!studio.menu);
                  if (window.innerWidth<=800 && !drawerCollapsed) {
                    setDrawerCollapsed(true);
                    setOrbitFrameSeq(n=>n+1);
                  }
                }}><Icon name="flag"/> Green</button>}
              {typeof selectedHole==="number" && (
                <button
                  type="button"
                  aria-pressed={cameraView.mode === "eye"}
                  title="First-person eye-level view with aimpoint"
                  onClick={() => {
                    setSwitcher(false);
                    studio.setMenu(false);
                    toggleToolbarPov();
                  }}
                >
                  <Icon name="eye" /> POV
                </button>
              )}
              {!!viewShot?.trajectory?.length && !viewShot.endpointOnly && <MapButton icon="play" label="Replay in 3D"
                onClick={() => planStep && plan?.shotNumber
                  ? playReplay(shotReplay(planStep, plan.shotNumber))
                  : playShot(viewShot, planStep?.club)} />}
              <MapButton icon="fit" label="Fit hole" onClick={fitHole} />
              <MapButton
                icon={topDown ? "cube" : "plan"}
                label={topDown ? "3D view" : "Top down"}
                onClick={() => {
                  setTopDown(!topDown);
                  setCameraView({ mode: "orbit" });
                  setOrbitFrameSeq((n) => n + 1);
                }}
              />
              <MapButton
                icon="layers"
                label={layer === "ortho" ? "Relief" : "Aerial"}
                onClick={() => setLayer(layer === "ortho" ? "hillshade" : "ortho")}
              />
              <button
                type="button"
                title="Terrain height multiplier"
                aria-label={`Terrain height multiplier ${exaggeration}×`}
                onClick={() => {
                  setExaggeration(exaggeration === 1 ? 2 : 1);
                  setOrbitFrameSeq((n) => n + 1);
                }}
              >
                {exaggeration}×
              </button>
              {!!zoneView?.zones.length && (
                <MapButton
                  icon="zones"
                  label="Zoom zones"
                  onClick={() =>
                    focusPoints(zoneView.zones.flatMap((item) => item.polygons.flatMap((part) => part.outer)))
                  }
                />
              )}
              {viewCloud && (
                <MapButton icon="dots" label="Dots" pressed={showDots} onClick={() => setShowDots(!showDots)} />
              )}
            </div>
            <GreenMenu s={studio} zoom={zoomGreen}/>
            {greenZoom && !studio.menu && !studio.focused && !switcher &&
              <div className="map-key"><button onClick={fitHole}>← Full hole</button>
                <button onClick={studio.openGreen} disabled={!studio.grid}>3D putting</button>
              </div>}
            {studio.focused && <StudioControls s={studio} name={loaded.manifest.course_name ?? courseId}
              hole={selectedHole} exit={exitStudio} practice={()=>{studio.openGreen();setReplay(null)}}/>}
            {!studio.focused && cameraView.mode === "eye" && (
              <FirstPersonHud
                eye={cameraView}
                pickBall={povPickBall}
                onTogglePickBall={() => setPovPickBall((v) => !v)}
                onHeight={(meters) =>
                  setCameraView((cur) => (cur.mode === "eye" ? { ...cur, eyeHeightM: meters } : cur))
                }
                onSnap={() =>
                  setCameraView((cur) => (cur.mode === "eye" ? { ...cur, snapSeq: Date.now() } : cur))
                }
                onExit={() => {
                  setPovPickBall(false);
                  setCameraView({ mode: "orbit" });
                  fitHole();
                }}
              />
            )}
            {!greenZoom && zoneView && (
              <div className="map-key zone-key">
                <div>
                  <span>
                    <i /> ✓ Best
                  </span>
                  <span>
                    <i className="avoid" /> ✕ Avoid
                  </span>
                  <span>
                    <i className="unsure" /> ? Low confidence
                  </span>
                </div>
                <small role="status">
                  {pickedZone
                    ? `${zoneStyle(pickedZone).label} ${pickedZone.title} · ${pinDistanceText(pickedZone)} · ${strokesText(pickedZone.deltaStrokes)}`
                    : "Model estimates · tap a zone"}
                </small>
              </div>
            )}
            {!greenZoom && autoShot && !plan && (
              <div className="map-key"><span>{planBall ? "Tap to move the ball" : "Tap the map to place your ball"}</span></div>
            )}
            {!greenZoom && planning && plan && !autoShot && (
              <div className={planStep?.decision ? "map-key auto-tee-key" : "map-key"}>
                {plan.trials.map((t, i) => (
                  <button
                    key={i}
                    style={{ color: planColors[i] }}
                    aria-pressed={plan.side === i}
                    onClick={() => plan.choose(i, 0)}
                  >
                    {plan.trials.length === 1 ? "Tee" : i ? "B" : "A"} · {t.shots[0]?.club ?? "No draw"} · {t.score ?? "—"}
                  </button>
                ))}
              </div>
            )}
            {!greenZoom && finder && !areas.length && (
              <div className="map-key">
                <span>
                  {pick === "aim"
                    ? "Click your target"
                    : startPoint
                      ? "Pick aim or search toward the pin"
                      : "Click the ball or choose Use tee"}
                </span>
              </div>
            )}
            {!greenZoom && finder && areas[zone] && (
              <div className="map-key region-key">
                {areas.length > 1 && (
                  <div>
                    {areas.map((a, i) => (
                      <button
                        key={i}
                        style={{ color: areaColors[i] }}
                        aria-pressed={zone === i}
                        onClick={() => selectArea(i)}
                      >
                        Area {i + 1} · {percent(a.share)}
                      </button>
                    ))}
                  </div>
                )}
                <button title="Zoom to this area" onClick={() => selectArea(zone)}>
                  {areaShares(areas[zone]).map((share, i) => (
                    <span key={i}>
                      <i style={{ borderColor: areaColors[zone] }} />
                      {["Core", "Ring", "Outside"][i]} <b>{percent(share)}</b>
                    </span>
                  ))}
                </button>
                <small>
                  {areas.length > 1 ? "Within area " + (zone + 1) : "Model estimates"} ·{" "}
                  {finder ? "○ start looking here" : "dots show simulated rests"}
                </small>
              </div>
            )}
            {switcher && (
              <MapHoleSwitcher
                polygons={featurePolygons}
                selectedHole={selectedHole}
                onSelectHole={(hole) => applyHoleOverlaySelection(hole)}
              />
            )}
            <button
              type="button"
              className="map-compass"
              id="map-compass"
              ref={compassRef}
              title="Reset to north up"
              aria-label="Map heading. Reset to north up."
              onClick={() => {
                setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
                setNorthResetSeq((seq) => seq + 1);
                setLastAction({ kind: "camera_changed", detail: "north_up" });
              }}
            >
              N
            </button>
            <MapNav
              onNudge={(command) => {
                setCameraView((view) => reduceCameraCommand(view, { type: "orbit" }).view);
                setOrbitNudge(command);
                setOrbitNudgeSeq((seq) => seq + 1);
                setLastAction({ kind: "camera_changed", detail: "keyboard" });
              }}
            />
            <TerrainView
              studio={studio}
              greenZoom={greenZoom}
              manifest={loaded.manifest}
              elevation={loaded.elevation}
              mask={loaded.mask}
              texture={studio.focused || layer === "ortho" ? loaded.ortho : (hillshade ?? loaded.ortho)}
              exaggeration={studio.focused ? 1 : exaggeration}
              topDown={topDown}
              featurePolygons={featurePolygons}
              decisions={{
                decision: view.screen === "briefing" && briefing?.hole === view.hole
                  ? (briefing.opening?.alternatives.find(card => card === briefingChoice) ?? briefing.opening?.card) : activeDecision,
                zones: zoneView,
                optimalZones: shownOptimalZones,
                shotBrowser: shooting || oncourse ? shotOverlay : null,
                plan: planning ? plan : null,
                areas: finder ? areas : [],
                active: zone,
                onArea: autoShot || (finder && pick !== "browse") ? undefined : selectArea,
                cursor: finder && found ? { x: found.xEast, z: found.zSouth } : hover,
                selectedShot: viewShot,
                showDots,
              }}
              holeOverlaySelection={selectedHole}
              {...(oncourse || planning || shooting
                ? { holeShot: null, holeShotCloud: viewCloud, storedTeeShot: null, roundShots: [] }
                : (finder?.layers ?? {
                    holeShot: drawnShot,
                    holeShotCloud: drawnCloud,
                    storedTeeShot: showStored && appMode !== "caddie" && appMode !== "rounds" ? storedTeeShot : null,
                    roundShots: isolateRound ? [] : roundShots,
                  }))}
              reviewShots={holeTraces}
              cameraView={cameraView}
              orbitFrameSeq={orbitFrameSeq}
              northResetSeq={northResetSeq}
              orbitHoleBounds={
                framedBounds?.groundY != null
                  ? { ...framedBounds, groundY: framedBounds.groundY * exaggeration }
                  : framedBounds
              }
              orbitNudgeSeq={orbitNudgeSeq}
              orbitNudge={orbitNudge}
              roundStart={showRoundMarkers ? startPoint : shooting ? shotBall : planBall?.point ?? null}
              roundAim={
                showRoundMarkers
                  ? aimPoint
                  : shooting
                    ? (shotTargetMode === "pin" ? pinSample : shotTarget)
                    : autoShot && planBall && !plan
                      ? pinSample
                      : null
              }
              roundDistanceM={planning || shooting ? null : distanceM}
              overlayOpacity={overlayOpacity}
              compassRef={compassRef}
              pin={planStep?.phase === "Putt" || practice || studio.read ? null : pinSample}
              landingNote={landingNote}
              onPickRest={
                appMode === "caddie" && !previewingAlternative &&
                caddieReview == null &&
                !!strategyResult?.recommendation &&
                !busy &&
                caddieNotice == null
                  ? playRestIndex
                  : undefined
              }
              povPickBall={povPickBall}
              onSample={(next, mesh, surface) => {
                if (cameraView.mode === "eye" && !povPickBall) return;
                if (cameraView.mode === "eye" && povPickBall) {
                  setPovPickBall(false);
                  if (autoShot) {
                    placePlanBall(next);
                  } else if (oncourse) {
                    setOncoursePickMode("ball");
                    setOncourseBall(next);
                  } else if (shooting) {
                    setShotBall(next);
                  } else {
                    setStartPoint(next);
                  }
                  return;
                }
                setSample(next);
                setMeshElevation(mesh);
                setSurfacePick(surface);
                if (greenZoom && !practice && shooting) setGreenZoom(false);
                if (practice || (appMode === "rounds" && busy) || !mapClicksEdit(view)) {
                  // A briefing tap can pick a zone. It never places a ball or changes a plan.
                  const hit = zoneView && zoneAt(zoneView.zones, next.xEast, next.zSouth);
                  if (hit) zoneView.choose(hit.id);
                  return;
                }
                if (oncourse) {
                  if (oncoursePickMode === "end") {
                    setOncourseEnd(next);
                  } else {
                    setOncourseBall(next);
                  }
                  return;
                }
                if (shooting) {
                  if (shotPickMode === "target" && shotTargetMode === "custom") {
                    setShotTarget(next);
                  } else {
                    setShotBall(next);
                  }
                  return;
                }
                if (autoShot) {
                  placePlanBall(next);
                  return;
                }
                if (planning || roundReviewLine || caddieReviewStep) return;
                if (finder) {
                  if (next.elevation == null || (pick === "browse" && viewCloud)) return;
                  if (pick === "confirm") {
                    setFound(next);
                    return;
                  }
                  if (pick === "aim" && startPoint) {
                    setCustomAim(true);
                    setAimPoint(next);
                    return;
                  }
                  setStartPoint(next);
                  setBallLie(surface?.canonicalClass ?? "unknown");
                  if (!customAim) setAimPoint(pinSample);
                  setPick("aim");
                  return;
                }
                if (movePin && playServerOk && typeof selectedHole === "number") {
                  if (surface?.canonicalClass === "green" && surface.hole === selectedHole) {
                    void savePin(selectedHole, next.easting, next.northing)
                      .then((payload) => {
                        setPins(payload.pins || []);
                        setMovePin(false);
                        setFireShotError(null);
                      })
                      .catch((reason) => setFireShotError(reason instanceof Error ? reason.message : String(reason)));
                  } else {
                    setFireShotError("Place the pin on this hole's green.");
                  }
                  return;
                }
                if (typeof selectedHole === "number" && !customAim && pinSample) {
                  setBallLie(surface?.canonicalClass || null);
                  setClubTouched(false);
                  const { state, outsideGrid } = reduceRoundClickSetStart(
                    { start: startPoint, aim: pinSample },
                    next,
                    loaded.manifest,
                  );
                  applyRoundClickState(state, { outsideGrid });
                  return;
                }
                if (typeof selectedHole === "number" && customAim) {
                  if (startPoint == null) {
                    setBallLie(surface?.canonicalClass || null);
                    setClubTouched(false);
                    const placed = reduceRoundClickSetStart({ start: null, aim: null }, next, loaded.manifest);
                    applyRoundClickState(placed.state, { outsideGrid: placed.outsideGrid });
                    return;
                  }
                  const aimed = reduceRoundClickSetAim({ start: startPoint, aim: aimPoint }, next, loaded.manifest);
                  applyRoundClickState(aimed.state, { outsideGrid: aimed.outsideGrid });
                  return;
                }
                const { state, outsideGrid } = reduceRoundTerrainClick(
                  { start: startPoint, aim: aimPoint },
                  next,
                  loaded.manifest,
                );
                applyRoundClickState(state, { outsideGrid });
              }}
            />
          </div>
        )}
        {!loaded && <div className="stage-message">{error ? "Terrain is not available." : "Loading…"}</div>}
      </main>
    </div>
  );
}

function summarizeFeatures(
  polygons: ReturnType<typeof parseFeatureCollection>,
): { count: number; labels: string } | null {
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
      <p>
        East–west profile on this row. {min.toFixed(1)}–{max.toFixed(1)} m.
      </p>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Elevation cross section">
        <path d={path} fill="none" stroke="#f0d48a" strokeWidth="2" />
        <line x1={mark} x2={mark} y1={8} y2={height - 12} stroke="#f26b5b" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
