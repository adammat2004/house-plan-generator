import { describe, expect, it } from "vitest";
import { applyCommand } from "@/domain/commands";
import { newHouse } from "../helpers";
import { mountOf } from "@/domain/furniture/catalog";
import { furnitureIssues } from "@/domain/furniture/issues";
import { furnitureInRoom, roomContext } from "@/domain/furniture/layout";
import { supportOf } from "@/domain/furniture/mounts";
import { furnitureRect } from "@/domain/furniture/geometry";
import { spotFor } from "@/domain/furniture/spot";
import { furnishInStyle } from "@/domain/interior";
import type { Furniture, PlanDocument } from "@/domain/plan/types";
import { INTERIOR_STYLES } from "@/domain/project/schema";
import { buildHouseModel } from "@/editor/rendering/three/houseModel";

function room(type: "living" | "primary_bedroom" | "dining" = "living", width = 6, depth = 5): { doc: PlanDocument; roomId: string } {
  const doc = newHouse(width, depth);
  const roomId = Object.keys(doc.levels[0].rooms)[0];
  const done = applyCommand(doc, { type: "updateRoom", roomId, changes: { type } });
  if (!done.ok) throw new Error("refused");
  return { doc: done.document, roomId };
}
const run = (doc: PlanDocument, command: Parameters<typeof applyCommand>[1]) => {
  const result = applyCommand(doc, command);
  if (!result.ok) throw new Error(result.issues[0]?.message);
  return result.document;
};
const table: Furniture = { id: "t", kind: "side_table", position: { x: 2, y: 2 }, rotation: 0, width: 0.5, depth: 0.5, height: 0.5 };
const lamp: Furniture = { id: "l", kind: "table_lamp", position: { x: 2.1, y: 2 }, rotation: 0, width: 0.28, depth: 0.28, height: 0.46 };

describe("things that stand on others", () => {
  const both = () => run(run(room().doc, { type: "addFurniture", item: table }), { type: "addFurniture", item: lamp });

  it("go where the piece goes, turn with it, and leave with it", () => {
    const doc = both();
    const moved = run(doc, { type: "updateFurniture", furnitureId: "t", changes: { position: { x: 3, y: 3 }, rotation: 90 } }).levels[0].furniture;
    expect(moved.l.position).toEqual({ x: 3, y: 3.1 });
    expect(moved.l.rotation).toBe(90);
    expect(run(doc, { type: "deleteFurniture", furnitureId: "t" }).levels[0].furniture).toEqual({});
    expect(run(doc, { type: "deleteFurniture", furnitureId: "l" }).levels[0].furniture.t).toEqual(table);
  });

  it("aren't in each other's way, and rest on the table in 3D", () => {
    const doc = both();
    expect(furnitureIssues(doc.levels[0]).size).toBe(0);
    const boxes = buildHouseModel(doc.levels[0], { furniture: true, roof: false, cutaway: false, landscape: false, dimensions: false }).boxes.filter((b) => b.furnitureId === "l");
    expect(Math.min(...boxes.map((b) => b.z0))).toBeGreaterThan(0.3);
  });
});

describe("dressing a room in a style", () => {
  it.each(INTERIOR_STYLES)("adds rugs, lamps and pictures that all have a place in %s", (style) => {
    for (const type of ["living", "primary_bedroom", "dining"] as const) {
      const { doc, roomId } = room(type);
      const done = furnishInStyle(doc, { style, idPrefix: "s" })!;
      const level = done.document.levels[0];
      const items = furnitureInRoom(level, roomId);
      const mounts = new Set(items.map((f) => mountOf(f.kind)));
      for (const m of ["floor", "rug", "wall", "ceiling", "top"] as const) expect(mounts.has(m), `${type}: ${m}`).toBe(true);
      expect(furnitureIssues(level).size).toBe(0);
      for (const top of items.filter((f) => mountOf(f.kind) === "top")) expect(supportOf(items, top), top.kind).not.toBeNull();
    }
  });

  it("hangs a light over the dining table", () => {
    const { doc, roomId } = room("dining");
    const items = furnitureInRoom(furnishInStyle(doc, { style: "modern", idPrefix: "s" })!.document.levels[0], roomId);
    const set = items.find((f) => f.kind.startsWith("dining_set"))!;
    expect(items.find((f) => f.kind === "pendant_light")!.position).toEqual(set.position);
  });

  it("finds a wall spot flat against the wall", () => {
    const { doc, roomId } = room();
    const level = doc.levels[0];
    const ctx = roomContext(level, roomId)!;
    const spot = spotFor(ctx, [], "wall_art", {})!;
    const r = furnitureRect(spot);
    expect(ctx.edges.some((e) => Math.abs(e.line - (e.horizontal ? (e.normal.y > 0 ? r.maxY : r.minY) : e.normal.x > 0 ? r.maxX : r.minX)) < 0.02)).toBe(true);
  });
});
