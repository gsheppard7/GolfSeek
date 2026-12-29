import { useEffect, useMemo, useRef, useState } from "react";
import { SHOT_SIMULATION_OFFLINE } from "../api";
import type { XY } from "../outcomes";
import {
  fetchOptimalZones,
  planHoleApi,
  type OptimalZonesResponse,
  type PlanHoleResponse,
  type SavedStrategiesResponse,
} from "../plannerApi";
import type { Club, GolferMiss } from "../round";
import { profileRanges, startZoneLoad, zoneRequest, type ZoneMap } from "../strategyZones";
import {
  briefingOverlay,
  deriveBriefing,
  savedForHole,
  type HoleBriefingModel,
  type SourceState,
} from "./briefing";
import type { EntryHole, EntryTeeSet } from "./landing";

const IDLE = { status: "idle" } as const;
const LOADING = { status: "loading" } as const;
const OFFLINE = { status: "offline" } as const;
const PLAN_TRIALS = 24;
const PLAN_SEED = 7;
/** Wait for typing and quick hole changes to settle, as the strategy panel does. */
const SETTLE_MS = 400;

export function failedState(message: string): { status: "offline" } | { status: "error"; message: string } {
  return message === SHOT_SIMULATION_OFFLINE ? OFFLINE : { status: "error", message };
}

/** Start one request. The returned function aborts it and silences a late reply. */
export function startLoad<T extends { hole: number }>(
  hole: number,
  send: (signal: AbortSignal) => Promise<T>,
  done: (state: SourceState<T>) => void,
): () => void {
  const ctl = new AbortController();
  send(ctl.signal)
    .then(
      (data): SourceState<T> =>
        data.hole === hole ? { status: "ready", data } : failedState("The reply is for a different hole."),
    )
    .catch((reason: unknown): SourceState<T> => failedState(reason instanceof Error ? reason.message : String(reason)))
    .then((state) => {
      if (!ctl.signal.aborted) done(state);
    });
  return () => ctl.abort();
}

/** Load for one exact set of inputs. A reply for any other key is never returned. */
function useSource<T>(
  key: string | null,
  waiting: SourceState<T>,
  load: (done: (state: SourceState<T>) => void) => () => void,
): SourceState<T> {
  const [reply, setReply] = useState<{ key: string; state: SourceState<T> } | null>(null);
  useEffect(() => {
    if (key == null) return;
    return load((state) => setReply({ key, state }));
  }, [key]);
  if (key == null) return waiting;
  return reply?.key === key ? reply.state : LOADING;
}

export interface HoleBriefingInputs {
  /** Null shows the hole picker and loads nothing. */
  hole: number | null;
  holes: EntryHole[];
  teeSet: EntryTeeSet | null;
  /** Null until the course map has loaded. An empty set means nothing is mapped. */
  mappedHoles: ReadonlySet<number> | null;
  savedStrategies: SavedStrategiesResponse | null;
  /** Null while the shot server is being checked. */
  online: boolean | null;
  playerId: string;
  clubs: Club[];
  miss: GolferMiss;
  wind: string;
  windFrom: string;
  /** The server reads the pin itself. Pass it so a moved pin reloads the briefing. */
  pin?: { easting: number; northing: number } | null;
  /** The same pin in local meters, for pin-aim target lines. */
  pinLocal?: XY | null;
}

export interface HoleBriefingData {
  model: HoleBriefingModel | null;
  optimalZones: OptimalZonesResponse | null;
  zoneMap: ZoneMap | null;
  runPlan: () => void;
  cancelPlan: () => void;
  retry: () => void;
}

export function useHoleBriefing(input: HoleBriefingInputs): HoleBriefingData {
  const { hole, holes, teeSet, mappedHoles, savedStrategies, online, playerId, clubs, miss, wind, windFrom, pin } = input;
  const [attempt, setAttempt] = useState(0);
  const mapped = hole == null || !mappedHoles ? null : mappedHoles.has(hole);
  const saved = hole == null ? undefined : savedForHole(savedStrategies, playerId, hole);
  const teeClub = saved?.shot_clubs[0] || undefined;

  const active = hole != null && online === true && mapped !== false;
  const waiting = online === false ? OFFLINE : online == null ? LOADING : IDLE;
  const place = [attempt, hole, pin ? [pin.easting, pin.northing] : null, playerId, profileRanges(clubs, "own"), miss];

  const optimal = useSource<OptimalZonesResponse>(
    active ? JSON.stringify([...place, teeClub]) : null,
    waiting,
    (done) => startLoad(hole!, (signal) => fetchOptimalZones(hole!, playerId, signal, { clubA: teeClub }), done),
  );

  const { payload, problem } = zoneRequest({ hole: hole ?? 1, clubs, miss, wind, windFrom, golfer: "own" });
  const zoneKey = active && payload ? JSON.stringify([...place, payload]) : null;
  const zoneReply = useSource<ZoneMap>(zoneKey, waiting, (done) => {
    let cancel = () => {};
    const timer = setTimeout(() => {
      cancel = startZoneLoad(zoneKey!, hole!, payload!, ({ map, error }) =>
        done(map ? { status: "ready", data: map } : failedState(error ?? "The strategy zones reply could not be read.")),
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  });
  const zones = useMemo<SourceState<ZoneMap>>(
    () => (active && problem ? { status: "error", message: problem } : zoneReply),
    [active, problem, zoneReply],
  );

  // A plan runs only when asked, and belongs to the inputs it was asked with.
  const planKey = JSON.stringify([...place, wind, windFrom]);
  const [planReply, setPlanReply] = useState<{ key: string; state: SourceState<PlanHoleResponse> } | null>(null);
  const stopPlan = useRef<() => void>(() => {});
  function cancelPlan() {
    stopPlan.current();
    setPlanReply(null);
  }
  useEffect(() => cancelPlan, [planKey]);
  const plan: SourceState<PlanHoleResponse> = planReply?.key === planKey ? planReply.state : IDLE;

  function runPlan() {
    if (!active) return;
    stopPlan.current();
    if (problem) {
      setPlanReply({ key: planKey, state: { status: "error", message: problem } });
      return;
    }
    setPlanReply({ key: planKey, state: LOADING });
    // Leaving out both plans asks the server for its default club sequences.
    const body = {
      hole,
      player_id: playerId,
      count: PLAN_TRIALS,
      seed: PLAN_SEED,
      wind_speed_m_s: Number(wind),
      wind_from_deg: Number(windFrom),
    };
    stopPlan.current = startLoad(
      hole!,
      (signal) => planHoleApi(body, signal),
      (state) => setPlanReply({ key: planKey, state }),
    );
  }

  const pinX = input.pinLocal?.x;
  const pinZ = input.pinLocal?.z;
  const model = useMemo(
    () =>
      hole == null
        ? null
        : deriveBriefing({
            hole,
            scorecard: holes.find((item) => item.hole === hole) ?? null,
            teeSet,
            mapped,
            online,
            clubs,
            saved,
            pin: pinX == null || pinZ == null ? null : { x: pinX, z: pinZ },
            optimal,
            zones,
            plan,
          }),
    [hole, holes, teeSet, mapped, online, clubs, saved, pinX, pinZ, optimal, zones, plan],
  );
  // Keep one object per result, because the map overlay updates whenever this changes.
  const optimalZones = useMemo(() => model && briefingOverlay(model, optimal, plan), [model, optimal, plan]);

  return {
    model,
    optimalZones,
    zoneMap: zones.status === "ready" ? zones.data : null,
    runPlan,
    cancelPlan,
    retry: () => setAttempt((n) => n + 1),
  };
}
