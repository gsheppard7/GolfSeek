import { describe, expect, it, vi } from "vitest";
import type { XY } from "./outcomes";
import type { Club } from "./round";
import {
  currentReply,
  drape,
  parsePolygons,
  parseZoneMap,
  pinDistanceText,
  profileRanges,
  reachText,
  roomReasons,
  startZoneLoad,
  strokesText,
  zoneAt,
  zoneHatch,
  zoneOutlines,
  zoneRequest,
  zoneStyle,
  zoneTriangles,
  type ZonePolygon,
} from "./strategyZones";

// Test-only geometry in local meters. Not course data.
const square = (x: number, z: number, size: number) => [
  [x, z],
  [x + size, z],
  [x + size, z + size],
  [x, z + size],
  [x, z],
];
const lShape = [
  [0, 0],
  [30, 0],
  [30, 10],
  [10, 10],
  [10, 30],
  [0, 30],
  [0, 0],
];

function rawZone(extra: Record<string, unknown> = {}) {
  return {
    kind: "best",
    side: null,
    point_xz: [5, 5],
    polygon_xz: [lShape],
    distance_to_pin_m: 137.16,
    delta_strokes: -0.25,
    finish_probability: 0.125,
    club_id: "driver",
    confidence: "estimated",
    factors: { room_m: { left: 4.572, right: 50, short: 20, long: 20 }, room_limit_m: 50 },
    reasons: ["Likely lie: fairway.", "Estimated 0.25 strokes below the stage median."],
    ...extra,
  };
}
function rawMap(extra: Record<string, unknown> = {}) {
  return {
    hole: 1,
    par: 4,
    pin_xz: [0, 300],
    verified: false,
    assumptions: ["Flat finish samples."],
    stages: [
      {
        stage: "tee",
        profile: "own",
        start_xz: [0, 0],
        typical_strokes: 3.1,
        best: [rawZone(), rawZone({ delta_strokes: -0.1, polygon_xz: [square(100, 0, 6)] })],
        avoid: [
          rawZone({
            kind: "water",
            side: "left",
            polygon_xz: [square(50, 0, 6)],
            delta_strokes: null,
            confidence: "uncertain",
            factors: { room_m: null },
          }),
        ],
      },
      { stage: "tee", profile: "228.6 m", start_xz: [0, 0], best: [rawZone()], avoid: [] },
      { stage: "approach", profile: "own", start_xz: null, best: [], avoid: [], reason: "No preceding target" },
    ],
    ...extra,
  };
}

function area(points: XY[]) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 3) {
    const [a, b, c] = points.slice(i, i + 3);
    sum += Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
  }
  return sum;
}
const inside = (polygons: ZonePolygon[], p: XY) =>
  zoneAt([{ ...parseZoneMap(rawMap(), 1).stages[0].zones[0], polygons }], p.x, p.z) !== null;

describe("zone parsing and ranking", () => {
  it("keeps server order, numbers each group and ignores extra profiles", () => {
    const map = parseZoneMap(rawMap(), 1);
    expect(map.stages.map((s) => s.id)).toEqual(["tee", "approach"]);
    expect(map.stages[0].zones.map((z) => z.id)).toEqual(["tee-best-1", "tee-best-2", "tee-avoid-1"]);
    expect(map.stages[0].zones.map((z) => z.deltaStrokes)).toEqual([-0.25, -0.1, null]);
    expect(map.stages[0].startToPinM).toBe(300);
    expect(map.stages[1].reason).toBe("No preceding target");
  });

  it("maps par 3 and layup stage names", () => {
    const stage = { profile: "own", best: [], avoid: [] };
    const stages = ["par3_tee", "second_or_layup", "greenside"].map((name) => ({ ...stage, stage: name }));
    expect(parseZoneMap(rawMap({ stages }), 1).stages.map((s) => s.id)).toEqual(["tee", "layup", "greenside"]);
  });

  it("rejects another hole and malformed zones", () => {
    expect(() => parseZoneMap(rawMap(), 2)).toThrow("different hole");
    expect(() => parseZoneMap({ hole: 1 }, 1)).toThrow("could not be read");
    expect(() => parsePolygons([[[0, 0], [1, null], [1, 1]]])).toThrow("could not be read");
  });

  it("names the side and explains room at the pin", () => {
    const [best, , water] = parseZoneMap(rawMap(), 1).stages[0].zones;
    expect(water.title).toBe("Water left of the pin");
    expect(best.reasons).toContain("Likely lie: fairway.");
    expect(best.reasons.join(" ")).toContain("little room left of the pin, 5 yd");
    expect(best.reasons.join(" ")).not.toContain("stage median");
    expect(roomReasons({ left: 18.288, right: 50, short: 20, long: 20 }, 50)).toEqual([
      "Next shot: room left (20 yd) and right (55+ yd) of the pin.",
    ]);
  });
});

