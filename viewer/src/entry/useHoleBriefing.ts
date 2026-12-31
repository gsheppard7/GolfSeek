import { briefingKey, type Risk } from "../caddieMap";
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
    setReply(null);
    if (key == null) return;
    return load((state) => setReply({ key, state }));
  }, [key]);
  if (key == null) return waiting;
  return reply?.key === key ? reply.state : LOADING;
}

export interface HoleBriefingInputs {
  courseId?: string;
  dispersion?: number;
  risk?: Risk;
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
  const courseId = input.courseId ?? savedStrategies?.course_id;
  const dispersion = input.dispersion ?? 1;
  const risk = input.risk ?? "balanced";
  const bag = useMemo(() => clubs.map(c => ({
    ...c,
    carry_std_yd: c.carry_std_yd == null ? c.carry_std_yd : c.carry_std_yd * dispersion,
    lateral_std_yd: c.lateral_std_yd == null ? c.lateral_std_yd : c.lateral_std_yd * dispersion,
  })), [clubs, dispersion]);
  const saved = hole == null || savedStrategies?.course_id !== courseId ? undefined : savedForHole(savedStrategies, playerId, hole);
  const teeClub = saved?.shot_clubs[0] || undefined;

  const active = hole != null && online === true && mapped !== false;
  const waiting = online === false ? OFFLINE : online == null ? LOADING : IDLE;
  const planKey = briefingKey({ attempt, courseId, hole, teeId: teeSet?.id, pin, pinLocal: input.pinLocal,
    playerId, clubs: bag, miss, wind, windFrom, dispersion, risk, saved, active });
  function checked<T extends { player_id?: string; course_id?: string }>(data: T): T {
    if ((data.player_id && data.player_id !== playerId) || (courseId && data.course_id && data.course_id !== courseId))
      throw new Error("The reply belongs to a different course or player.");
    return data;
  }

  const optimal = useSource<OptimalZonesResponse>(
    active ? planKey : null,
    waiting,
    (done) => {
      let cancel = () => {};
      const timer = setTimeout(() => {
        cancel = startLoad(hole!, async signal =>
          checked(await fetchOptimalZones(hole!, playerId, signal, { clubA: teeClub })), done);
      }, SETTLE_MS);
      return () => { clearTimeout(timer); cancel(); };
    },
  );

  const { payload, problem } = zoneRequest({ hole: hole ?? 1, clubs: bag, playerId, teeId: teeSet?.id, miss, wind, windFrom, golfer: "own" });
  const zoneKey = active && payload ? planKey : null;
  const zoneReply = useSource<ZoneMap>(zoneKey, waiting, (done) => {
    let cancel = () => {};
    const timer = setTimeout(() => {
      cancel = startZoneLoad(zoneKey!, hole!, payload!, ({ map, error }) =>
        done(courseId && map?.courseId && courseId !== map.courseId
          ? failedState("The strategy zones belong to another course.")
          : map ? { status: "ready", data: map } : failedState(error ?? "The strategy zones reply could not be read.")),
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
  const [planReply, setPlanReply] = useState<{ key: string; state: SourceState<PlanHoleResponse> } | null>(null);
  const stopPlan = useRef<() => void>(() => {});
  function cancelPlan() {
    stopPlan.current();
    setPlanReply(null);
  }
  useEffect(() => cancelPlan, [planKey]);
  const plan: SourceState<PlanHoleResponse> = active && planReply?.key === planKey ? planReply.state : IDLE;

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
      preference: risk,
      tee_id: teeSet?.id,
      club_ranges: profileRanges(bag, "own"),
      miss,
      count: PLAN_TRIALS,
      seed: PLAN_SEED,
      wind_speed_m_s: Number(wind),
      wind_from_deg: Number(windFrom),
    };
    stopPlan.current = startLoad(
      hole!,
      async signal => checked(await planHoleApi(body, signal)),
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
            weather: { speed: Number(wind), from: Number(windFrom), guide: !problem && dispersion === 1 },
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
    [hole, holes, teeSet, mapped, online, clubs, saved, pinX, pinZ, optimal, zones, plan, wind, windFrom, problem, dispersion],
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
