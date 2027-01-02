import { describe, expect, it } from "vitest";
import { applyCommand, parsePlanDocumentJson, serializePlanDocument, validateDocument, type PlanCommand } from "@/domain/commands";
import { extensionStoreys, extensionTop, storeysOf } from "@/domain/exterior/extensions";
import type { Id, Level, PlanDocument } from "@/domain/plan/types";
import { newHouse } from "../helpers";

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
const north = (l: Level): Id => l.envelope.wallIds.find((id) => l.vertices[l.walls[id].endVertexId].x < l.vertices[l.walls[id].startVertexId].x)!;
const shape = (l: Level) => ({ walls: Object.keys(l.walls).sort(), openings: Object.entries(l.openings).sort(), rooms: Object.keys(l.rooms).sort(), corners: Object.values(l.vertices).map((v) => `${v.x},${v.y}`).sort() });

/** Two floors, 12 by 9 m, the upper one with a landing at the back in the middle between two bedrooms. */
function house(floors = 2): PlanDocument {
  let doc = newHouse(12, 9);
  for (let i = 1; i < floors; i++) doc = run(doc, { type: "addLevel" });
  const levelId = doc.levels[floors - 1].id;
  if (floors > 1)
    doc = run(
      doc,
      { type: "addOpening", levelId, opening: { id: "up1", kind: "window", wallId: north(doc.levels[floors - 1]), offset: 5, width: 1, height: 1.1, sillHeight: 1, style: "sash" } },
      { type: "addWall", levelId, start: { x: 5, y: 0.15 }, end: { x: 5, y: 8.85 }, thickness: 0.1 },
      { type: "addWall", levelId, start: { x: 7, y: 0.15 }, end: { x: 7, y: 8.85 }, thickness: 0.1 },
    );
  for (const r of Object.values(doc.levels[floors - 1].rooms)) doc = run(doc, { type: "updateRoom", roomId: r.id, changes: { type: r.seed.x > 5 && r.seed.x < 7 ? "hall" : "bedroom" } });
  return doc;
}
const add = (doc: PlanDocument, storeys = 2, more = {}): PlanCommand => ({ type: "addExtension", extension: { id: "x", wallId: north(doc.levels[0]), offset: 3, width: 5, depth: 4, storeys, ...more } });

