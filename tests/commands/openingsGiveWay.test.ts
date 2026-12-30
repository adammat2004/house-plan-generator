import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import type { Opening } from "@/domain/plan/types";
import { addWall, apply, AXIS, level, newHouse, reject, rooms } from "../helpers";

const door = (id: string, wallId: string, offset: number, width = 0.9): Opening => ({ id, wallId, kind: "door", offset, width, height: 2.1, hinge: "start", swingSide: "left" });
const window = (id: string, wallId: string, offset: number, width = 1.2): Opening => ({ id, wallId, kind: "window", offset, width, height: 1.2, sillHeight: 0.9 });

describe("doors and windows giving way to a wall that moves", () => {
  /** A wall up the middle at x = 4, and a window in the south wall just east of it. */
  function divided(at: number, width = 1.2) {
    const doc = addWall(newHouse(), "v", [4, AXIS.south], [4, AXIS.north]);
    return apply(doc, { type: "addOpening", opening: window("w", level(doc).envelope.wallIds[0], at, width) });
  }

  it("slides a window along, on its own side, instead of stopping the wall", () => {
    const doc = divided(4.4);
    expect(reject(doc, { type: "moveWall", wallId: "v", delta: 1 })[0].code).toBe("opening-crosses-junction");
    const after = apply(doc, { type: "moveWall", wallId: "v", delta: 1, openingsGiveWay: true });
    expect(validateDocument(after)).toEqual([]);
    const w = level(after).openings.w;
    // Offsets run from the wall's corner at x = 0.15, so the wall's east face is at 4.9.
    expect(w.offset).toBeGreaterThanOrEqual(4.9);
    expect(w.offset).toBeLessThan(5.1);
    expect(w.width).toBe(1.2);
  });

  it("narrows it when the stretch left is short, and refuses when it can't be a window any more", () => {
    const doc = divided(5, 2.2);
    const w = level(apply(doc, { type: "moveWall", wallId: "v", delta: 2, openingsGiveWay: true })).openings.w;
    expect(w.width).toBeLessThan(2.2);
    expect(w.width).toBeGreaterThanOrEqual(0.5);
    expect(reject(doc, { type: "moveWall", wallId: "v", delta: 3.2, openingsGiveWay: true }).length).toBeGreaterThan(0);
  });

  it("leaves openings that aren't in the way alone", () => {
    const doc = divided(6);
    const after = apply(doc, { type: "moveWall", wallId: "v", delta: 1, openingsGiveWay: true });
    expect(level(after).openings.w).toEqual(level(doc).openings.w);
  });
});

describe("taking out a stretch of a wall", () => {
  /** One room south of a wall at y = 5, two rooms north of it. */
  function three() {
    let doc = addWall(newHouse(), "h", [AXIS.west, 5], [AXIS.east, 5]);
    doc = addWall(doc, "v", [4, 5], [4, AXIS.north]);
    doc = apply(doc, { type: "addOpening", opening: door("gone", "h", 1) });
    return apply(doc, { type: "addOpening", opening: door("stays", "h", 5.5) });
  }

  it("joins the rooms either side of it and leaves the rest of the wall, with its door", () => {
    const doc = three();
    const after = apply(doc, { type: "openWall", wallId: "h", from: 0, to: 3.85, idPrefix: "o" });
    expect(validateDocument(after)).toEqual([]);
    expect(rooms(after)).toHaveLength(2);
    expect(Object.keys(level(after).openings)).toEqual(["stays"]);
    const [south, , east] = rooms(doc);
    expect(rooms(after).map((r) => r.id)).toContain(east.id);
    expect(rooms(after).find((r) => r.id === east.id)!.clearArea).toBeCloseTo(east.clearArea, 1);
    expect(rooms(after).find((r) => r.id !== east.id)!.clearArea).toBeGreaterThan(south.clearArea);
  });

  it("won't open an outside wall", () => {
    const doc = three();
    expect(reject(doc, { type: "openWall", wallId: level(doc).envelope.wallIds[0], from: 1, to: 2 }).length).toBeGreaterThan(0);
  });
});
