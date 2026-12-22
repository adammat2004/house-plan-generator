import { describe, expect, it } from "vitest";
import { applyCommand, parsePlanDocumentJson, serializePlanDocument, validateDocument, type PlanCommand } from "@/domain/commands";
import { extensionParts, houseOutline, wingsOf } from "@/domain/exterior/extensions";
import type { Id, Level, PlanDocument } from "@/domain/plan/types";
import { newHouse, newOutlineHouse } from "../helpers";
import { OUTLINES } from "../fixtures/outlines";

const run = (doc: PlanDocument, ...commands: PlanCommand[]): PlanDocument =>
  commands.reduce((d, c) => {
    const r = applyCommand(d, c);
    if (!r.ok) throw new Error(r.issues.map((i) => i.message).join(" "));
    expect(validateDocument(r.document)).toEqual([]);
    return r.document;
  }, doc);
const refused = (doc: PlanDocument, c: PlanCommand) => {
  const r = applyCommand(doc, c);
  return r.ok ? null : r.issues[0].message;
};
const ground = (d: PlanDocument): Level => d.levels[0];
const side = (d: PlanDocument, facing: "north" | "south" | "east" | "west") =>
  ground(d).envelope.wallIds.find((id) => {
    const w = ground(d).walls[id];
    const [a, b] = [ground(d).vertices[w.startVertexId], ground(d).vertices[w.endVertexId]];
    return facing === "north" ? b.x < a.x : facing === "south" ? b.x > a.x : facing === "east" ? b.y > a.y : b.y < a.y;
  })!;
const only = (d: PlanDocument) => extensionParts(ground(d))[0];
/** A level without the order things were added in. */
const shape = (l: Level) => ({ ...l, walls: Object.fromEntries(Object.entries(l.walls).sort()), openings: Object.fromEntries(Object.entries(l.openings).sort()), vertices: Object.values(l.vertices).map((v) => `${v.x},${v.y}`).sort(), rooms: Object.keys(l.rooms).sort() });

function house(): { doc: PlanDocument; north: Id } {
  const doc = newHouse(12, 9);
  const north = side(doc, "north");
  return {
    north,
    doc: run(
      doc,
      { type: "addWall", start: { x: 5, y: 0.15 }, end: { x: 5, y: 8.85 }, thickness: 0.1 },
      { type: "addOpening", opening: { id: "w1", kind: "window", wallId: north, offset: 1, width: 1.2, height: 1.2, sillHeight: 0.9 } },
      { type: "addOpening", opening: { id: "w2", kind: "window", wallId: north, offset: 8, width: 1.2, height: 1.2, sillHeight: 0.9 } },
    ),
  };
}

