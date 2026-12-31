import { describe, expect, it } from "vitest";
import type { Read } from "./greenReaderApi";
import { finish, positionAt, practiceClip, rollSpeed, shotClip, replayStrokes, withPractice } from "./courseReplay";
import type { HoleShotResult } from "./shot";

// Test-only trajectories in the viewer's local metre frame.
const flight = {
  rest: { local_x_m: 14, local_z_m: 7, surface_class: "green" },
  carry_m: 12,
  trajectory: [
    { x: 2, y: 1, z: 7, t: 1 },
    { x: 8, y: 4, z: 7, t: 2 },
    { x: 12, y: 1, z: 7, t: 4 },
    { x: 12, y: 1, z: 7, t: 4 },
    { x: 14, y: 1, z: 7, t: 5 },
  ],
} as HoleShotResult;
const read = {
  ball_m: [14, 7],
  cup_m: [18, 7],
  aim_m: [18, 8],
  stimp_ft: 10,
  replay: {
    trajectory: [
      [14, 7, 201, 0, 2],
      [17, 7.25, 200.8, 2, 1],
      [18, 7, 200.7, 3, 0],
    ],
  },
} as Read;
const step = { club: "Wedge", phase: "Approach", shot: flight };

describe("terrain replay", () => {
  it("uses simulation time through uneven and repeated bounce timestamps", () => {
    const clip = shotClip(step)!;
    expect(positionAt(clip.path, 2)).toEqual({ x: 10, y: 2.5, z: 7, t: 2 });
    expect(positionAt(clip.path, 3)).toEqual({ x: 12, y: 1, z: 7, t: 3 });
    expect(positionAt(clip.path, 4.7)).toEqual({ x: 14, y: 1, z: 7, t: 4 });
    expect(flight.trajectory![0].t).toBe(1);
  });
  it("does not fabricate paths for endpoint-only, incomplete or invalid shots", () => {
    for (const patch of [
      { endpointOnly: true },
      { trajectory: [] },
      { trajectory: [...flight.trajectory!, { x: NaN, y: 1, z: 1 }] },
    ]) {
      expect(shotClip({ ...step, shot: { ...flight, ...patch } })).toBeNull();
    }
  });
  it("starts an unscored practice roll at the green finish and converts absolute elevation once", () => {
    const putt = practiceClip(read, 200);
    expect(finish(flight)).toEqual(read.ball_m);
    expect(putt.path[0]).toMatchObject({ x: 14, y: 1, z: 7, t: 0 });
    expect(putt.aim).toEqual([18, 8]);
    expect(positionAt(putt.path, 2).z).toBe(7.25);
    expect(positionAt(putt.path, 3).z).toBe(7);
    expect(rollSpeed(read.replay.trajectory, 1)).toBe(1.5);
    expect(rollSpeed(read.replay.trajectory, 4)).toBe(0);
  });
  it("uses the playable drop, never a water or unknown rest, and labels penalties", () => {
    const water = { ...flight, rest: { ...flight.rest, surface_class: "water" } };
    expect(finish(water)).toBeUndefined();
    expect(shotClip({ ...step, shot: water })?.detail).toContain("+1 re-hit");
    const dropped = {
      ...flight,
      rest: { ...flight.rest, surface_class: "unknown" },
      drop: { ...flight.rest, local_x_m: 8, distance_m: 6 },
    };
    expect(finish(dropped)).toEqual([8, 7]);
    expect(shotClip({ ...step, shot: dropped })?.detail).toContain("+1 drop");
    expect(finish({ ...dropped, drop: { ...dropped.drop, surface_class: "rough" } })).toBeUndefined();
  });
});

it("keeps shot order and appends only a matching read to a full-hole replay", () => {
  const replay = {
    title: "Test trial",
    fullHole: true,
    strokes: [step, { ...step, shot: { ...flight, endpointOnly: true } }, step],
  };
  const shots = replayStrokes(replay);
  expect(shots.map((c) => c.number)).toEqual([1, 3]);
  const putt = practiceClip(read, 200);
  expect(withPractice(replay, shots, putt)).toEqual([...shots, putt]);
  expect(withPractice({ ...replay, fullHole: false }, shots, putt)).toBe(shots);
  expect(withPractice(replay, shots, { ...putt, path: [{ x: 5, y: 0, z: 0, t: 0 }] })).toBe(shots);
  expect(withPractice(replay, shots)).toBe(shots);
});
