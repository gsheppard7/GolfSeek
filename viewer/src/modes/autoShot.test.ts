import assert from "node:assert/strict";
import { it } from "vitest";
import { requestCloud } from "../round";
import { replayStrokes, withPractice } from "../courseReplay";
import type { PlanBall, Trial } from "./PlanPanel";
import {
  continuation, publishIfCurrent, shotIssue, shotReplay, simulate, simulationInputs, type SimulationProps,
} from "./autoShot";

// Test-only projected points, club and swing.
const ball = {
  point: { easting: 150.25, northing: 304.5, elevation: 10 },
  lie: "fairway",
} as PlanBall;
const noop = () => {};
const props: SimulationProps = {
  mode: "shot", ball, hole: 4, online: true, golfer: null, pin: null,
  playerId: "test", preference: "conservative", wind: "3", windFrom: "65",
  clubs: [{ id: "iron8", name: "8-iron", lateral_std_yd: 4 }],
  ranges: { iron8: { lateral_std_yd: 5 } }, dispersion: 1.25,
  miss: { lateral_bias_yd: -2, distance_bias_yd: 3, execution_rate: 0.6 },
  onScene: noop, onFit: noop, onBall: noop,
};

it("posts the picked start and number with the same edited inputs as Auto plan", async () => {
  const tee = simulationInputs({ ...props, mode: "hole", ball: null }, "2");
  const picked = simulationInputs(props, "4");
  assert.equal(tee.path, "/api/simulate-hole");
  assert.deepEqual(tee.body, {
    hole: 4, player_id: "test", preference: "conservative", club_ranges: props.ranges, miss: props.miss,
    wind_speed_m_s: 3, wind_from_deg: 65,
  });
  const saved = globalThis.fetch;
  let sent: unknown;
  try {
    globalThis.fetch = async (path, init) => {
      sent = [path, init?.method, JSON.parse(String(init?.body))];
      return Response.json({ shot_number: 4 });
    };
    const result = await simulate(picked, 7, new AbortController().signal);
    assert.equal(result.shot_number, 4);
    assert.deepEqual(sent, ["/api/simulate-shot", "POST", {
      ...tee.body, easting: 150.25, northing: 304.5, shot_number: 4, seed: 7,
    }]);
  } finally {
    globalThis.fetch = saved;
  }
});

it("rejects missing or invalid terrain, unplayable lies and non-positive or fractional strokes", () => {
  assert.match(shotIssue(null, 1, 4), /map/);
  assert.match(shotIssue({ ...ball, point: { ...ball.point, elevation: null } }, 1, 4), /terrain/);
  for (const lie of ["water", "wetland", "wetlands", "unknown"])
    assert.ok(shotIssue({ ...ball, lie }, 1, 4));
  for (const number of [0, -1, 1.5, NaN, Infinity]) assert.ok(shotIssue(ball, number, 4));
  assert.equal(shotIssue({ ...ball, lie: "green", greenHole: 4 }, 1, 4), "");
  assert.match(shotIssue({ ...ball, lie: "green", greenHole: 5 }, 1, 4), /another hole/);
});

it("suppresses late successes and failures after edits, even if transport ignores abort", async () => {
  const initial = simulationInputs(props, "3");
  assert.equal(simulationInputs({ ...props, ranges: structuredClone(props.ranges) }, "3").key, initial.key);
  const edits: Partial<SimulationProps>[] = [
    { ball: null }, { ball: { ...ball, point: { ...ball.point, northing: 333 } } },
    { hole: 5 }, { playerId: "another" }, { preference: "balanced" }, { dispersion: 1 },
    { miss: { ...props.miss, execution_rate: 1 } }, { ranges: { iron8: { lateral_std_yd: 6 } } },
    { wind: "4" }, { windFrom: "135" }, { online: false }, { mode: "hole" }, { pin: ball.point },
  ];
  const saved = globalThis.fetch;
  try {
    for (const edited of [simulationInputs(props, "4"), ...edits.map(p => simulationInputs({ ...props, ...p }, "3"))]) {
      const writes: unknown[] = [];
      const push = (value: unknown) => writes.push(value);
      const ctl = new AbortController();
      let release!: () => void;
      const delay = new Promise<void>(resolve => { release = resolve; });
      globalThis.fetch = async (path) => {
        await delay;
        return path === "/api/cloud"
          ? Response.json({ message: "old cloud error" }, { status: 400 })
          : Response.json({ shot_number: 3 });
      };
      const result = publishIfCurrent(simulate(initial, 7, ctl.signal), ctl.signal, push, push);
      const cloud = publishIfCurrent(requestCloud({}, ctl.signal), ctl.signal, push, push);
      if (edited.key !== initial.key) ctl.abort();
      release();
      await Promise.all([result, cloud]);
      assert.deepEqual(writes, []);
    }
  } finally {
    globalThis.fetch = saved;
  }
});

it("publishes current errors and discards a settled answer when the edit wins the callback race", async () => {
  const writes: unknown[] = [];
  const push = (value: unknown) => writes.push(value);
  const ctl = new AbortController();
  await publishIfCurrent(Promise.reject(Error("current")), ctl.signal, push, push);
  const pending = publishIfCurrent(Promise.resolve("stale"), ctl.signal, push, push);
  ctl.abort();
  await pending;
  assert.deepEqual(writes, ["Error: current"]);
});

it("continues after one swing plus penalties only from a playable finish, drop or previous lie", () => {
  const trial: Trial = { shots: [], penalties: 1, score: null, putts: null };
  const next = { easting: 20, northing: 10, local_x_m: 1, local_z_m: 2, surface_class: "rough" };
  const miss = { penalty: 1, replay: false, next: null };
  assert.equal(continuation(trial, 3, miss), null);
  assert.deepEqual(continuation(trial, 3, { ...miss, replay: true }), { number: 5, label: "Re-hit", point: null });
  assert.deepEqual(continuation(trial, 3, { ...miss, next }), { number: 5, label: "Use drop", point: next });
  const ordinary = { ...trial, penalties: 0 };
  assert.equal(continuation(ordinary, 3, { penalty: 0, replay: false, next })?.number, 4);
  assert.equal(continuation(ordinary, 3, { ...miss, next: { ...next, surface_class: "green" } }), null);
  assert.equal(continuation({ ...ordinary, score: 5 }, 3, { ...miss, next }), null);
});

it("keeps the selected number in a one-swing replay without appending a practice roll", () => {
  const step = {
    club: "8-iron", phase: "Approach",
    shot: { carry_m: 50, rest: { surface_class: "green", local_x_m: 50, local_z_m: 0 },
      trajectory: [{ x: 0, y: 0, z: 0 }, { x: 50, y: 0, z: 0 }] },
  } as Trial["shots"][number];
  const replay = shotReplay(step, 4);
  assert.deepEqual(replay.strokes, [step]);
  const clips = replayStrokes(replay);
  assert.deepEqual(clips.map(c => c.number), [4]);
  assert.equal(withPractice(replay, clips, { ...clips[0], putt: true, path: [clips[0].path[1]] }), clips);
});