describe("extensions", () => {
  it("stands out from an outside wall as a room of its own, with a way in, and covers what was behind it", () => {
    const { doc, north } = house();
    const next = run(doc, { type: "addExtension", extension: { wallId: north, offset: 0.8, width: 4, depth: 3 } });
    const x = only(next);
    expect(x.width).toBeCloseTo(4);
    expect(x.depth).toBeCloseTo(3);
    expect(x.facing).toBe("north");
    expect(x.rect.minY).toBeCloseTo(9);
    expect(x.rect.maxY).toBeCloseTo(12);
    const l = ground(next);
    expect(Object.keys(l.rooms)).toHaveLength(3);
    expect(l.rooms[x.extension.roomId].name).toBe("Extension");
    expect(l.openings.w1).toBeUndefined();
    expect(l.openings.w2.wallId).toBe(x.beyondWallId);
    expect(Object.values(l.openings).filter((o) => o.wallId === x.innerWallId).map((o) => o.kind)).toEqual(["door"]);
    expect(Object.values(l.openings).some((o) => o.wallId === x.frontWallId && o.kind === "door")).toBe(true);
    expect(houseOutline(l)!.ring).toHaveLength(4);
    // Saved and opened again.
    const loaded = parsePlanDocumentJson(serializePlanDocument(next));
    expect(loaded.ok && loaded.document).toEqual(next);
  });

  it("leaves the house exactly as it was when it goes, wherever it has been", () => {
    const { doc, north } = house();
    let next = run(doc, { type: "addExtension", extension: { id: "x", wallId: north, offset: 0.8, width: 4, depth: 3 } });
    next = run(next, { type: "updateExtension", extensionId: "x", changes: { offset: 6, width: 5 } });
    expect(ground(next).openings.w1).toBeDefined();
    expect(ground(next).openings.w2).toBeUndefined();
    next = run(next, { type: "updateExtension", extensionId: "x", changes: { wallId: side(doc, "east"), offset: 2, height: 3.4 } });
    expect(only(next).facing).toBe("east");
    expect(ground(next).openings.w2).toBeDefined();
    next = run(next, { type: "deleteExtension", extensionId: "x" });
    expect(shape(ground(next))).toEqual(shape(ground(doc)));
  });

  it("keeps what's on it, stretching its windows, as it is resized", () => {
    const { doc, north } = house();
    let next = run(doc, { type: "addExtension", extension: { id: "x", wallId: north, offset: 5.5, width: 5, depth: 3 } });
    const front = only(next).frontWallId;
    next = run(next, { type: "setWallFinish", wallIds: [front], finish: "stone" });
    const glazing = () => Object.values(ground(next).openings).find((o) => o.wallId === front && o.kind === "window")!;
    const was = glazing();
    next = run(next, { type: "updateExtension", extensionId: "x", changes: { width: 4 } });
    expect(glazing().id).toBe(was.id);
    expect(glazing().width).toBeLessThan(was.width);
    next = run(next, { type: "updateExtension", extensionId: "x", changes: { width: 5 } });
    expect(glazing().width).toBeCloseTo(was.width, 1);
    expect(ground(next).walls[front].finish).toBe("stone");
    expect(only(next).frontWallId).toBe(front);
  });

  it("changes size when its own walls are dragged, and follows the house's walls", () => {
    const { doc, north } = house();
    let next = run(doc, { type: "addExtension", extension: { id: "x", wallId: north, offset: 5.5, width: 4, depth: 3 } });
    next = run(next, { type: "moveOutlineEdge", wallId: only(next).frontWallId, outward: 0.5 });
    expect(only(next).depth).toBeCloseTo(3.5);
    next = run(next, { type: "moveOutlineEdge", wallId: only(next).sideBId, outward: 0.5 });
    expect(only(next).width).toBeCloseTo(4.5);
    const x0 = only(next).rect;
    // Either piece of the wall it splits moves the whole wall, and the extension with it.
    next = run(next, { type: "moveOutlineEdge", wallId: only(next).beyondWallId, outward: 1 });
    expect(only(next).rect.minY).toBeCloseTo(x0.minY + 1);
    expect(only(next).rect.minX).toBeCloseTo(x0.minX);
    // An inside wall slides across behind it.
    const inside = Object.values(ground(next).walls).find((w) => w.role === "internal" && w.id !== only(next).innerWallId)!;
    next = run(next, { type: "moveWall", wallId: inside.id, delta: -1.5 });
    expect(refused(next, { type: "deleteWall", wallId: only(next).innerWallId })).toMatch(/joins the extension/);
    expect(refused(next, { type: "addWall", start: { x: 3, y: 10.15 }, end: { x: 3, y: 12 }, thickness: 0.1 })).toMatch(/one room/);
  });

  it("stands beside the floor above, which copies only the house", () => {
    const { doc, north } = house();
    let next = run(doc, { type: "addExtension", extension: { id: "x", wallId: north, offset: 5.5, width: 4, depth: 3, height: 3.5 } }, { type: "addLevel", lineUp: true });
    expect(next.levels[1].envelope.wallIds).toHaveLength(4);
    expect(Object.values(next.levels[1].openings)).toHaveLength(2);
    expect(only(next).height).toBe(3.5);
    next = run(next, { type: "updateLevel", wallHeight: 2.6 });
    expect(only(next).height).toBe(3.5);
    expect(run(next, { type: "removeLevel", levelId: next.levels[1].id }).levels).toHaveLength(1);
  });

  it("takes several on one wall, and copies one", () => {
    const doc = newHouse(14, 9);
    const north = side(doc, "north");
    let next = run(
      doc,
      { type: "addOpening", opening: { id: "w9", kind: "window", wallId: north, offset: 8, width: 1.2, height: 1.2, sillHeight: 0.9 } },
      { type: "addExtension", extension: { id: "a", wallId: north, offset: 7, width: 3, depth: 3, roof: { form: "gabled" } } },
      { type: "addExtension", extension: { wallId: north, offset: 1, copyOf: "a", id: "b" } },
    );
    expect(extensionParts(ground(next)).map((x) => [x.width, x.extension.roof.form])).toEqual([[3, "gabled"], [3, "gabled"]]);
    expect(refused(next, { type: "addExtension", extension: { wallId: extensionParts(ground(next))[0].frontWallId, offset: 0.4, width: 2 } })).toMatch(/not another extension/);
    const lefts = (d: PlanDocument) => Object.fromEntries(extensionParts(ground(d)).map((x) => [x.extension.id, x.rect.minX]));
    const before = lefts(next);
    next = run(next, { type: "moveOutlineEdge", wallId: north, outward: 0.5 });
    expect(lefts(next)).toEqual(before);
    next = run(next, { type: "deleteExtension", extensionId: "b" }, { type: "deleteExtension", extensionId: "a" });
    expect(ground(next).openings.w9.offset).toBeCloseTo(8);
    expect(ground(next).envelope.wallIds).toHaveLength(4);
  });

  it("says why it won't fit, and fits anywhere along a wall whatever meets it inside", () => {
    const { doc, north } = house();
    expect(refused(doc, { type: "addExtension", extension: { wallId: north, offset: 1, width: 13 } })).toMatch(/up to 11.4 m/);
    for (let offset = 0; offset < 8; offset += 0.05) {
      const next = run(doc, { type: "addExtension", extension: { wallId: north, offset, width: 4 } });
      expect(only(next).width).toBeCloseTo(4);
    }
  });
});

describe("wings", () => {
  it("are the arms of a shaped house, apart from its extensions", () => {
    expect(wingsOf(ground(newHouse()))).toEqual([]);
    const l = newOutlineHouse(OUTLINES.L);
    const wings = wingsOf(ground(l));
    expect(wings).toHaveLength(1);
    const next = run(l, { type: "setWingRoof", wallId: wings[0].wallId, roof: { form: "flat" } });
    expect(ground(next).wingRoofs).toEqual({ [wings[0].wallId]: { form: "flat" } });
    expect(refused(l, { type: "setWingRoof", wallId: "nope", roof: { form: "flat" } })).toMatch(/wing/);
    expect(ground(run(next, { type: "setWingRoof", wallId: wings[0].wallId, roof: null })).wingRoofs).toBeUndefined();
  });
});
