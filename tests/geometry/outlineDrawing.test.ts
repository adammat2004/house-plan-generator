import { describe, expect, it } from "vitest";
import { finished, movedCorner, nextCorner, resized, STARTING_SHAPES, withLength } from "@/domain/geometry/outlineDrawing";
import { shellOf } from "@/domain/project/fromOutline";

const O = { x: 0, y: 0 };

describe("drawing an outline by hand", () => {
  it("draws nearly straight and nearly 45° walls exactly so, and leaves other angles alone", () => {
    expect(nextCorner([O], { x: 8.02, y: 0.4 }, 0.3).point).toEqual({ x: 8, y: 0 });
    const diagonal = nextCorner([O], { x: 5, y: 5.2 }, 0.3).point;
    expect(diagonal.x).toBeCloseTo(diagonal.y, 6);
    expect(nextCorner([O], { x: 8, y: 3.04 }, 0.3).point).toEqual({ x: 8, y: 3 });
    expect(nextCorner([O], { x: 8.023, y: 0.4 }, 0.3, { free: true }).point).toEqual({ x: 8.023, y: 0.4 });
  });
  it("draws square to a wall at an angle", () => {
    const end = { x: 6, y: 2.5 };
    const p = nextCorner([O, end], { x: end.x - 2.4, y: end.y + 6.1 }, 0.2).point;
    expect((p.x - end.x) * end.x + (p.y - end.y) * end.y).toBeCloseTo(0, 1);
  });
  it("lines corners up with ones already drawn, and finishes on the first", () => {
    const drawn = [O, { x: 9.3, y: 0 }, { x: 9.3, y: 6 }];
    const next = nextCorner(drawn, { x: 0.15, y: 6.1 }, 0.3);
    expect(next.point).toEqual({ x: 0, y: 6 });
    expect(next.guides).toEqual([O]);
    expect(nextCorner(drawn, { x: 0.2, y: 0.2 }, 0.3).closes).toBe(true);
    expect(nextCorner(drawn.slice(0, 2), { x: 0.2, y: 0.2 }, 0.3).closes).toBe(false);
  });
  it("takes a typed length along the way the pointer is", () => {
    expect(nextCorner([O], { x: 3, y: 0.1 }, 0.3, { length: 12.5 }).point).toEqual({ x: 12.5, y: 0 });
  });
  it("resizes a wall with the wall square to its end, and the house over all", () => {
    const box = [O, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }];
    expect(withLength(box, 0, 12)).toEqual([O, { x: 12, y: 0 }, { x: 12, y: 6 }, { x: 0, y: 6 }]);
    expect(resized(box, { width: 5 })[2]).toEqual({ x: 5, y: 6 });
    expect(movedCorner(box, 2, { x: 13, y: 6.1 }, 0.3).point).toEqual({ x: 13, y: 6 });
  });
  it("starts from shapes that are all houses", () => {
    for (const s of STARTING_SHAPES) {
      expect(finished(s.outline), s.id).toHaveLength(s.outline.length);
      expect(shellOf({ outline: s.outline, garden: "north" }, { id: "x" }).ok, s.id).toBe(true);
    }
  });
});
