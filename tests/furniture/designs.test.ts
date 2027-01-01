import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FURNITURE_CATALOG, mountOf } from "@/domain/furniture/catalog";
import { designById, designsFor, FURNITURE_DESIGNS, sizeIn, usualDesign } from "@/domain/furniture/designs";
import { designChanges, designFromWords } from "@/domain/furniture/swap";
import { FURNITURE_KINDS } from "@/domain/plan/schema";
import type { Furniture, FurnitureKind } from "@/domain/plan/types";
import { INTERIOR_STYLES } from "@/domain/project/schema";
import { assetForItem, assetScale, furnitureLibrary, standingHeights } from "@/editor/rendering/assets/manifest";

const piece = (kind: FurnitureKind, more: Partial<Furniture> = {}): Furniture => {
  const { width, depth, height } = FURNITURE_CATALOG[kind];
  return { id: "p", kind, position: { x: 2, y: 2 }, rotation: 0, width, depth, height, ...more };
};
const DESIGNED = FURNITURE_KINDS.filter((k) => designsFor(k).length);

describe("the library of designs", () => {
  it("has a model, a plan picture and a thumbnail for every design", () => {
    expect(furnitureLibrary.map((e) => e.design).sort()).toEqual(FURNITURE_DESIGNS.map((d) => d.id).sort());
    for (const e of furnitureLibrary) {
      for (const url of [e.glb, e.sprite.url, e.thumb]) expect(existsSync(join("public", url)), url).toBe(true);
      expect(statSync(join("public", e.glb)).size).toBe(e.bytes);
      expect(e.bytes, e.design).toBeLessThan(1_000_000);
      expect(e.tris, e.design).toBeLessThanOrEqual(30_000);
      expect(e.size, e.design).toEqual([...designById(e.design)!.size]);
      expect(e.surface, e.design).toBeLessThanOrEqual(e.dims[2] + 0.01);
      expect(e.licence).not.toBe("");
    }
  });

  it("gives every style something of its own for the big pieces", () => {
    for (const kind of ["sofa_3", "armchair", "dining_set_4", "bed_double", "sideboard", "rug", "pendant_light", "wardrobe"] as const) {
      const usual = new Set(INTERIOR_STYLES.map((s) => usualDesign(kind, s)!.id));
      expect(usual.size, kind).toBeGreaterThanOrEqual(7);
    }
  });

  it.each(DESIGNED)("shows a %s of the usual size as a model in every style, at a believable height", (kind) => {
    for (const style of INTERIOR_STYLES) {
      const item = piece(kind);
      const asset = assetForItem(item, style);
      expect(asset?.design, style).toBeTruthy();
      // Small things and pictures keep their shape.
      if (mountOf(kind) !== "floor" && mountOf(kind) !== "rug") {
        const [x, , z] = assetScale(item, asset!);
        expect(x).toBeCloseTo(z, 9);
      }
      expect(standingHeights(item, style).surface).toBeLessThanOrEqual(standingHeights(item, style).height + 0.01);
    }
  });

  it("shows every design at its own size, unstretched", () => {
    for (const d of FURNITURE_DESIGNS) {
      const item = piece(d.kind, { design: d.id, ...sizeIn(d.kind, d) });
      const asset = assetForItem(item, "modern");
      expect(asset?.design).toBe(d.id);
      for (const s of assetScale(item, asset!)) expect(s).toBeCloseTo(1, 9);
    }
  });

  it("keeps a picked design whatever the style, and follows the style without one", () => {
    const leather = piece("sofa_3", { design: "sofa-3-leather" });
    expect(new Set(INTERIOR_STYLES.map((s) => assetForItem(leather, s)?.design))).toEqual(new Set(["sofa-3-leather"]));
    expect(assetForItem(piece("sofa_3"), "modern")?.design).not.toBe(assetForItem(piece("sofa_3"), "traditional")?.design);
  });
});

describe("swapping designs", () => {
  it("keeps a sofa's back where it was", () => {
    const item = piece("sofa_3", { position: { x: 3, y: 4 } });
    const next = { ...item, ...designChanges(item, designById("sofa-3-painted")) } as Furniture;
    expect(next.design).toBe("sofa-3-painted");
    expect(next.position.y + next.depth / 2).toBeCloseTo(4 + item.depth / 2, 6);
  });

  it("finds a design from the user's words", () => {
    expect(designFromWords("sofa_3", "tan leather")?.id).toBe("sofa-3-leather");
    expect(designFromWords("sofa_3", "green velvet")?.id).toBe("sofa-3-velvet");
    expect(designFromWords("sofa_3", "sofa-3-slim")?.id).toBe("sofa-3-slim");
    expect(designFromWords("sofa_3", "inflatable")).toBeNull();
  });
});
