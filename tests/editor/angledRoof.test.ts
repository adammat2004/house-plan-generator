import { describe, expect, it } from "vitest";
import { normalizeRing } from "@/domain/geometry/outline";
import { pointInRing, ringSignedArea, type Ring } from "@/domain/geometry/polygons";
import { convexParts } from "@/editor/rendering/three/angledRoof";
import { hippedRoof, roofHeight, roofSurfaces, roofTop, roofTriangles } from "@/editor/rendering/three/roofModel";
import { platesOver } from "@/editor/rendering/three/plates";

const ring = (...p: Array<[number, number]>): Ring => normalizeRing(p.map(([x, y]) => ({ x, y })));
const SHAPES: Record<string, Ring> = {
  triangle: ring([0, 0], [14, 0], [5, 11]),
  hexagon: ring([4, 0], [12, 0], [16, 7], [12, 14], [4, 14], [0, 7]),
  arrow: ring([0, 0], [10, 6], [20, 0], [20, 9], [10, 16], [0, 9]),
  "bent L": ring([0, 0], [16, 0], [16, 8], [9, 8], [4, 16], [-3, 12]),
  chamfered: ring([0, 0], [12, 0], [15, 3], [15, 10], [0, 10]),
};

/** Points spread over a ring's box that are inside it. */
function* over(outline: Ring, step = 0.37) {
  const [xs, ys] = [outline.map((p) => p.x), outline.map((p) => p.y)];
  for (let x = Math.min(...xs) + 0.013; x < Math.max(...xs); x += step) for (let y = Math.min(...ys) + 0.017; y < Math.max(...ys); y += step) if (pointInRing(outline, { x, y })) yield { x, y };
}

describe("the roof of a house with walls at an angle", () => {
  for (const [name, outline] of Object.entries(SHAPES)) {
    it(`cuts a ${name} into convex parts that cover it and go no further`, () => {
      const parts = convexParts(outline);
      for (const part of parts) {
        expect(ringSignedArea(part)).toBeGreaterThan(0);
        part.forEach((b, i) => {
          const [a, c] = [part[(i - 1 + part.length) % part.length], part[(i + 1) % part.length]];
          expect((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)).toBeGreaterThan(-1e-3);
        });
        for (const p of over(part, 0.9)) expect(pointInRing(outline, p) || outline.some((a, i) => nearSide(a, outline[(i + 1) % outline.length], p))).toBe(true);
      }
      for (const p of over(outline)) expect(parts.some((part) => pointInRing(part, p))).toBe(true);
    });

    it(`hips a ${name} up from every eave, with its slopes where its heights are`, () => {
      const pieces = hippedRoof(outline, 2.7);
      const surfaces = roofSurfaces(pieces);
      const top = roofTop(pieces);
      expect(top).toBeGreaterThan(3);
      for (const p of over(outline, 0.9)) {
        const height = Math.max(...pieces.filter((r) => pointInRing(r.ring!, p)).map((r) => roofHeight(r, p.x, p.y)));
        expect(height).toBeLessThanOrEqual(top + 1e-6);
        const drawn = Math.max(...surfaces.slopes.filter((s) => s.polygons.some((g) => pointInRing(g.outer, p) && !g.holes.some((h) => pointInRing(h, p)))).map((s) => s.a * p.x + s.b * p.y + s.c));
        expect(drawn).toBeCloseTo(height, 2);
      }
      // Closed and right way out: each piece holds a volume.
      for (const piece of pieces) {
        const volume = roofTriangles(piece).reduce((v, [a, b, c]) => v + (a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)) / 6, 0);
        expect(volume).toBeGreaterThan(0);
      }
    });
  }
  it("covers floors at an angle with one shape, and right-angled ones with rectangles", () => {
    expect(platesOver(SHAPES.hexagon)).toHaveLength(1);
    expect(platesOver(SHAPES.hexagon)[0].shape!.outer).toHaveLength(6);
    expect(platesOver(SHAPES.hexagon, [{ minX: 6, maxX: 8, minY: 6, maxY: 9 }])[0].shape!.holes).toHaveLength(1);
    expect(platesOver(ring([0, 0], [8, 0], [8, 6], [0, 6]))).toEqual([{ rect: { minX: 0, minY: 0, maxX: 8, maxY: 6 } }]);
  });
});

function nearSide(a: { x: number; y: number }, b: { x: number; y: number }, p: { x: number; y: number }) {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l < 1e-3;
}
