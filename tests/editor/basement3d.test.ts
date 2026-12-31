import { describe, expect, it } from "vitest";
import { addFilledBasement } from "@/domain/design/basement";
import { assessHouse, houseArea } from "@/domain/design/analysis";
import { photoTargets } from "@/domain/design/renderRequest";
import { furnitureRect } from "@/domain/furniture/geometry";
import { pointInPolygon } from "@/domain/geometry/polygons";
import { levelStairs } from "@/domain/geometry/stairs";
import type { PlanDocument } from "@/domain/plan/types";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { planLayouts } from "@/domain/design/stripPlanner";
import { createPlanDocument } from "@/domain/commands/factory";
import { planToDxf } from "@/editor/rendering/drawing/dxf";
import { planToIfc } from "@/editor/rendering/drawing/ifc";
import { roomCameraPose } from "@/editor/rendering/scene/roomCamera";
import { buildBuildingModel, undergroundView } from "@/editor/rendering/three/buildingModel";
import { buildInteriors } from "@/editor/rendering/three/interiorModel";

const OPTIONS = { cutaway: false, roof: true, dimensions: false, landscape: false, furniture: true };
const base = planLayouts({ intent: { action: "generate_layouts", brief: DEFAULT_BRIEF, count: 1, footprint: "auto" }, source: createPlanDocument({ id: "b", width: 12, depth: 10 }), brief: DEFAULT_BRIEF, idPrefix: "b" }).candidates[0].document;
const dug = addFilledBasement(base, "dig", { rooms: ["pool", "gym"] });
if (!dug.ok) throw new Error("no basement");
const house: PlanDocument = dug.document;
const under = house.basement!;
const poolRoom = Object.values(under.rooms).find((r) => r.type === "pool")!;
const pool = Object.values(under.furniture).find((f) => f.kind === "swimming_pool")!;

describe("a basement in 3D", () => {
  const model = buildBuildingModel(house, OPTIONS);
  const [stairs] = levelStairs(house, house.levels[0].id);
  const well = stairs.plan.bounds;
  const middle = { x: (well.minX + well.maxX) / 2, y: (well.minY + well.maxY) / 2 };

  it("stands under the ground floor, which is open where the stairs go down", () => {
    expect(model.floors.some((f) => f.roomId === poolRoom.id && f.z === under.elevation)).toBe(true);
    const over = model.floors.filter((f) => (f.z ?? 0) === 0 && f.levelId !== under.id);
    expect(over.length).toBeGreaterThan(0);
    expect(over.some((f) => f.polygons.some((p) => pointInPolygon(p, middle)))).toBe(false);
    expect(model.wells?.length).toBeGreaterThan(0);
    // The house from outside is what it was.
    expect(model.top).toBeCloseTo(buildBuildingModel(base, OPTIONS).top!);
    for (const id of Object.keys(under.walls)) expect(model.externalWallIds?.has(id)).toBe(false);
  });

  it("lets the pool into the floor, water below the brim", () => {
    const r = furnitureRect(pool);
    const centre = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 };
    const floor = model.floors.find((f) => f.roomId === poolRoom.id)!;
    expect(floor.polygons.some((p) => pointInPolygon(p, centre))).toBe(false);
    const water = model.boxes.filter((b) => b.furnitureId === pool.id && b.tone === "pool");
    expect(water).toHaveLength(1);
    expect(water[0].z0).toBeLessThan(under.elevation);
    expect(Math.min(...model.boxes.filter((b) => b.furnitureId === pool.id).map((b) => b.z0))).toBeLessThan(under.elevation - 1);
  });

  it("can be looked into by itself, brought up to the ground", () => {
    const view = undergroundView(house);
    expect(undergroundView(house)).toBe(view);
    expect(view.basement).toBeUndefined();
    const alone = buildBuildingModel(view, { ...OPTIONS, upTo: under.id });
    expect(new Set(alone.floors.map((f) => f.roomId))).toEqual(new Set(Object.keys(under.rooms)));
    expect(alone.roofs).toBeUndefined();
    expect(undergroundView(base)).toBe(base);
  });

  it("dresses its rooms and shows the pool across the water", () => {
    expect(buildInteriors(house).some((r) => r.roomId === poolRoom.id && r.floorZ === under.elevation)).toBe(true);
    const pose = roomCameraPose(under, poolRoom.id, 1.5)!;
    const r = furnitureRect(pool);
    expect(pose.target.x).toBeCloseTo((r.minX + r.maxX) / 2);
    expect(pose.target.y).toBeCloseTo((r.minY + r.maxY) / 2);
  });
});

describe("a basement elsewhere", () => {
  it("counts in the size of the house, the photos and the drawings, not in its storeys", () => {
    const a = assessHouse(house);
    expect(a.storeys).toBeUndefined();
    expect(a.totalArea).toBeCloseTo(assessHouse(house.levels.length > 1 ? base : { ...house, basement: undefined }).totalArea);
    expect(houseArea(a)).toBeGreaterThan(a.totalArea + 50);
    expect(photoTargets(house)).toContainEqual({ kind: "room", roomId: poolRoom.id });
    expect(planToDxf(house)).toContain(poolRoom.name);
    expect(planToIfc(house, { name: "Home" })).toContain(`'${under.name}'`);
  });
});
