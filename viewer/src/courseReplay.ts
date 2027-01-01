import type { Point, Frame } from "./greenExplorer";
import type { Read } from "./greenReaderApi";
import type { HoleShotResult, ShotTrajectoryPoint } from "./shot";

export type Stroke = { shot: HoleShotResult; club: string; phase: string };
export type Replay = { title: string; strokes: Stroke[]; fullHole: boolean; shotNumber?: number };
export type Frame3 = Required<ShotTrajectoryPoint>;
export type Clip = {
  number?: number;
  label: string;
  detail: string;
  path: Frame3[];
  putt: boolean;
  aim?: Point;
  carryM?: number;
  totalM?: number;
  rollM?: number;
  rollStartT?: number;
  apexM?: number;
  surface?: string;
  stimpFt?: number;
};

export function finish(shot?: HoleShotResult | null): Point | undefined {
  const end = shot?.drop ?? shot?.rest;
  if (end?.surface_class === "green") return [end.local_x_m, end.local_z_m];
}

export function shotClip({ shot, club, phase }: Stroke): Clip | null {
  const path = shot.trajectory;
  if (shot.endpointOnly || !path || path.length < 2 || path.some((p) => ![p.x, p.y, p.z].every(Number.isFinite)))
    return null;
  const putt = shot.model === "practice_putt";
  // Some bounce samples share a timestamp. Preserve both positions at the transition.
  const timed =
    path.every((p, i) => Number.isFinite(p.t) && (!i || p.t! >= path[i - 1].t!)) && path.at(-1)!.t! > path[0].t!;
  const surface = shot.rest.surface_class;
  const penalty = shot.drop
    ? " · +1 drop"
    : ["water", "wetland", "wetlands"].includes(surface)
      ? " · +1 re-hit"
      : surface === "unknown"
        ? " · +1"
        : "";
  const t0 = timed ? path[0].t! : 0;
  const rollStartRaw = shot.roll_start_t;
  const rollStartT =
    !putt && timed && rollStartRaw != null && Number.isFinite(rollStartRaw)
      ? Math.max(0, rollStartRaw - t0)
      : undefined;
  const rollM = shot.roll_m ?? Math.max(0, (shot.total_m ?? shot.carry_m) - shot.carry_m);
  return {
    label: [phase, club].filter(Boolean).join(" · "),
    detail:
      (putt
        ? ""
        : `${Math.round(shot.carry_m / 0.9144)} yd carry · +${Math.round(rollM / 0.9144)} yd roll · `) +
      surface.replaceAll("_", " ") +
      penalty,
    putt,
    carryM: shot.carry_m,
    totalM: shot.total_m ?? shot.carry_m,
    rollM,
    rollStartT,
    apexM: shot.apex_m ?? undefined,
    surface,
    stimpFt: shot.green_stimp_ft,
    path: path.map((p, i) => ({ ...p, t: timed ? p.t! - path[0].t! : putt ? i * 0.05 : (5 * i) / (path.length - 1) })),
  };
}

export function practiceClip(read: Read, base: number): Clip {
  return {
    label: "Practice putt",
    detail: "Separate from scoring · Stimp " + read.stimp_ft + " ft",
    putt: true,
    aim: read.aim_m,
    path: read.replay.trajectory.map(([x, z, h, t]) => ({ x, y: h - base, z, t })),
  };
}

export function positionAt(path: Frame3[], seconds: number): Frame3 {
  if (seconds <= 0) return path[0];
  const i = path.findIndex((p) => p.t > seconds);
  if (i < 1) return path.at(-1)!;
  const a = path[i - 1],
    b = path[i],
    f = (seconds - a.t) / (b.t - a.t);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, t: seconds };
}

export function rollSpeed(path: Frame[], seconds: number) {
  const i = path.findIndex((p) => p[3] >= seconds);
  if (i < 0) return path.at(-1)![4];
  if (!i) return path[0][4];
  const a = path[i - 1],
    b = path[i];
  return a[4] + ((b[4] - a[4]) * (seconds - a[3])) / (b[3] - a[3]);
}

// Missing trajectories stay missing. Keep the original numbering across gaps and penalties.
export function replayStrokes(replay: Replay | null) {
  return (
    replay?.strokes.flatMap((stroke, i) => {
      const clip = shotClip(stroke);
      return clip ? [{ ...clip, number: (replay.shotNumber ?? 1) + i }] : [];
    }) ?? []
  );
}

export function withPractice(replay: Replay | null, strokes: Clip[], putt?: Clip): Clip[] {
  if (!replay?.fullHole || !putt || !strokes.length) return strokes;
  const end = finish(replay.strokes.at(-1)?.shot);
  const start = putt.path[0];
  if (!end || Math.hypot(start.x - end[0], start.z - end[1]) > 1e-5) return strokes;
  return [...strokes, putt];
}