describe("units and golfer profiles", () => {
  const clubs: Club[] = [
    {
      id: "driver",
      name: "Driver",
      typical_carry_yd: 240,
      typical_total_yd: 250,
      max_carry_yd: 260,
      lateral_std_yd: 20,
      mishit_probability: 0.1,
    },
    { id: "putter", name: "Putter", typical_carry_yd: null, flight: "not_modeled" },
  ];
  const input = {
    hole: 1,
    clubs,
    miss: { lateral_bias_yd: 0, distance_bias_yd: 0, execution_rate: 0.7 },
    wind: "3",
    windFrom: "270",
    golfer: "own" as const,
  };

  it("converts meters to yards only for display", () => {
    const [best, , water] = parseZoneMap(rawMap(), 1).stages[0].zones;
    expect(best.distanceToPinM).toBe(137.16);
    expect(pinDistanceText(best)).toBe("150 yd to the pin");
    expect(strokesText(best.deltaStrokes)).toBe("0.25 fewer strokes than a typical position");
    expect(strokesText(0.4)).toBe("0.40 more strokes than a typical position");
    expect(strokesText(water.deltaStrokes)).toBe("No stroke estimate");
    expect(reachText(best, clubs)).toContain("12.5% of modeled Driver shots");
  });

  it("scales distance and spread but not mishits", () => {
    const ranges = profileRanges(clubs, "300")!;
    expect(ranges.driver.typical_total_yd).toBeCloseTo(300);
    expect(ranges.driver.typical_carry_yd).toBeCloseTo(288);
    expect(ranges.driver.lateral_std_yd).toBeCloseTo(24);
    expect(ranges.driver.mishit_probability).toBe(0.1);
    expect(ranges.putter).toEqual({});
    expect(profileRanges([], "300")).toBeNull();
  });

  it("changes the request with each input and blocks invalid wind", () => {
    const base = zoneRequest(input).payload;
    for (const edit of [
      { hole: 2 },
      { playerId: "test-player" },
      { teeId: "back" },
      { wind: "4" },
      { windFrom: "90" },
      { golfer: "300" as const },
      { miss: { ...input.miss, lateral_bias_yd: 5 } },
      { clubs: [{ ...clubs[0], typical_carry_yd: 230 }] },
    ])
      expect(zoneRequest({ ...input, ...edit }).payload).not.toBe(base);
    for (const wind of ["", "-1", "41"]) expect(zoneRequest({ ...input, wind }).payload).toBeNull();
    expect(zoneRequest({ ...input, windFrom: "" }).problem).toContain("direction");
  });
});