describe("extensions of several storeys", () => {
  it("has a room on each floor, one over the other, reached from the landing", () => {
    const doc = house();
    const next = run(doc, add(doc));
    const [low, high] = extensionStoreys(next, "x");
    expect(high.rect).toEqual(low.rect);
    expect(high.extension.base).toBe("x");
    const up = next.levels[1];
    const door = Object.values(up.openings).find((o) => o.wallId === high.innerWallId)!;
    const p = up.vertices[up.walls[high.innerWallId].startVertexId].x - door.offset - door.width / 2;
    expect(p).toBeGreaterThan(5);
    expect(p).toBeLessThan(7);
    expect(up.rooms[high.extension.roomId].type).toBe("bedroom");
    // Windows like the house's own up there, and the one it covers put away.
    const front = Object.values(up.openings).filter((o) => o.wallId === high.frontWallId);
    expect(front).toHaveLength(2);
    expect(front[0]).toMatchObject({ kind: "window", height: 1.1, sillHeight: 1, style: "sash" });
    expect(up.openings.up1).toBeUndefined();
    expect(extensionTop(next, "x")).toBeCloseTo(next.levels[1].elevation + up.defaultWallHeight);
    const loaded = parsePlanDocumentJson(serializePlanDocument(next));
    expect(loaded.ok && loaded.document).toEqual(next);
  });

  it("moves, grows and goes as one, and leaves the house as it was", () => {
    const doc = house();
    let next = run(doc, add(doc), { type: "updateExtension", extensionId: "x", changes: { offset: 1, width: 6, depth: 5, height: 2.8 } });
    let all = extensionStoreys(next, "x");
    expect(all.map((x) => [x.width, x.depth])).toEqual([[6, 5], [6, 5]]);
    expect(all[1].rect).toEqual(all[0].rect);
    expect(all.map((x) => x.height)).toEqual([next.levels[0].defaultWallHeight, 2.8]);
    const east = doc.levels[0].envelope.wallIds[1];
    next = run(next, { type: "updateExtension", extensionId: all[1].extension.id, changes: { wallId: east, offset: 2, roof: { form: "gabled" } } });
    all = extensionStoreys(next, "x");
    expect(all.map((x) => [x.facing, x.extension.roof.form])).toEqual([["east", "gabled"], ["east", "gabled"]]);
    next = run(next, { type: "deleteExtension", extensionId: "x" });
    expect(next.levels.map(shape)).toEqual(doc.levels.map(shape));
  });

  it("goes up and down a storey, keeping what's in the rest", () => {
    const doc = house(3);
    let next = run(doc, add(doc, 1), { type: "updateExtension", extensionId: "x", changes: { storeys: 3 } });
    expect(storeysOf(next, "x")).toBe(3);
    const before = extensionStoreys(next, "x").map((x) => x.extension.roomId);
    next = run(next, { type: "updateExtension", extensionId: "x", changes: { storeys: 2 } });
    expect(extensionStoreys(next, "x").map((x) => x.extension.roomId)).toEqual(before.slice(0, 2));
    expect(refused(next, { type: "updateExtension", extensionId: "x", changes: { storeys: 4 } })).toMatch(/at most 3 storeys/);
    const low = run(doc.levels.length ? house(1) : doc);
    expect(refused(low, add(low, 2))).toMatch(/Add a floor to the house first/);
  });

  it("follows the house as its walls move and its floors come and go", () => {
    const doc = house();
    let next = run(doc, add(doc));
    next = run(next, { type: "moveOutlineEdge", wallId: extensionStoreys(next, "x")[0].hostWallId, outward: -1 });
    let all = extensionStoreys(next, "x");
    expect(all.map((x) => x.rect.minY)).toEqual([8, 8]);
    // A new floor goes over the house, not the extension; taking off the one it reaches takes its storey too.
    next = run(next, { type: "addLevel", lineUp: true });
    expect(storeysOf(next, "x")).toBe(2);
    expect(next.levels[2].extensions).toBeUndefined();
    next = run(next, { type: "updateLevel", levelId: next.levels[0].id, wallHeight: 2.7 });
    expect(extensionStoreys(next, "x")[0].height).toBe(2.7);
    next = run(next, { type: "removeLevel", levelId: next.levels[2].id }, { type: "removeLevel", levelId: next.levels[1].id });
    all = extensionStoreys(next, "x");
    expect(all).toHaveLength(1);
  });

  it("takes a pull on an upstairs wall as one on the whole extension", () => {
    const doc = house();
    let next = run(doc, add(doc));
    const up = extensionStoreys(next, "x")[1];
    next = run(next, { type: "moveOutlineEdge", wallId: up.frontWallId, outward: 0.5 }, { type: "moveOutlineEdge", wallId: up.sideAId, outward: 0.5 });
    expect(extensionStoreys(next, "x").map((x) => [x.width, x.depth, x.offset])).toEqual([[5.5, 4.5, 2.5], [5.5, 4.5, 2.5]]);
    expect(refused(next, { type: "updateWall", wallId: extensionStoreys(next, "x")[0].frontWallId, height: 3 })).toMatch(/next storey/);
  });

  it("slides clear of the walls inside on every floor, and can't go where the floor above is set back", () => {
    const doc = house();
    const next = run(doc, add(doc, 2, { offset: 3.1, width: 1.9 + 0.3 }));
    const [low, high] = extensionStoreys(next, "x");
    expect(high.rect).toEqual(low.rect);
    const back = run(doc, { type: "moveOutlineEdge", wallId: north(doc.levels[1]), outward: -2 });
    expect(refused(back, add(back))).toMatch(/doesn't come out as far/);
    expect(refused(back, add(back, 1))).toBeNull();
  });

  it("copies every storey", () => {
    const doc = house();
    const next = run(doc, add(doc), { type: "addExtension", extension: { id: "y", copyOf: "x", wallId: doc.levels[0].envelope.wallIds[1], offset: 2 } });
    expect(storeysOf(next, "y")).toBe(2);
    expect(extensionStoreys(next, "y").map((x) => x.width)).toEqual([5, 5]);
    expect(run(next, { type: "deleteExtension", extensionId: "x" }).levels[1].extensions).toBeDefined();
  });
});
