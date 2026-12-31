import { matchesPlayer } from "../entry/appView";
import type { Club, GolferMiss } from "../round";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Sample } from "../geo";
import { percent, planColors, surfaceShares, yard } from "../outcomes";
import { requestCloud } from "../round";
import { SurfaceBar } from "../OutcomePanel";
import { SHOT_ASSUMPTION_WARNING, type HoleShotCloud, type HoleShotResult } from "../shot";
import { InfoDisclosure } from "./InfoDisclosure";
import "./panels.css";
import {
  browseClubsApi,
  type BrowsedClub,
  type BrowseClubsResponse,
  type OptimalZonesResponse,
  type ShotBrowserOverlay,
} from "../plannerApi";

type ShotSimTab = "custom" | "browse";

const SURFACE_BADGE_COLORS: Record<string, string> = {
  green: "#d6ff6b",
  fairway: "#5ff28e",
  tee: "#64d8ab",
  rough: "#a5c9a8",
  deep_rough: "#b8a968",
  bunker: "#ffe14a",
  water: "#38a3ff",
  wetland: "#38a3ff",
  wetlands: "#38a3ff",
  cart_path: "#d6d6d6",
  unknown: "#e882e0",
};

function angleLabel(degrees: number) {
  if (!degrees) return "At target";
  return `${Math.abs(degrees).toFixed(1)}° ${degrees > 0 ? "R" : "L"}`;
}