describe("zone geometry", () => {
  it("fills a concave zone without covering its notch", () => {
    const polygons = parsePolygons([lShape]);
    const triangles = zoneTriangles(polygons);
    expect(area(triangles)).toBeCloseTo(500);
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = triangles.slice(i, i + 3);
      expect(inside(polygons, { x: (a.x + b.x + c.x) / 3, z: (a.z + b.z + c.z) / 3 })).toBe(true);
    }
    expect(inside(polygons, { x: 20, z: 20 })).toBe(false);
  });

  it("supports separate parts and interior holes", () => {
    const polygons = parsePolygons([[square(0, 0, 30), square(10, 10, 10)], [square(100, 0, 6)]]);
    expect(polygons).toHaveLength(2);
    expect(area(zoneTriangles(polygons))).toBeCloseTo(900 - 100 + 36);
    expect(zoneOutlines(polygons)).toHaveLength(3);
    expect(inside(polygons, { x: 15, z: 15 })).toBe(false);
    expect(inside(polygons, { x: 103, z: 3 })).toBe(true);
    expect(inside(polygons, { x: 60, z: 3 })).toBe(false);
  });

  it("clips the hatch to the zone", () => {
    const polygons = parsePolygons([[square(0, 0, 30), square(10, 10, 10)], [lShape.map(([x, z]) => [x + 100, z])]]);
    const hatch = zoneHatch(polygons);
    expect(hatch.length).toBeGreaterThan(10);
    expect(hatch.length % 2).toBe(0);
    for (let i = 0; i < hatch.length; i += 2)
      expect(inside(polygons, { x: (hatch[i].x + hatch[i + 1].x) / 2, z: (hatch[i].z + hatch[i + 1].z) / 2 })).toBe(true);
  });

  it("samples the ground often enough to follow a slope and keeps x and z", () => {
    const triangles = zoneTriangles(parsePolygons([square(0, 0, 60)]));
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b] = triangles.slice(i, i + 3);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(8);
    }
    const draped = drape(triangles, (p) => p.x * 0.1, 0.5);
    draped.forEach(([x, y, z], i) => {
      expect([x, z]).toEqual([triangles[i].x, triangles[i].z]);
      expect(y).toBeCloseTo(x * 0.1 + 0.5);
    });
  });
});

describe("low confidence display", () => {
  it("uses a neutral dashed style and a text mark, and keeps the avoid pattern", () => {
    const [best, , water] = parseZoneMap(rawMap(), 1).stages[0].zones;
    expect(zoneStyle(best)).toMatchObject({ label: "✓1", dashed: false, hatched: false });
    expect(zoneStyle(water)).toMatchObject({ label: "✕1?", dashed: true, hatched: true });
    const unsureBest = zoneStyle({ ...best, lowConfidence: true });
    expect(unsureBest.color).toBe(zoneStyle(water).color);
    expect(unsureBest.color).not.toBe(zoneStyle(best).color);
    expect(zoneStyle({ ...water, lowConfidence: false }).color).not.toBe(zoneStyle(best).color);
  });

  it("treats a missing confidence as low", () => {
    const stages = [{ stage: "tee", profile: "own", best: [rawZone({ confidence: undefined })], avoid: [] }];
    expect(parseZoneMap(rawMap({ stages }), 1).stages[0].zones[0].lowConfidence).toBe(true);
  });
});

describe("stale replies", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("drops a reply that arrives after cancellation", async () => {
    const waiting: ((value: unknown) => void)[] = [];
    const send = () => new Promise<unknown>((resolve) => waiting.push(resolve));
    const done = vi.fn();
    const cancel = startZoneLoad("old", 1, "{}", done, send);
    cancel();
    startZoneLoad("new", 1, "{}", done, send);
    waiting[1](rawMap());
    waiting[0](rawMap());
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    expect(done.mock.calls[0][0].key).toBe("new");
  });

  it("hides a finished reply as soon as its inputs change", () => {
    const reply = { key: "calm", map: parseZoneMap(rawMap(), 1) };
    expect(currentReply("calm", reply)).toBe(reply);
    expect(currentReply("windy", reply)).toBeNull();
    expect(currentReply("calm", null)).toBeNull();
  });

  it("reports failures for the active request and silences canceled ones", async () => {
    const done = vi.fn();
    const send = () => Promise.reject(new Error("Shot simulation is offline."));
    startZoneLoad("a", 1, "{}", done, send);
    startZoneLoad("b", 1, "{}", done, send)();
    await settle();
    expect(done.mock.calls).toEqual([[{ key: "a", error: "Shot simulation is offline." }]]);
  });
});
