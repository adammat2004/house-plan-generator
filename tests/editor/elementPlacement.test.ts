import { describe, expect, it } from "vitest";
import { alongWall, facePoint, nearestWall, offsetFor, outsideAxes, outwardOf } from "@/editor/rendering/three/elementPlacement";
import { apply, envelope, level, newHouse } from "../helpers";

describe("where a dragged porch, chimney or dormer lands", () => {
  const doc = newHouse(12, 9);
  const south = envelope(doc).sides.south;
  const east = envelope(doc).sides.east;
  const axes = outsideAxes(level(doc));
  const axis = axes.get(south)!;

  it("measures along the wall from its outside face", () => {
    const p = facePoint(axis, 3);
    expect(alongWall(axis, p)).toBeCloseTo(3);
    // The face is outside the axis by half the wall.
    const out = outwardOf(axis);
    expect((p.x - axis.start.x) * out.x + (p.y - axis.start.y) * out.y).toBeCloseTo(axis.wall.thickness / 2);
  });

  it("picks the wall a point in front of it or over its eave is nearest", () => {
    const out = outwardOf(axis);
    const front = facePoint(axis, 5);
    expect(nearestWall(axes, { x: front.x + out.x * 1.2, y: front.y + out.y * 1.2 })).toMatchObject({ wallId: south, along: expect.closeTo(5) });
    // Over the roof, a metre in from the eave.
    expect(nearestWall(axes, { x: front.x - out.x, y: front.y - out.y })?.wallId).toBe(south);
    const side = axes.get(east)!;
    const p = facePoint(side, 2);
    expect(nearestWall(axes, p)?.wallId).toBe(east);
    // Far from every wall, nothing.
    expect(nearestWall(axes, { x: front.x + out.x * 20, y: front.y + out.y * 20 })).toBeNull();
  });

  it("keeps it on the wall, snaps to the middle and to a door, else to 5 cm", () => {
    const l = level(doc);
    expect(offsetFor(l, axis, "chimney", 0.9, 3.013)).toBeCloseTo(2.55);
    expect(offsetFor(l, axis, "chimney", 0.9, -4)).toBe(0);
    expect(offsetFor(l, axis, "chimney", 0.9, 40)).toBeCloseTo(axis.length - 0.9);
    expect(offsetFor(l, axis, "porch", 2.4, axis.length / 2 + 0.2)).toBeCloseTo(axis.length / 2 - 1.2);
    const withDoor = apply(doc, { type: "addOpening", opening: { id: "front-door", kind: "door", wallId: south, offset: 2, width: 0.9, height: 2.1, hinge: "start", swingSide: "left" } } as never);
    expect(offsetFor(level(withDoor), axis, "porch", 2.4, 2.6)).toBeCloseTo(1.25);
    // A wall too short for it takes none.
    expect(offsetFor(l, axis, "porch", axis.length + 1, 3)).toBeNull();
  });
});
