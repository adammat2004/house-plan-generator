import { describe, expect, it } from "vitest";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { glazingBars, buildHouseModel, type HouseModelOptions } from "@/editor/rendering/three/houseModel";
import { roofTop } from "@/editor/rendering/three/roofModel";
import type { PlanDocument } from "@/domain/plan/types";
import { apply, envelope, level, newHouse } from "../helpers";

const OPTIONS: HouseModelOptions = { cutaway: false, roof: true, dimensions: false, landscape: false, furniture: false, roofForm: "hipped" };
const south = (doc: PlanDocument) => envelope(doc).sides.south;

describe("the exterior in 3D", () => {
  it("faces a wall in its own finish, leaving the others to the house's", () => {
    const doc = apply(newHouse(12, 9), { type: "setWallFinish", wallIds: [south(newHouse(12, 9))], finish: "painted_brick", colour: "sage" });
    const model = buildHouseModel(level(doc), OPTIONS);
    const outside = model.boxes.filter((b) => b.kind === "wall" && b.outward);
    expect(outside.filter((b) => b.wallId === south(doc)).every((b) => b.finish?.exterior === "painted_brick" && b.finish.colour === "sage")).toBe(true);
    expect(outside.filter((b) => b.wallId !== south(doc)).every((b) => !b.finish)).toBe(true);
  });

  it("divides windows by style and hangs shutters outside", () => {
    expect(glazingBars("picture", 0, 1.2, 0, 1.2)).toEqual([]);
    expect(glazingBars("casement", 0, 1.2, 0, 1.2)).toHaveLength(0);
    expect(glazingBars("casement", 0, 1.8, 0, 1.2)).toHaveLength(1);
    expect(glazingBars("sash", 0, 1.2, 0, 1.6)).toHaveLength(2);
    expect(glazingBars("grid", 0, 1.2, 0, 1.2).length).toBeGreaterThanOrEqual(4);
    let doc = newHouse(12, 9);
    doc = apply(doc, { type: "addOpening", opening: { id: "w", wallId: south(doc), kind: "window", offset: 3, width: 1.2, height: 1.2, sillHeight: 0.9, shutters: true } });
    const shutters = buildHouseModel(level(doc), OPTIONS).boxes.filter((b) => b.kind === "shutter");
    expect(shutters).toHaveLength(2);
    // Outside the wall: south of the south wall's outside face.
    for (const s of shutters) expect(s.center.y).toBeLessThan(0);
  });

  it("builds a porch in front of its wall and a chimney clear of the roof", () => {
    let doc = newHouse(12, 9);
    doc = apply(doc, { type: "addElement", element: { kind: "porch", wallId: south(doc), offset: 4, width: 2.4, depth: 1.5, roof: "flat" } });
    doc = apply(doc, { type: "addElement", element: { kind: "chimney", wallId: envelope(doc).sides.east, offset: 4, width: 0.9, depth: 0.6 } });
    const model = buildHouseModel(level(doc), OPTIONS);
    const deck = model.boxes.find((b) => b.kind === "deck")!;
    expect(deck.center.y).toBeCloseTo(-0.75, 6);
    expect(model.boxes.filter((b) => b.kind === "trim").length).toBeGreaterThanOrEqual(3);
    const stack = model.boxes.find((b) => b.kind === "cladding" && b.finish?.exterior === "brick")!;
    expect(stack.z0 + stack.height).toBeGreaterThan(roofTop(model.roofs!) - 2);
    expect(model.top).toBeGreaterThan(stack.z0 + stack.height);
    // Nothing of them in a cutaway.
    expect(buildHouseModel(level(doc), { ...OPTIONS, cutaway: true }).boxes.some((b) => b.kind === "deck" || b.kind === "cladding")).toBe(false);
  });

  it("stands dormers over an eave, not on a gable end or a flat roof", () => {
    let doc = apply(newHouse(12, 9), { type: "addLevel" });
    const upper = doc.levels[1];
    const env = envelope({ ...doc, levels: [upper] });
    doc = apply(doc, { type: "addElement", levelId: upper.id, element: { kind: "dormer", wallId: env.sides.south, offset: 2, width: 1.6, roof: "gabled" } });
    doc = apply(doc, { type: "addElement", levelId: upper.id, element: { kind: "dormer", wallId: env.sides.east, offset: 2, width: 1.6, roof: "flat" } });
    const dormerGlass = (o: HouseModelOptions) => buildBuildingModel(doc, o).boxes.filter((b) => b.kind === "glass" && b.z0 > upper.elevation + upper.defaultWallHeight);
    const hipped = buildBuildingModel(doc, OPTIONS);
    expect(dormerGlass(OPTIONS)).toHaveLength(2);
    expect(hipped.elementRoofs).toHaveLength(1);
    // A gabled house's east and west walls are gable ends (the house is wider than deep): only the south dormer stands.
    expect(dormerGlass({ ...OPTIONS, roofForm: "gabled" })).toHaveLength(1);
    expect(dormerGlass({ ...OPTIONS, roofForm: "flat" })).toHaveLength(0);
  });
});