export function ShotSimulatorPanel({
  hole,
  par,
  playerId,
  playerName,
  clubs = [],
  ball,
  target,
  targetMode,
  pickMode,
  onPickMode,
  onTargetMode,
  onUseTee,
  onClearBall,
  wind,
  windFrom,
  courseId,
  ranges,
  miss,
  preference,
  online,
  onOverlay,
  onOptimalZones,
  onPreviewCloud,
  preview,
  onReplay,
  onPov,
}: {
  hole: number;
  par: number | null;
  playerId: string;
  playerName: string;
  clubs?: Club[];
  ball: Sample | null;
  target: Sample | null;
  targetMode: "pin" | "custom";
  pickMode: "ball" | "target";
  onPickMode: (m: "ball" | "target") => void;
  onTargetMode: (m: "pin" | "custom") => void;
  onUseTee: () => void;
  onClearBall: () => void;
  wind: string;
  windFrom: string;
  courseId: string;
  ranges: Record<string, Record<string, number>>;
  miss: GolferMiss;
  preference: string;
  online: boolean;
  onOverlay: (overlay: ShotBrowserOverlay | null) => void;
  onOptimalZones: (zones: OptimalZonesResponse | null) => void;
  preview?: HoleShotResult;
  onReplay: (shot: HoleShotResult, club: string) => void;
  onPov?: (opts: {
    startX: number;
    startZ: number;
    targetX: number;
    targetZ: number;
    clubLabel: string;
    aimText: string;
    distanceYd: number;
  }) => void;
  onPreviewCloud: (cloud: HoleShotCloud | null) => void;
}) {
  const flightClubs = useMemo(
    () => clubs.filter((c) => c.flight !== "not_modeled" && c.typical_carry_yd),
    [clubs],
  );
  const [subTab, setSubTab] = useState<ShotSimTab>("custom");
  const [lieOverride, setLieOverride] = useState("");
  const [aimMode, setAimMode] = useState<"fairway" | "pin">("fairway");
  const [greenStimp, setGreenStimp] = useState("10");

  // Single custom shot controls ("3-wood hit 250 yd right here!")
  const [customClubId, setCustomClubId] = useState(() => flightClubs.find((c) => c.id === "wood3")?.id ?? flightClubs[0]?.id ?? "driver");
  const [customCarryYd, setCustomCarryYd] = useState("");
  const [sampleCount, setSampleCount] = useState("100");
  const [customCloud, setCustomCloud] = useState<(HoleShotCloud & { surface_mix?: { counts: Record<string, number> } }) | null>(null);

  // Browse all clubs state
  const [busy, setBusy] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<BrowseClubsResponse | null>(null);
  const [compareA, setCompareA] = useState<string>("");
  const [compareB, setCompareB] = useState<string>("");
  const [activeClub, setActiveClub] = useState<string>("");
  const [showIdeal, setShowIdeal] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const cloudAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (flightClubs.length && !flightClubs.some((c) => c.id === customClubId)) {
      setCustomClubId(flightClubs.find((c) => c.id === "wood3")?.id ?? flightClubs[0].id);
    }
  }, [flightClubs, customClubId]);

  // Clear stale results when key inputs move.
  useEffect(() => {
    setResult(null);
    setCustomCloud(null);
    onOverlay(null);
    onOptimalZones(null);
    onPreviewCloud(null);
    setError("");
    return () => {
      abortRef.current?.abort();
      cloudAbortRef.current?.abort();
    };
  }, [
    ball?.easting,
    ball?.northing,
    target?.easting,
    target?.northing,
    wind,
    windFrom,
    playerId,
    hole,
    targetMode,
    lieOverride,
    aimMode,
    greenStimp,
    online,
    preference,
    JSON.stringify([ranges, miss]),
  ]);

  // Clear custom cloud when switching club/target distance.
  useEffect(() => {
    if (subTab !== "custom") return;
    setCustomCloud(null);
    onOverlay(null);
    onPreviewCloud(null);
  }, [customClubId, customCarryYd, sampleCount, subTab]);

  // Draw overlay for Compare A, Compare B, and Optimal / Ideal shot.
  useEffect(() => {
    if (subTab !== "browse" || !result) return;
    const clubA = result.clubs.find((c) => c.club_id === compareA);
    const clubB = result.clubs.find((c) => c.club_id === compareB);
    const overlays: ShotBrowserOverlay["clubs"] = [];
    if (clubA) {
      overlays.push({
        label: `A · ${clubA.club_name}`,
        color: planColors[0],
        aim: clubA.aim_point,
        target: clubA.median_target,
        isOptimal: clubA.optimal,
      });
    }
    if (clubB && clubB.club_id !== clubA?.club_id) {
      overlays.push({
        label: `B · ${clubB.club_name}`,
        color: planColors[1],
        aim: clubB.aim_point,
        target: clubB.median_target,
        isOptimal: clubB.optimal,
      });
    }
    if (!overlays.some((o) => o.isOptimal)) {
      overlays.push({
        label: `★ Optimal · ${result.optimal.club_name}`,
        color: planColors[2],
        aim: result.optimal.aim_point,
        target: result.optimal.median_target,
        isOptimal: true,
      });
    }
    onOverlay({
      start: { x: result.start.x, z: result.start.z },
      target: { x: result.target.x, z: result.target.z },
      clubs: overlays,
      idealShot: showIdeal ? result.optimal.ideal_shot : null,
    });
  }, [subTab, result, compareA, compareB, showIdeal, onOverlay]);

  // Load detailed dispersion cloud for whichever club the user selects in Browse mode.
  useEffect(() => {
    if (subTab !== "browse" || !result || !activeClub) return;
    const entry = result.clubs.find((c) => c.club_id === activeClub);
    if (!entry) return;
    cloudAbortRef.current?.abort();
    const ctl = new AbortController();
    cloudAbortRef.current = ctl;
    onPreviewCloud(null);
    setCloudBusy(true);
    requestCloud({ ...entry.request, green_stimp_ft: Number(greenStimp) || 10, count: 80 }, ctl.signal)
      .then((cloud) => {
        if (!ctl.signal.aborted) onPreviewCloud(cloud);
      })
      .catch((reason) => {
        if (!ctl.signal.aborted) setError(String(reason));
      })
      .finally(() => {
        if (ctl === cloudAbortRef.current) setCloudBusy(false);
      });
    return () => ctl.abort();
  }, [subTab, result, activeClub, greenStimp, onPreviewCloud]);

  async function runCustomShot() {
    if (!online || !ball) return;
    if (!target) {
      setError("Aim at the pin or click a custom target point on the map.");
      return;
    }
    const selectedClub = flightClubs.find((c) => c.id === customClubId);
    const maxCarry = selectedClub?.max_carry_yd ?? 350;
    const carryTrim = customCarryYd.trim();
    const carryNum = carryTrim ? Number(carryTrim) : null;
    if (carryNum !== null && (!Number.isFinite(carryNum) || carryNum < 5 || carryNum > maxCarry + 5)) {
      setError(`Target carry for ${selectedClub?.name ?? "this club"} must be 5–${Math.round(maxCarry)} yd.`);
      return;
    }
    cloudAbortRef.current?.abort();
    const ctl = new AbortController();
    cloudAbortRef.current = ctl;
    setCloudBusy(true);
    setError("");
    try {
      const aimAz = (Math.atan2(-(target.northing - ball.northing), target.easting - ball.easting) * 180) / Math.PI;
      const cloud = await requestCloud(
        {
          hole,
          player_id: playerId,
          model: "ballistic",
          easting: ball.easting,
          northing: ball.northing,
          aim_azimuth_deg: aimAz,
          club_id: customClubId,
          club_ranges: ranges[customClubId] ? { club_id: customClubId, ...ranges[customClubId] } : undefined,
          miss,
          profile_spread: true,
          ...(carryNum !== null ? { carry_target_yd: carryNum } : {}),
          ...(lieOverride ? { lie_override: lieOverride } : {}),
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          green_stimp_ft: Number(greenStimp) || 10,
          count: Number(sampleCount) || 100,
          seed: 11,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      setCustomCloud(cloud);
      onPreviewCloud(cloud);
      if (cloud.highlight) {
        onOverlay({
          start: { x: cloud.highlight.start.local_x_m, z: cloud.highlight.start.local_z_m },
          target: { x: target.xEast, z: target.zSouth },
          clubs: [
            {
              label: `${selectedClub?.name ?? customClubId}${carryNum ? ` · ${Math.round(carryNum)} yd` : ""}`,
              color: "#ffe072",
              aim: { x: target.xEast, z: target.zSouth },
              target: { x: cloud.highlight.rest.local_x_m, z: cloud.highlight.rest.local_z_m },
              isOptimal: true,
            },
          ],
          idealShot: cloud.highlight,
        });
      }
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === cloudAbortRef.current) setCloudBusy(false);
    }
  }

  async function runBrowse() {
    if (!online || !ball) return;
    if (targetMode === "custom" && !target) {
      setError("Click the map to place a custom target, or switch Target to Pin.");
      return;
    }
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError("");
    try {
      const data = await browseClubsApi(
        {
          hole,
          player_id: playerId,
          preference,
          club_ranges: ranges,
          miss,
          easting: ball.easting,
          northing: ball.northing,
          ...(targetMode === "custom" && target
            ? { target_easting: target.easting, target_northing: target.northing }
            : {}),
          lie_override: lieOverride || undefined,
          aim_mode: aimMode,
          wind_speed_m_s: Number(wind) || 0,
          wind_from_deg: Number(windFrom) || 0,
          green_stimp_ft: Number(greenStimp) || 10,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      if (!matchesPlayer(data, courseId, playerId) || data.hole !== hole) throw new Error("Shot selection changed. Retry.");
      setResult(data);
      onOptimalZones(data.optimal_zones ?? null);
      const first = data.clubs[0]?.club_id ?? "";
      const second = data.clubs[1]?.club_id ?? first;
      setCompareA(first);
      setCompareB(second);
      setActiveClub(first);
      setShowIdeal(true);
    } catch (err) {
      if (!ctl.signal.aborted) setError(String(err));
    } finally {
      if (ctl === abortRef.current) setBusy(false);
    }
  }

  const distYd =
    ball && target ? yard(Math.hypot(ball.easting - target.easting, ball.northing - target.northing)) : null;

  const entryA = result?.clubs.find((c) => c.club_id === compareA) ?? null;
  const entryB = result?.clubs.find((c) => c.club_id === compareB) ?? null;
  const selectedCustomClub = flightClubs.find((c) => c.id === customClubId);
  const customShares = customCloud?.surface_mix?.counts ? surfaceShares(customCloud.surface_mix.counts) : [];

  function renderRate(val: number | null) {
    return val == null ? "—" : percent(val);
  }

  function renderDist(val: number | null) {
    return val == null ? "—" : `${yard(val)} yd`;
  }

  function renderCompareSlots(club: BrowsedClub) {
    return (
      <div className="club-row__slots">
        <button
          type="button"
          aria-label={`Compare ${club.club_name} as club A`}
          aria-pressed={compareA === club.club_id}
          style={{ borderColor: planColors[0] }}
          onClick={() => setCompareA(club.club_id)}
        >
          A
        </button>
        <button
          type="button"
          aria-label={`Compare ${club.club_name} as club B`}
          aria-pressed={compareB === club.club_id}
          style={{ borderColor: planColors[1] }}
          onClick={() => setCompareB(club.club_id)}
        >
          B
        </button>
      </div>
    );
  }

  const otherClubs = result?.clubs.filter((c) => !c.optimal) ?? [];

  return (
    <section className="mode-panel planner gs-panel">
      <div className="kicker">
        Hole {hole}
        {par ? ` · par ${par}` : ""} · {playerName}
      </div>
      <h2>Shot Simulator</h2>

      {/* Sub-tabs: Single shot lab vs Browse all clubs */}
      <div className="planner-subtabs" role="tablist" aria-label="Shot simulator mode">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "custom"}
          onClick={() => {
            setSubTab("custom");
            setError("");
          }}
        >
          Single shot &amp; dispersion
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "browse"}
          onClick={() => {
            setSubTab("browse");
            setError("");
          }}
        >
          Compare all clubs
        </button>
      </div>

      {/* Step 1: Ball */}
      <div className="gs-step">
        <h3>
          <span className="gs-step__num">1</span> Ball
          <span className="gs-step__state">{ball ? "Placed" : "Not placed"}</span>
        </h3>
        <div className="pick-grid">
          <button type="button" aria-pressed={pickMode === "ball"} onClick={() => onPickMode("ball")}>
            {ball ? "Move ball" : "Pick ball"}
          </button>
          <button type="button" onClick={onUseTee}>
            Use tee
          </button>
          {ball && (
            <button type="button" onClick={onClearBall}>
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Step 2: Aim target */}
      <div className="gs-step">
        <h3>
          <span className="gs-step__num">2</span> Aim target
          <span className="gs-step__state">
            {targetMode === "pin" ? `Hole ${hole} pin` : target ? "Custom point" : "Tap the map"}
          </span>
        </h3>
        <div className="pick-grid">
          <button
            type="button"
            aria-pressed={pickMode === "target"}
            onClick={() => {
              onTargetMode("custom");
              onPickMode("target");
            }}
          >
            {targetMode === "custom" && target ? "Move aim point" : "Pick aim on map"}
          </button>
          <button
            type="button"
            aria-pressed={targetMode === "pin"}
            onClick={() => {
              onTargetMode("pin");
              onPickMode("ball");
            }}
          >
            Aim at pin
          </button>
        </div>
        {ball && (
          <div className="shot-context">
            <span className="shot-context__main">
              <strong>{distYd != null ? `${distYd} yd` : "—"}</strong> to {targetMode === "pin" ? "pin" : "aim"}
            </span>
            <span>
              Wind <strong>{wind} m/s</strong>
            </span>
          </div>
        )}
      </div>

      {/* Shared green speed + lie */}
      <div className="two">
        <label>
          Green speed
          <select value={greenStimp} onChange={(e) => setGreenStimp(e.target.value)}>
            <option value="8">8 ft (Soft / slow)</option>
            <option value="10">10 ft (Standard)</option>
            <option value="12">12 ft (Fast)</option>
            <option value="13">13 ft (Tour firm)</option>
          </select>
        </label>
        <label>
          Lie
          <select value={lieOverride} onChange={(e) => setLieOverride(e.target.value)}>
            <option value="">Auto (map)</option>
            <option value="tee">Tee</option>
            <option value="fairway">Fairway</option>
            <option value="rough">Rough</option>
            <option value="deep_rough">Deep rough</option>
            <option value="bunker">Bunker</option>
          </select>
        </label>
      </div>

      {!online && <small className="risk-note">Connect the matching course server to run simulations.</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {/* ==================== TAB 1: CUSTOM SINGLE SHOT & DISPERSION ==================== */}
      {subTab === "custom" && (
        <>
          <div className="gs-step">
            <h3>
              <span className="gs-step__num">3</span> Club &amp; distance
            </h3>
            <div className="two">
              <label>
                Club
                <select value={customClubId} onChange={(e) => setCustomClubId(e.target.value)}>
                  {flightClubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({Math.round(c.typical_carry_yd ?? 0)} yd)
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Target carry (yd)
                <input
                  type="number"
                  placeholder={selectedCustomClub?.typical_carry_yd ? String(Math.round(selectedCustomClub.typical_carry_yd)) : "Full"}
                  value={customCarryYd}
                  onChange={(e) => setCustomCarryYd(e.target.value)}
                />
              </label>
            </div>
            <label>
              Dispersion draws
              <select value={sampleCount} onChange={(e) => setSampleCount(e.target.value)}>
                <option value="60">60 shots (fast)</option>
                <option value="100">100 shots (balanced)</option>
                <option value="200">200 shots (high precision)</option>
              </select>
            </label>
          </div>

          <div className="controls">
            <button
              type="button"
              className="primary full-width"
              disabled={!online || cloudBusy || !ball || !target}
              onClick={() => void runCustomShot()}
            >
              {cloudBusy ? "Simulating shot & dispersion…" : "Simulate shot & dispersion"}
            </button>
          </div>

          {!ball && <small className="note">Click the map or tap “Use tee” to place your ball.</small>}

          {customCloud && customCloud.highlight && (
            <div className="shot-dashboard">
              <div className="verdict auto-pick">
                <div className="kicker">
                  {selectedCustomClub?.name ?? customClubId} · {customCloud.trajectory_count_completed} simulated shots ·
                  Stimp {greenStimp} ft
                </div>
                <div className="plan-rates">
                  <span>
                    <b>{yard(customCloud.highlight.carry_m)} yd</b>Carry
                  </span>
                  <span>
                    <b>+{yard(customCloud.highlight.roll_m ?? Math.max(0, (customCloud.highlight.total_m ?? customCloud.highlight.carry_m) - customCloud.highlight.carry_m))} yd</b>
                    Roll
                  </span>
                  <span>
                    <b>{yard(customCloud.highlight.total_m ?? customCloud.highlight.carry_m)} yd</b>Total
                  </span>
                </div>
                {customCloud.carry_m && (
                  <small>
                    Carry spread (10–90%): <strong>{yard(customCloud.carry_m.p10)}</strong> –{" "}
                    <strong>{yard(customCloud.carry_m.p50)}</strong> –{" "}
                    <strong>{yard(customCloud.carry_m.p90)} yd</strong>
                  </small>
                )}
                {!!customCloud.highlight.trajectory?.length && (
                  <button
                    type="button"
                    className="primary full-width"
                    onClick={() =>
                      onReplay(
                        customCloud.highlight!,
                        `${selectedCustomClub?.name ?? customClubId}${customCarryYd.trim() ? ` (${customCarryYd.trim()} yd)` : ""}`,
                      )
                    }
                  >
                    ▶ Watch HD 3D shot replay
                  </button>
                )}
                {onPov && ball && target && (
                  <button
                    type="button"
                    className="full-width"
                    onClick={() =>
                      onPov({
                        startX: customCloud.highlight!.start.local_x_m,
                        startZ: customCloud.highlight!.start.local_z_m,
                        targetX: target.xEast,
                        targetZ: target.zSouth,
                        clubLabel: selectedCustomClub?.name ?? customClubId,
                        aimText: targetMode === "pin" ? "Pin" : "Custom aimpoint",
                        distanceYd: distYd ?? yard(customCloud.highlight!.carry_m),
                      })
                    }
                  >
                    👁 First-person POV with aimpoint
                  </button>
                )}
              </div>

              {/* Percentage chance of landing in every spot on the hole */}
              <div className="spot-odds-card">
                <h3>Landing spot odds ({customCloud.trajectory_count_completed} shots)</h3>
                {customCloud.surface_mix?.counts && <SurfaceBar counts={customCloud.surface_mix.counts} />}
                <div className="spot-odds-grid">
                  {customShares.map((item) => (
                    <div
                      key={item.name}
                      className="spot-odd"
                      style={{ borderLeftColor: SURFACE_BADGE_COLORS[item.name] ?? "#ccc" }}
                    >
                      <strong>{percent(item.share)}</strong>
                      <span>{item.name.replaceAll("_", " ")}</span>
                      <small>{item.n}/{customCloud.trajectory_count_completed}</small>
                    </div>
                  ))}
                </div>
                <small className="note">
                  Every colored dot on the map matches its landing surface above. Click “Watch HD 3D shot replay” for
                  chase, landing/green, behind-tee, and side cameras.
                </small>
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== TAB 2: COMPARE ALL CLUBS ==================== */}
      {subTab === "browse" && (
        <>
          <label>
            Aim strategy
            <select value={aimMode} onChange={(e) => setAimMode(e.target.value as "fairway" | "pin")}>
              <option value="fairway">Smart safe line (avoid hazards)</option>
              <option value="pin">Direct at target</option>
            </select>
          </label>
          <div className="controls">
            <button
              type="button"
              className="primary"
              disabled={!online || busy || !ball || (targetMode === "custom" && !target)}
              onClick={() => void runBrowse()}
            >
              {busy ? "Evaluating bag…" : result ? "Re-run clubs" : "Simulate & browse clubs"}
            </button>
            {busy && (
              <button type="button" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
          {result?.lie_note && <small className="note">{result.lie_note}</small>}

          {result && (
            <>
              <div className="verdict auto-pick">
                <div className="kicker">Optimal realistic shot · {result.lie.replaceAll("_", " ")}</div>
                <strong>
                  {result.optimal.club_name}
                  {result.optimal.is_partial && result.optimal.carry_target_yd
                    ? ` · ${Math.round(result.optimal.carry_target_yd)} yd swing`
                    : ` · ${renderDist(result.optimal.median_carry_m)} carry`}
                </strong>
                <div className="gs-lead">
                  <b className="gs-num">{result.optimal.expected_strokes?.toFixed(2) ?? "—"}</b>
                  <span>Est. strokes</span>
                </div>
                <div className="plan-rates">
                  <span>
                    <b>{angleLabel(result.optimal.offset_deg)}</b>Aim
                  </span>
                  <span>
                    <b>{renderRate(result.optimal.green_rate)}</b>Green
                  </span>
                  <span>
                    <b>{renderRate(result.optimal.water_rate)}</b>Water
                  </span>
                </div>
                {!!result.optimal.ideal_shot?.trajectory?.length && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onReplay(result.optimal.ideal_shot!, result.optimal.club_name)}
                  >
                    ▶ Watch HD 3D replay
                  </button>
                )}
                {onPov && (
                  <button
                    type="button"
                    onClick={() =>
                      onPov({
                        startX: result.start.x,
                        startZ: result.start.z,
                        targetX: result.optimal.aim_point.x,
                        targetZ: result.optimal.aim_point.z,
                        clubLabel: result.optimal.club_name,
                        aimText: angleLabel(result.optimal.offset_deg),
                        distanceYd: yard(result.distance_m),
                      })
                    }
                  >
                    👁 POV
                  </button>
                )}
                <div className="gs-best-actions">
                  <button
                    type="button"
                    aria-pressed={activeClub === result.optimal.club_id}
                    onClick={() => setActiveClub(result.optimal.club_id)}
                  >
                    Show dispersion
                  </button>
                  <button type="button" aria-pressed={showIdeal} onClick={() => setShowIdeal((v) => !v)}>
                    {showIdeal ? "Showing ideal shot line" : "Show ideal shot line"}
                  </button>
                  {renderCompareSlots(result.optimal)}
                </div>
                {cloudBusy && <small role="status">Loading dispersion cloud…</small>}
              </div>

              <details className="section">
                <summary>
                  Side-by-side comparison
                  {entryA && entryB ? ` · ${entryA.club_name} vs ${entryB.club_name}` : ""}
                </summary>
                <div className="two">
                  <label>
                    <span style={{ color: planColors[0] }}>Club A</span>
                    <select value={compareA} onChange={(e) => setCompareA(e.target.value)}>
                      {result.clubs.map((c) => (
                        <option key={c.club_id} value={c.club_id}>
                          {c.club_name}
                          {c.optimal ? " ★" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span style={{ color: planColors[1] }}>Club B</span>
                    <select value={compareB} onChange={(e) => setCompareB(e.target.value)}>
                      {result.clubs.map((c) => (
                        <option key={c.club_id} value={c.club_id}>
                          {c.club_name}
                          {c.optimal ? " ★" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {entryA && entryB && (
                  <table className="comparison comparison--three">
                    <thead>
                      <tr>
                        <th>Metric</th>
                        <th style={{ color: planColors[0] }}>{entryA.club_name}</th>
                        <th style={{ color: planColors[1] }}>{entryB.club_name}</th>
                        <th style={{ color: planColors[2] }}>★ Best</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ["Est. strokes", (c: BrowsedClub) => c.expected_strokes?.toFixed(2) ?? "—"],
                        ["Aim", (c: BrowsedClub) => angleLabel(c.offset_deg)],
                        ["Carry", (c: BrowsedClub) => renderDist(c.median_carry_m)],
                        ["Total", (c: BrowsedClub) => renderDist(c.median_total_m)],
                        ["Remaining", (c: BrowsedClub) => renderDist(c.median_remaining_m)],
                        ["Green", (c: BrowsedClub) => renderRate(c.green_rate)],
                        ["Fairway", (c: BrowsedClub) => renderRate(c.fairway_rate)],
                        ["Bunker", (c: BrowsedClub) => renderRate(c.bunker_rate)],
                        ["Water", (c: BrowsedClub) => renderRate(c.water_rate)],
                      ].map(([label, fn]) => (
                        <tr key={label as string}>
                          <th>{label as string}</th>
                          <td>{(fn as (c: BrowsedClub) => string)(entryA)}</td>
                          <td>{(fn as (c: BrowsedClub) => string)(entryB)}</td>
                          <td>{(fn as (c: BrowsedClub) => string)(result.optimal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </details>

              <h3>Other clubs ({otherClubs.length})</h3>
              <small className="note">Click a club to show its dispersion cloud on the map.</small>
              {!!preview?.trajectory?.length && !cloudBusy && (
                <button
                  type="button"
                  onClick={() =>
                    onReplay(preview, result.clubs.find((c) => c.club_id === activeClub)?.club_name ?? activeClub)
                  }
                >
                  ▶ Watch {result.clubs.find((c) => c.club_id === activeClub)?.club_name} in 3D
                </button>
              )}
              <div className="club-browser">
                {otherClubs.map((c) => (
                  <div key={c.club_id} className={`club-row${c.club_id === activeClub ? " is-selected" : ""}`}>
                    <button
                      type="button"
                      className="club-row__main"
                      aria-pressed={c.club_id === activeClub}
                      onClick={() => setActiveClub(c.club_id)}
                    >
                      <strong>
                        {c.club_name}
                        {c.is_partial && c.carry_target_yd ? ` (${Math.round(c.carry_target_yd)} yd)` : ""}
                      </strong>
                      <small>
                        {renderDist(c.median_carry_m)} carry · {renderDist(c.median_remaining_m)} left
                        {c.physics_scored ? ` · ${c.expected_strokes?.toFixed(2)} est` : " · screened"}
                      </small>
                    </button>
                    {renderCompareSlots(c)}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <InfoDisclosure badge="Model estimate" label="Assumptions" tone="warn">
        <p>{SHOT_ASSUMPTION_WARNING}</p>
        <p>Rollout reacts to club spin, descent angle, Stimp speed, and the 1 m terrain slope. Unverified map.</p>
      </InfoDisclosure>
    </section>
  );
}
