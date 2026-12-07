import { describe, expect, it } from "vitest";
import {
  PLAY_SERVER_HINT,
  playServerDeveloperHint,
  playServerOfflineMessage,
  roundButtonDisabled,
  roundButtonHint,
  type RoundActionState,
} from "./roundHints";

const ready: RoundActionState = {
  hasStart: true,
  hasAim: true,
  hasFiredShot: true,
  playServerOk: true,
  busy: false,
};

const noServer: RoundActionState = { ...ready, playServerOk: false };
const noStart: RoundActionState = { ...ready, hasStart: false };
const noAim: RoundActionState = { ...ready, hasAim: false };
const noShot: RoundActionState = { ...ready, hasFiredShot: false };

describe("roundButtonHint", () => {
  it("enables fire when start, aim, and server are ready", () => {
    expect(roundButtonDisabled("fire", ready)).toBe(false);
    expect(roundButtonHint("fire", ready)).toBeNull();
  });

  it("names a missing start for fire", () => {
    expect(roundButtonDisabled("fire", noStart)).toBe(true);
    expect(roundButtonHint("fire", noStart)).toContain("start");
  });

  it("names a missing aim for fire", () => {
    expect(roundButtonHint("fire", noAim)).toContain("aim");
  });

  it("names the local shot server for fire", () => {
    expect(roundButtonHint("fire", noServer)).toBe(PLAY_SERVER_HINT);
  });

  it("playServerOfflineMessage stays free of shell commands", () => {
    const message = playServerOfflineMessage("sand-ridge");
    expect(message).toBe("Shot simulation is offline.");
    expect(message).not.toContain("python");
    expect(playServerDeveloperHint("sand-ridge")).toContain("python -m golfseek.dev --course sand-ridge");
    expect(playServerDeveloperHint("sand-ridge")).toContain("python -m golfseek.play_server --course sand-ridge");
    expect(roundButtonHint("greenRead", { ...ready, hasAim: true, playServerOk: false })).toBe(PLAY_SERVER_HINT);
  });

  it("requires a fired shot for play from here", () => {
    expect(roundButtonDisabled("playFromRest", noShot)).toBe(true);
    expect(roundButtonHint("playFromRest", noShot)).toContain("Fire a shot");
  });

  it("requires aim and server for drop", () => {
    expect(roundButtonHint("drop", noAim)).toContain("aim");
    expect(roundButtonHint("drop", noServer)).toBe(PLAY_SERVER_HINT);
  });

  it("matches fire prerequisites for dispersion cloud and compare aims", () => {
    expect(roundButtonHint("cloud", noAim)).toContain("aim");
    expect(roundButtonHint("guide", noServer)).toBe(PLAY_SERVER_HINT);
  });

  it("requires aim for green read and server for hole book", () => {
    expect(roundButtonHint("greenRead", noAim)).toContain("aim");
    expect(roundButtonDisabled("holeBook", noServer)).toBe(true);
    expect(roundButtonHint("holeBook", noServer)).toBe(PLAY_SERVER_HINT);
  });

  it("keeps orbit and reset view available without a hint", () => {
    expect(roundButtonDisabled("orbit", noStart)).toBe(false);
    expect(roundButtonHint("orbit", noStart)).toBeNull();
    expect(roundButtonDisabled("resetView", noStart)).toBe(false);
    expect(roundButtonHint("resetView", noStart)).toBeNull();
  });

  it("requires start and aim for eye height and a shot for replay", () => {
    expect(roundButtonHint("eye", noStart)).toContain("start");
    expect(roundButtonHint("replay", noShot)).toContain("Fire a shot");
  });

  it("waits on busy fire when nothing else is missing", () => {
    const busy = { ...ready, busy: true };
    expect(roundButtonDisabled("fire", busy)).toBe(true);
    expect(roundButtonHint("fire", busy)).toContain("Wait");
  });
});