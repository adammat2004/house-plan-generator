import { describe, expect, it } from "vitest";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { planLayouts } from "@/domain/design/stripPlanner";
import { pointInPolygon } from "@/domain/geometry/polygons";
import { buildInteriors } from "@/editor/rendering/three/interiorModel";
import { brightness, emittersOf, lightSample, type Surfaces, type Vec } from "@/editor/rendering/three/roomLight";
import { newHouse } from "../helpers";

const document = planLayouts({ intent: { action: "generate_layouts", brief: { ...DEFAULT_BRIEF, bedrooms: 3 }, count: 1, footprint: "auto" }, source: newHouse(), brief: DEFAULT_BRIEF, idPrefix: "c" }).candidates[0].document;
const rooms = buildInteriors(document);
const surfaces: Surfaces = { floor: [0.5, 0.35, 0.2], wall: [0.9, 0.9, 0.88], ceiling: [0.85, 0.85, 0.85] };
const levels = { window: [7, 7, 7] as Vec, lamps: [1, 0.9, 0.7] as Vec };
const steady = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe("room light", () => {
  it("lights every room, from its windows where it has them", () => {
    for (const room of rooms) {
      const emitters = emittersOf(room, levels);
      expect(emitters.length).toBeGreaterThan(room.windows.length);
      expect(brightness(room, emitters, surfaces)).toBeGreaterThan(0);
    }
    expect(rooms.some((r) => r.windows.length)).toBe(true);
  });

  it("bounces light only off the room's own floor, walls and ceiling, facing into it", () => {
    for (const room of rooms) {
      const emitters = emittersOf(room, { ...levels, sun: { power: [4, 4, 4], dir: [0.5, -0.7, 0.5] } });
      const rnd = steady(9);
      for (let i = 0; i < 60; i++) {
        const { direct, bounced } = lightSample(room, emitters, surfaces, i, rnd);
        expect(direct).not.toBeNull();
        if (!bounced) continue;
        const [x, y, z] = bounced.at.map((v, k) => v + bounced.dir[k] * 0.02);
        expect(y).toBeGreaterThan(room.floorZ);
        expect(y).toBeLessThan(room.ceilingZ);
        expect(room.clear.some((p) => pointInPolygon(p, { x, y: -z }))).toBe(true);
        for (const p of [...direct!.power, ...bounced.power]) expect(Number.isFinite(p) && p >= 0).toBe(true);
      }
    }
  });

  it("averages out to all of the light the windows and lamps give", () => {
    const room = rooms.find((r) => r.windows.length > 0)!;
    const emitters = emittersOf(room, levels);
    const total = emitters.reduce((sum, e) => sum + e.power[1], 0);
    const rnd = steady(3);
    let gathered = 0;
    for (let i = 0; i < 625; i++) gathered += lightSample(room, emitters, surfaces, i, rnd).direct!.power[1] / 625;
    expect(gathered / total).toBeGreaterThan(0.93);
    expect(gathered / total).toBeLessThan(1.07);
  });

  it("knows each room's inside doors, shut in the wall beside it", () => {
    const hall = rooms.find((r) => r.type === "hall")!;
    expect(hall.doors.length).toBeGreaterThan(2);
    for (const room of rooms)
      for (const door of room.doors) {
        const { minX, maxX, minY, maxY } = room.bounds;
        expect(door.at.x > minX - 0.3 && door.at.x < maxX + 0.3 && door.at.y > minY - 0.3 && door.at.y < maxY + 0.3).toBe(true);
      }
  });
});
