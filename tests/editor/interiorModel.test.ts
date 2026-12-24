import { describe, expect, it } from "vitest";
import { planLayouts } from "@/domain/design/stripPlanner";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { buildInteriors, roomAround, without } from "@/editor/rendering/three/interiorModel";
import { level, newHouse } from "../helpers";

const plans = () =>
  planLayouts({ intent: { action: "generate_layouts", brief: { ...DEFAULT_BRIEF, bedrooms: 3 }, count: 3, footprint: "auto" }, source: newHouse(), brief: DEFAULT_BRIEF, idPrefix: "c" }).candidates.map((c) => c.document);

describe("room interiors", () => {
  it("cuts stretches out of stretches", () => {
    expect(without([[0, 4]], [[1, 2], [3, 5]])).toEqual([[0, 1], [2, 3]]);
    expect(without([[0, 1]], [[-1, 2]])).toEqual([]);
  });

  it("dresses every room, with skirting clear of the doorways", () => {
    for (const plan of plans()) {
      const rooms = buildInteriors(plan);
      expect(rooms.map((r) => r.roomId).sort()).toEqual(Object.keys(level(plan).rooms).sort());
      for (const r of rooms) {
        expect(r.fittings.length).toBeGreaterThan(0);
        expect(r.lights.length).toBeGreaterThan(0);
        for (const d of [...r.fittings, ...r.decor]) {
          expect(d.z1).toBeGreaterThan(d.z0);
          expect(d.rect.maxX).toBeGreaterThanOrEqual(d.rect.minX);
          expect(d.z1).toBeLessThanOrEqual(r.ceilingZ + 1e-6);
        }
      }
    }
  });

  it("tiles bathrooms, and gives kitchens fronts and a splashback", () => {
    const rooms = buildInteriors(plans()[0]);
    expect(rooms.find((r) => r.type === "bathroom")!.fittings.some((d) => d.tone === "tile")).toBe(true);
    expect(rooms.filter((r) => r.type === "bedroom").some((r) => r.fittings.some((d) => d.tone === "tile"))).toBe(false);
    const kitchen = rooms.find((r) => r.type.startsWith("kitchen"))!;
    expect(kitchen.decor.some((d) => d.tone === "front")).toBe(true);
    expect(kitchen.decor.some((d) => d.tone === "splash")).toBe(true);
  });

  it("leaves unfurnished rooms without rugs, curtains, pictures or lamps", () => {
    const plan = structuredClone(plans()[0]);
    for (const l of plan.levels) l.furniture = {};
    for (const r of buildInteriors(plan)) expect([r.decor, r.rugs, r.curtains, r.lamps, r.vases].flat()).toEqual([]);
  });

  it("finds the room a camera stands in", () => {
    const [room] = buildInteriors(plans()[0]);
    const p = room.clear[0].outer.reduce((s, q, _, all) => ({ x: s.x + q.x / all.length, y: s.y + q.y / all.length }), { x: 0, y: 0 });
    expect(roomAround([room], p, 1.5)?.roomId).toBe(room.roomId);
    expect(roomAround([room], p, 6)).toBeNull();
    expect(roomAround([room], { x: 999, y: 999 }, 1.5)).toBeNull();
  });
});
