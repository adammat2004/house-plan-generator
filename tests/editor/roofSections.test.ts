import { describe, expect, it } from "vitest";
import type { PlanCommand } from "@/domain/commands";
import { extensionParts, wingsOf } from "@/domain/exterior/extensions";
import type { PlanDocument, SectionRoof } from "@/domain/plan/types";
import { buildElevations } from "@/editor/rendering/drawing/elevations";
import { buildBuildingModel } from "@/editor/rendering/three/buildingModel";
import { roofAt } from "@/editor/rendering/three/exteriorElements";
import type { RoofForm } from "@/editor/rendering/three/roofModel";
import { apply, newHouse, newOutlineHouse } from "../helpers";
import { OUTLINES } from "../fixtures/outlines";

const model = (doc: PlanDocument, roofForm: RoofForm, extra = {}) => buildBuildingModel(doc, { cutaway: false, roof: true, dimensions: false, landscape: false, furniture: false, roofForm, ...extra });
const north = (doc: PlanDocument) =>
  doc.levels[0].envelope.wallIds.find((id) => {
    const w = doc.levels[0].walls[id];
    return doc.levels[0].vertices[w.endVertexId].x < doc.levels[0].vertices[w.startVertexId].x;
  })!;
const extended = (roof: SectionRoof, size: { height?: number; depth?: number } = {}, ...more: PlanCommand[]) =>
  [{ type: "addExtension", extension: { id: "x", wallId: north(newHouse(12, 9)), offset: 3.5, width: 5, depth: 3.6, roof, ...size } } as PlanCommand, ...more].reduce(apply, newHouse(12, 9));

