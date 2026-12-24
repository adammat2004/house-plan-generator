import { describe, expect, it } from "vitest";
import { groundRect, rectOverlap } from "@/domain/exterior/grounds";
import type { Ground } from "@/domain/plan/types";
import { focusOf } from "@/editor/state/outside";
import { buildElevations } from "@/editor/rendering/drawing/elevations";
import { buildGarden } from "@/editor/rendering/scene/garden";
import { groundMoved, groundResized, newGroundAt } from "@/editor/rendering/three/groundDrag";
import { buildHouseModel } from "@/editor/rendering/three/houseModel";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { intersection, multiPolygonArea, rectToPolygon, type MultiPolygon } from "@/domain/geometry/polygons";
import { apply, envelope, level, newHouse } from "../helpers";

const patio: Ground = { id: "p", kind: "patio", position: { x: 6, y: 11 }, facing: "north", width: 5, depth: 4 };
const garage: Ground = { id: "g", kind: "garage", position: { x: 15, y: 4 }, facing: "south", width: 3.4, depth: 6, roof: "gabled" };
const drive: Ground = { id: "d", kind: "driveway", position: { x: 15, y: -2.5 }, facing: "south", width: 3, depth: 7 };
const house = (...items: Ground[]) => {
  let doc = newHouse(12, 9);
  doc = apply(doc, { type: "setRearWall", wallId: envelope(doc).sides.north });
  for (const ground of items) doc = apply(doc, { type: "addGround", ground });
  return doc;
};
const OPTIONS = { cutaway: false, roof: true, dimensions: false, landscape: true, furniture: false } as const;
const covers = (a: MultiPolygon, g: Ground) => a.reduce((sum, p) => sum + multiPolygonArea(intersection(p, rectToPolygon(groundRect(g)))), 0);

describe("dragging in the garden", () => {
  it("holds the edges a handle doesn't, keeps to the limits and settles on the house", () => {
    const lvl = level(house(patio));
    const wider = groundResized(lvl, patio, "front", { along: 0, out: 1.02, up: 0 });
    expect(groundRect(wider)).toMatchObject({ minY: 9, maxY: 14 });
    expect(groundRect(groundResized(lvl, patio, "front", { along: 0, out: -9, up: 0 })).maxY).toBeCloseTo(10.5);
    // Facing north, right as seen from the garden is west.
    const right = groundRect(groundResized(lvl, patio, "right", { along: 1, out: 0, up: 0 }));
    expect(right.maxX).toBeCloseTo(8.5);
    expect(right.minX).toBeCloseTo(2.5);
    const settled = groundMoved(lvl, patio, { x: 6, y: 11.2 });
    expect(groundRect(settled).minY).toBeCloseTo(9);
    // A driveway lines up with the garage's door.
    const both = level(house(garage, drive));
    expect(groundMoved(both, drive, { x: 15.2, y: -2.5 }).position.x).toBe(15);
  });

  it("puts a new one under the pointer, or just outside the house when that's over it", () => {
    const lvl = level(house());
    expect(newGroundAt(lvl, "patio", { x: 6, y: 15 })).toMatchObject({ facing: "north" });
    for (const kind of ["patio", "garage"] as const) {
      const made = newGroundAt(lvl, kind, { x: 1.5, y: 4.5 })!;
      expect(rectOverlap(groundRect(made), { minX: 0, maxX: 12, minY: 0, maxY: 9 })).toBeLessThan(1e-6);
      expect(made.position.x).toBeLessThan(0);
    }
  });
});

describe("the garden round them", () => {
  it("gives way: lawn, hedges, trees and the automatic terrace and drive", () => {
    const before = buildGarden(level(house()))!;
    expect(before.terrace.length).toBeGreaterThan(0);
    const g = buildGarden(level(house(patio, garage)))!;
    expect(g.terrace).toEqual([]);
    expect(g.drives).toHaveLength(1);
    for (const item of [patio, garage]) {
      expect(covers(g.lawn, item)).toBeLessThan(1e-6);
      expect(covers(g.hedges, item)).toBeLessThan(1e-6);
      const r = groundRect(item);
      for (const t of g.trees) expect(t.x > r.minX && t.x < r.maxX && t.y > r.minY && t.y < r.maxY).toBe(false);
    }
    expect(buildGarden(level(house(garage, drive)))!.drives).toEqual([]);
    expect(buildGarden(level(apply(house(), { type: "setBareGarden", part: "patio", bare: true })))!.terrace).toEqual([]);
  });

  it("is built in 3D: paving, and a garage with a door and roof", () => {
    const model = buildHouseModel(level(house(patio, garage)), OPTIONS);
    expect(model.paving.map((p) => p.id)).toEqual(["p"]);
    const boxes = model.boxes.filter((b) => b.groundId === "g");
    expect(boxes.some((b) => b.kind === "garage")).toBe(true);
    expect(model.elementRoofs!.some((r) => r.groundId === "g")).toBe(true);
    const r = groundRect(garage);
    for (const b of boxes) expect(b.center.x > r.minX - 0.1 && b.center.x < r.maxX + 0.1).toBe(true);
  });

  it("shows a garage in the drawings, in front from its own side", () => {
    const [front, rear, left, right] = buildElevations(house(garage), "gabled");
    for (const e of [front, rear, left, right]) expect(e.elements.some((p) => p.element === "garage")).toBe(true);
    expect(right.elements.every((p) => p.front)).toBe(true);
    expect(left.elements.every((p) => !p.front)).toBe(true);
  });

  it("is named for the chat", () => {
    expect(focusOf(house(garage), { kind: "ground", id: "g" })).toEqual({ kind: "ground", id: "g", label: "Garage to the right of the house", side: "east" });
  });
});

describe("balconies in 3D", () => {
  it("stand out from an upper wall with a railing of the kind picked", () => {
    let doc = apply(house(), { type: "addLevel" });
    const upper = doc.levels[1];
    const wallId = envelope({ ...doc, levels: [upper] }).sides.north;
    doc = apply(doc, { type: "addElement", element: { id: "b", kind: "balcony", wallId, offset: 4, width: 2.8, depth: 1.4 } });
    const of = (d: typeof doc) => buildBuildingModel(d, OPTIONS).boxes.filter((b) => b.elementId === "b");
    expect(of(doc).some((b) => b.kind === "balustrade")).toBe(true);
    expect(of(doc).every((b) => b.center.y > 8.99 && b.z0 > upper.elevation - 1)).toBe(true);
    const glass = apply(doc, { type: "updateElement", elementId: "b", changes: { balustrade: "glass" } });
    expect(of(glass).some((b) => b.kind === "pane")).toBe(true);
  });
});
