import { describe, expect, it } from "vitest";
import type { Furniture, PlanDocument } from "@/domain/plan/types";
import { buildHouseModel } from "@/editor/rendering/three/houseModel";
import { buildInteriors } from "@/editor/rendering/three/interiorModel";
import { recolourPixels, woodness } from "@/editor/rendering/three/recolour";
import { FURNITURE_COLOUR_SWATCH, WORKTOP_SWATCH } from "@/domain/interior/furnitureColours";
import { apply, level, newHouse } from "../helpers";

const modelOf = (doc: PlanDocument) => buildHouseModel(level(doc), { cutaway: false, roof: false, dimensions: false, landscape: false, furniture: true });
const run: Furniture = { id: "run", kind: "kitchen_run", position: { x: 5, y: 5 }, rotation: 0, width: 3, depth: 0.6, height: 0.9 };

describe("furniture in its own colours", () => {
  it("draws kitchen units' doors and worktop in theirs, in every part of the kitchen", () => {
    const doc = apply(newHouse(), { type: "addFurniture", item: { ...run, colour: "navy", top: "marble" } });
    const boxes = modelOf(doc).boxes.filter((b) => b.furnitureId === "run");
    expect(boxes.some((b) => b.colour === FURNITURE_COLOUR_SWATCH.navy.shade)).toBe(true);
    expect(boxes.some((b) => b.colour === WORKTOP_SWATCH.marble.shade)).toBe(true);
    const fronts = buildInteriors(doc).flatMap((r) => [...r.decor, ...r.fittings]).filter((d) => d.tone === "front");
    expect(fronts.length).toBeGreaterThan(0);
    expect(new Set(fronts.map((d) => d.colour))).toEqual(new Set([FURNITURE_COLOUR_SWATCH.navy.shade]));
    // Without one, the style decides as before.
    const plain = modelOf(apply(newHouse(), { type: "addFurniture", item: run })).boxes.filter((b) => b.furnitureId === "run");
    expect(plain.every((b) => b.colour === undefined)).toBe(true);
  });

  it("passes a floor's tone on", () => {
    const doc = newHouse();
    const roomId = Object.keys(level(doc).rooms)[0];
    const dark = apply(doc, { type: "updateRoom", roomId, changes: { floorMaterial: "boards", floorTone: "dark" } });
    expect(modelOf(dark).floors.some((f) => f.tone === "dark")).toBe(true);
  });

  it("recolours a model's fabric and leaves its wooden legs, keeping light and dark", () => {
    expect(woodness(190, 140, 90)).toBeGreaterThan(0.9);
    expect(woodness(200, 195, 188)).toBe(0);
    const texels: number[] = [];
    for (let i = 0; i < 64; i++) texels.push(200, 195, 188, 255);
    texels.push(100, 98, 94, 255, 190, 140, 90, 255);
    const data = new Uint8ClampedArray(texels);
    recolourPixels(data, "#2c3e58", "fabric");
    const at = (i: number) => [...data.slice(i * 4, i * 4 + 3)];
    expect(at(0)[2]).toBeGreaterThan(at(0)[0]);
    expect(at(64)[2]).toBeLessThan(at(0)[2] * 0.65);
    expect(at(65)).toEqual([190, 140, 90]);
  });
});
