import { useEffect, useMemo, useState } from "react";
import { finish, practiceClip, replayStrokes, withPractice, type Replay } from "./courseReplay";
import { fit, place, resetPractice, schedule, valid, type Point, type Positions, type Target } from "./greenExplorer";
import { greenCoverage, greenRead, type Coverage, type Read } from "./greenReaderApi";
import type { Manifest } from "./geo";

type Options = { slope: boolean; speed: boolean; stimp: number };
type View = "green" | "line" | "follow" | "side" | "landing" | "tee";
type Input = {
  manifest?: Manifest;
  hole: number | "all";
  online: boolean;
  book: boolean;
  ball?: Point;
  cup?: Point;
  replay: Replay | null;
};

export function useCourseStudio({ manifest, hole, online, book, ball, cup, replay }: Input) {
  const id = manifest?.course_id;
  const [settings, setSettings] = useState<Record<string, Options>>({});
  const key = id + "/" + hole;
  const options = settings[key] ?? { slope: true, speed: false, stimp: 10 };
  function update(patch: Partial<Options>) {
    setSettings((s) => ({ ...s, [key]: { ...options, ...patch } }));
  }
  const [attempt, retry] = useState(0);
  const [readAttempt, retryRead] = useState(0);
  const [coverage, setCoverage] = useState<{ key: string; grid?: Coverage; error?: string }>();
  const [solution, setSolution] = useState<{ key: string; read?: Read; error?: string }>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Positions>();
  const [bookEdit, setBookEdit] = useState<{ source: string; points: Positions }>();
  const source = JSON.stringify([key, ball, cup]);
  useEffect(() => {
    setBookEdit(undefined);
  }, [source, book]);
  function preview({ positions, stimpFt }: { positions: Positions; stimpFt: number }) {
    setBookEdit({ source, points: positions });
    if (stimpFt !== options.stimp) update({ stimp: stimpFt });
  }
  const [target, setTarget] = useState<Target>("ball");
  const [warning, warn] = useState("");
  const [frame, setFrame] = useState({ view: "green" as View });
  const [index, select] = useState(0);
  const [rate, setRate] = useState(1);
  const focused = editing || !!replay;
  const [menu, setMenu] = useState(false);
  const active = online && !!manifest && hole !== "all";
  const coverageKey = JSON.stringify([key, active, attempt]);
  const grid = active && coverage?.key === coverageKey ? coverage.grid : undefined;
  const error = !online
    ? "Connect the course server for green reads."
    : coverage?.key === coverageKey
      ? coverage.error
      : "Loading green…";

  useEffect(() => {
    if (!active || !id) return;
    return schedule(
      0,
      (signal) => greenCoverage(id, hole, signal),
      (g) => {
        const origin = manifest.origin_pixel_center_m;
        if (Math.abs(g.origin_m[0] - origin.easting) > 0.001 || Math.abs(g.origin_m[1] - origin.northing) > 0.001)
          throw Error("Green and map origins differ.");
        setCoverage(
          g.supported ? { key: coverageKey, grid: g } : { key: coverageKey, error: g.reason.replaceAll("_", " ") },
        );
      },
      (e) => setCoverage({ key: coverageKey, error: String(e) }),
    );
  }, [coverageKey, manifest]);
  useEffect(() => {
    setDraft(undefined);
    setEditing(false);
    setMenu(false);
    warn("");
  }, [key, online]);

  const seed = replay ? finish(replay.strokes.at(-1)?.shot) : ball;
  const initial = grid ? resetPractice(grid, seed, cup).points : { ball: null, cup: null };
  const pinGap = !!grid && !!cup && !initial.cup;
  const bookPoints = book && !replay && bookEdit?.source === source ? bookEdit.points : initial;
  const points = editing && draft ? draft : bookPoints;
  const readKey = JSON.stringify([coverageKey, points, options.stimp, readAttempt]);
  const current = solution?.key === readKey ? solution : undefined;
  const read = grid ? current?.read : undefined;
  useEffect(() => {
    const { ball, cup } = points;
    if (!grid || !ball || !cup) return;
    return schedule(
      150,
      (s) => greenRead(grid, ball, cup, options.stimp, s),
      (r) =>
        setSolution(r.supported ? { key: readKey, read: r } : { key: readKey, error: r.reason.replaceAll("_", " ") }),
      (e) => setSolution({ key: readKey, error: String(e) }),
    );
  }, [grid, readKey]);

  const strokes = useMemo(() => replayStrokes(replay), [replay]);
  const putt = useMemo(
    () => (read && manifest ? practiceClip(read, manifest.base_elevation_m) : undefined),
    [read, manifest],
  );
  const clips = withPractice(replay, strokes, putt);
  const clip = editing ? putt : clips[index];
  const clock = useMemo(() => ({ seconds: 0, playing: !!replay && !!clip }), [clip, replay, index]);
  const view = editing
    ? frame.view
    : clip?.putt
      ? "line"
      : frame.view === "side" || frame.view === "landing" || frame.view === "tee"
        ? frame.view
        : "follow";

  const [original, setOriginal] = useState<Positions>();
  function frameGreen(p: Positions) {
    setDraft(p);
    warn("");
    setTarget(!p.cup ? "cup" : "ball");
    setFrame({ view: p.ball && p.cup ? "line" : "green" });
  }
  function reset() {
    frameGreen(original ?? initial);
  }
  function openGreen() {
    setOriginal(bookPoints);
    frameGreen(bookPoints);
    setMenu(false);
    setEditing(true);
  }
  function begin() {
    setMenu(false);
    setEditing(false);
    select(0);
    setFrame({ view: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "side" : "follow" });
  }
  function pick(p: Point) {
    if (!grid || !editing) return;
    const next = place(grid, points, target, p);
    setDraft(next);
    warn(valid(grid, p) ? "" : "Outside usable terrain. Tap inside the shaded green.");
    if (!next[target]) setFrame({ view: "green" });
    if (next[target] && !next[target === "ball" ? "cup" : "ball"]) setTarget(target === "ball" ? "cup" : "ball");
  }
  function close() {
    if (editing && book && draft) setBookEdit({ source, points: draft });
    setEditing(false);
    setDraft(undefined);
    setMenu(false);
    warn("");
  }
  const readError = current?.error ? "No read · " + current.error : undefined;
  const status =
    error ||
    warning ||
    readError ||
    (!points.cup
      ? pinGap
        ? "Current pin outside usable terrain. Place a practice cup on the shaded green."
        : "Place the cup on shaded terrain"
      : !points.ball
        ? seed
          ? "Ball outside usable terrain · place a practice ball"
          : "Tap the shaded green to place the ball"
        : !read
          ? "Reading green…"
          : "");
  return {
    grid,
    preview,
    book,
    options,
    update,
    menu,
    setMenu,
    error,
    retry: () => (grid ? retryRead((n) => n + 1) : retry((n) => n + 1)),
    focused,
    editing,
    points,
    read,
    status,
    readError,
    missing: (replay?.strokes.length ?? 0) - strokes.length,
    target,
    setTarget,
    openGreen,
    close,
    begin,
    reset,
    pick,
    frame,
    view,
    setFrame,
    clock,
    rate,
    setRate,
    clip,
    clips,
    index,
    select,
    replay,
    bounds: grid ? fit(grid) : null,
    pinGap: pinGap && !points.cup,
    predicted: !!points.ball,
  };
}
export type CourseStudio = ReturnType<typeof useCourseStudio>;