describe("roofs by section", () => {
  it("leaves the house's roof as it was and gives an extension its own", () => {
    const plain = model(newHouse(12, 9), "hipped");
    const m = model(extended({ form: "gabled" }, { height: 2.4 }), "hipped");
    expect(m.roofs!.filter((p) => !p.section)).toEqual(plain.roofs);
    const own = m.roofs!.filter((p) => p.section?.id === "x");
    // The gable, and where it runs back into the house's roof.
    expect(own).toHaveLength(2);
    expect(m.wallHeight).toBe(plain.wallHeight);
    // The run back ends where the house's roof has risen over it.
    const back = Math.min(...own.map((p) => p.rect.minY));
    expect(back).toBeLessThan(8);
    expect(back).toBeGreaterThan(4.5);
    const house = m.roofs!.filter((p) => !p.section);
    const ridge = (own[0].rect.minX + own[0].rect.maxX) / 2;
    expect(roofAt(house, { x: ridge, y: back })!).toBeGreaterThanOrEqual(roofAt(own, { x: ridge, y: back + 0.01 })! - 0.01);
  });

  it("keeps a low extension's roof out of the rooms behind it", () => {
    const low = model(extended({ form: "gabled", pitch: 40 }, { height: 2.3 }), "hipped");
    for (const p of low.roofs!.filter((r) => r.section && r.rect.minY < 8.8)) expect(p.z0).toBeCloseTo(2.4);
    const lower = model(extended({ form: "lean_to", pitch: 5 }, { height: 2.3, depth: 1.2 }), "flat");
    expect(lower.roofs!.every((r) => r.section)).toBe(true);
  });

  it("puts a flat extension beside a pitched house, and a pitched one beside a flat house", () => {
    const flat = model(extended({ form: "flat" }), "gabled");
    expect(flat.boxes.filter((b) => b.kind === "roof")).toHaveLength(1);
    expect(flat.boxes.filter((b) => b.kind === "parapet")).toHaveLength(3);
    // Taller than the house, its parapet goes all round and its wall shows over the house.
    const tall = model(extended({ form: "flat" }, { height: 3.4 }), "gabled");
    expect(tall.boxes.filter((b) => b.kind === "parapet")).toHaveLength(4);
    const inner = extensionParts(extended({ form: "flat" }, { height: 3.4 }).levels[0])[0];
    expect(tall.boxes.filter((b) => b.kind === "wall" && b.z0 === 2.4 && b.outward && b.outward.y < 0 && b.wallId === inner.frontWallId).length).toBeGreaterThan(0);
    const pitched = model(extended({ form: "hipped" }), "flat");
    expect(pitched.roofs!.every((r) => r.section)).toBe(true);
    expect(pitched.boxes.filter((b) => b.kind === "parapet")).toHaveLength(4);
  });

  it("keeps a lean-to under the windows of the floor above, which stands on the house alone", () => {
    const doc = extended({ form: "lean_to", pitch: 35 }, { depth: 5 }, { type: "addLevel", lineUp: true });
    const m = model(doc, "hipped");
    const own = m.roofs!.filter((p) => p.section);
    expect(own).toHaveLength(1);
    expect(own[0].rect.minY).toBeCloseTo(8.9);
    expect(roofAt(own, { x: 6, y: 9 })!).toBeLessThanOrEqual(doc.levels[1].elevation + 0.76);
    // The house's own roof is over the upper floor and nowhere else.
    expect(m.roofs!.filter((p) => !p.section).every((p) => p.z0 > 4)).toBe(true);
  });

  it("gives a wing a roof apart from the rest, and leaves it one with the house until then", () => {
    const doc = newOutlineHouse(OUTLINES.L);
    const wing = wingsOf(doc.levels[0])[0];
    const flat = model(apply(doc, { type: "setWingRoof", wallId: wing.wallId, roof: { form: "flat" } }), "gabled");
    expect(flat.boxes.filter((b) => b.kind === "roof")).toHaveLength(1);
    expect(flat.boxes.filter((b) => b.kind === "roof")[0].section).toEqual({ kind: "wing", id: wing.wallId });
    const over = { x: (wing.rect.minX + wing.rect.maxX) / 2, y: (wing.rect.minY + wing.rect.maxY) / 2 };
    expect(roofAt(flat.roofs!, over)).toBeNull();
    expect(roofAt(model(doc, "gabled").roofs!, over)).not.toBeNull();
    const own = model(apply(doc, { type: "setWingRoof", wallId: wing.wallId, roof: { form: "gabled", pitch: 45 } }), "hipped");
    expect(own.roofs!.some((p) => p.section?.kind === "wing" && p.gable)).toBe(true);
  });

  it("roofs a two-storey extension once, over its top storey", () => {
    const low = extended({ form: "gabled" }, {}, { type: "addLevel", lineUp: true });
    const doc = apply(low, { type: "updateExtension", extensionId: "x", changes: { storeys: 2 } });
    const m = model(doc, "hipped");
    const own = m.roofs!.filter((p) => p.section?.id === "x");
    const eaves = doc.levels[1].elevation + 2.4;
    expect(own.length).toBeGreaterThan(0);
    for (const p of own) expect(p.z0).toBeGreaterThanOrEqual(eaves - 1e-6);
    // The ground floor's walls run up to the next floor's, with no roof or gap between them.
    const front = extensionParts(doc.levels[0])[0].frontWallId;
    const up = extensionParts(doc.levels[1])[0].frontWallId;
    const over = m.boxes.filter((b) => b.wallId === up && b.kind === "wall");
    expect(Math.max(...m.boxes.filter((b) => b.wallId === front && b.kind === "wall").map((b) => b.z0 + b.height))).toBeCloseTo(Math.min(...over.map((b) => b.z0)));
    // Its flat roof goes to the top too.
    const flat = model(apply(doc, { type: "updateExtension", extensionId: "x", changes: { roof: { form: "flat" } } }), "hipped");
    expect(flat.boxes.filter((b) => b.kind === "roof").map((b) => b.z0 >= eaves - 0.01)).toEqual([true]);
    const rear = buildElevations(doc, "hipped")[1];
    expect(rear.walls.some((w) => w.z1 > doc.levels[1].elevation + 2)).toBe(true);
  });

  it("shows in the elevations, with the house's wall above it", () => {
    const [front, rear] = buildElevations(extended({ form: "flat" }, { height: 2.3 }), "hipped");
    expect(rear.bands.length).toBeGreaterThan(front.bands.length - 4);
    expect(rear.walls.some((w) => w.z0 === 2.3 && w.z1 === 2.4)).toBe(true);
  });
});
