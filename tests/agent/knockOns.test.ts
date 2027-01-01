import { describe, expect, it } from "vitest";
import { layoutFaults } from "@/domain/agent/knockOns";
import { createToolRegistry } from "@/domain/agent/registry";
import { builtinTools } from "@/domain/agent/tools";
import type { ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF, normaliseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { roomAtPoint } from "@/domain/design/analysis";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { backDirection, halfExtents } from "@/domain/furniture/geometry";
import { furnitureIssues } from "@/domain/furniture/issues";
import { GRAND_FROM } from "@/domain/furniture/leisure";
import { roomContext } from "@/domain/furniture/layout";
import { levelKeepOut } from "@/domain/geometry/stairs";
import type { Furniture, FurnitureKind, FurnitureRotation, Id, Level, PlanDocument, RoomType } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { addWall, apply, level, newHouse, rooms } from "../helpers";

const registry = createToolRegistry(builtinTools);
let n = 0;
function call(document: PlanDocument, name: string, input: unknown): ToolOutcome {
  const tool = registry.get(name)!;
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, idPrefix: `t${++n}-` }, tool.input.parse(input));
}
function changed(document: PlanDocument, name: string, input: unknown) {
  const out = call(document, name, input);
  if (!out.ok || out.kind !== "change") throw new Error(`${name} failed: ${out.ok ? "not a change" : out.message}`);
  expect(validateDocument(out.document)).toEqual([]);
  return out;
}

const piece = (id: Id, kind: FurnitureKind, x: number, y: number, rotation: FurnitureRotation = 0, more: Partial<Furniture> = {}): Furniture => {
  const { width, depth, height } = FURNITURE_CATALOG[kind];
  return { id, kind, position: { x, y }, rotation, width, depth, height, ...more };
};
const furnish = (doc: PlanDocument, items: Furniture[]) => items.reduce((d, item) => apply(d, { type: "addFurniture", item }), doc);
const usedAs = (doc: PlanDocument, roomId: Id, type: RoomType, name: string) => apply(doc, { type: "updateRoom", roomId, changes: { type, name } });
const door = (doc: PlanDocument, id: Id, wallId: Id, offset: number) => apply(doc, { type: "addOpening", opening: { id, wallId, kind: "door", offset, width: 0.9, height: 2.1, hinge: "start", swingSide: "left" } });

/** Pieces in a wall, a doorway or each other, and wall pieces with no wall at their back. */
function badlyPlaced(doc: PlanDocument, l: Level): Id[] {
  const bad = new Set(furnitureIssues(l, levelKeepOut(doc, l.id)).keys());
  for (const f of Object.values(l.furniture)) {
    const roomId = roomAtPoint(l, f.position);
    const ctx = roomId && roomContext(l, roomId);
    if (!ctx || FURNITURE_CATALOG[f.kind].placement === "free") continue;
    // Seating stands out in a big room, facing the fire or the TV.
    if (ctx.area >= GRAND_FROM && /sofa/.test(f.kind)) continue;
    const back = backDirection(f.rotation);
    const half = halfExtents(f);
    const at = back.x ? f.position.x + back.x * half.x : f.position.y + back.y * half.y;
    const along = back.x ? f.position.y : f.position.x;
    if (!ctx.edges.some((e) => e.normal.x === back.x && e.normal.y === back.y && Math.abs(e.line - at) < 0.12 && along > e.from && along < e.to)) bad.add(f.id);
  }
  return [...bad];
}

/** An 8 × 10 m house: the living room south, the kitchen north with its units on the wall between them. */
function kitchenOnTheSharedWall() {
  let doc = addWall(newHouse(8, 10), "mid", [0.15, 5], [7.85, 5]);
  const [living, kitchen] = rooms(doc);
  doc = usedAs(usedAs(doc, living.id, "living", "Living Room"), kitchen.id, "kitchen", "Kitchen");
  const units = FURNITURE_CATALOG.kitchen_run;
  const fridge = FURNITURE_CATALOG.fridge;
  // Rotation 180 puts a piece's back to the south.
  doc = furnish(doc, [
    piece("units", "kitchen_run", 4, 5.05 + units.depth / 2, 180, { colour: "sage" }),
    piece("fridge", "fridge", 4 + units.width / 2 + fridge.width / 2, 5.05 + fridge.depth / 2, 180),
    piece("sofa", "sofa_3", 4, 0.3 + FURNITURE_CATALOG.sofa_3.depth / 2, 180),
  ]);
  return { doc, living, kitchen };
}

describe("what a layout change leads to", () => {
  it("moves the kitchen units to a wall when the one they stood on goes", () => {
    const { doc, living, kitchen } = kitchenOnTheSharedWall();
    expect(badlyPlaced(doc, level(doc))).toEqual([]);
    const out = changed(doc, "merge_rooms", { roomA: living.id, roomB: kitchen.id });
    const now = level(out.document);
    expect(Object.values(now.rooms)).toMatchObject([{ name: "Kitchen / Living", type: "kitchen_dining" }]);
    expect(badlyPlaced(out.document, now)).toEqual([]);
    // The same units, colour and all, in the half that was the kitchen, with the fridge beside them.
    expect(now.furniture.units).toMatchObject({ kind: "kitchen_run", colour: "sage" });
    expect(now.furniture.units.position.y).toBeGreaterThan(5);
    expect(Math.hypot(now.furniture.units.position.x - now.furniture.fridge.position.x, now.furniture.units.position.y - now.furniture.fridge.position.y)).toBeLessThan(3);
    // What the change didn't disturb stays.
    expect(now.furniture.sofa).toEqual(level(doc).furniture.sofa);
    expect(out.summary).toMatch(/kitchen units were moved to stand against the (north|east|west) wall/);
  });

  it("adds nothing to a house with no furniture", () => {
    const doc = addWall(newHouse(8, 10), "mid", [0.15, 5], [7.85, 5]);
    const [a, b] = rooms(doc);
    expect(level(changed(doc, "merge_rooms", { roomA: a.id, roomB: b.id }).document).furniture).toEqual({});
  });

  it("puts a new door where it opens into nothing, and leaves the furniture alone", () => {
    const { doc, living, kitchen } = kitchenOnTheSharedWall();
    const out = changed(doc, "add_door", { roomId: living.id, toRoomId: kitchen.id });
    expect(level(out.document).furniture).toEqual(level(doc).furniture);
    expect(furnitureIssues(level(out.document)).size).toBe(0);
  });

  it("swaps the furniture when two rooms swap uses", () => {
    const { doc, living, kitchen } = kitchenOnTheSharedWall();
    const now = level(changed(doc, "swap_rooms", { roomA: living.id, roomB: kitchen.id }).document);
    expect(roomAtPoint(now, now.furniture.units.position)).toBe(living.id);
    expect(roomAtPoint(now, now.furniture.sofa.position)).toBe(kitchen.id);
  });

  it("refits a room for a new use, and tells the model the house lost its kitchen", () => {
    const { doc, kitchen } = kitchenOnTheSharedWall();
    const out = changed(doc, "set_room_type", { roomId: kitchen.id, type: "bedroom", name: "Bedroom" });
    const kinds = Object.values(level(out.document).furniture).filter((f) => roomAtPoint(level(out.document), f.position) === kitchen.id).map((f) => f.kind);
    expect(kinds).not.toContain("kitchen_run");
    expect(kinds.some((k) => k.startsWith("bed_"))).toBe(true);
    expect(out.data?.leftToPutRight).toEqual(expect.arrayContaining([expect.stringMatching(/no kitchen/)]));
  });

  it("fits out a new WC, and only in a furnished house", () => {
    const { doc, living } = kitchenOnTheSharedWall();
    const out = changed(doc, "add_room", { fromRoomId: living.id, corner: "north_east", widthM: 1.2, depthM: 1.8, type: "wc" });
    const { newRoomId } = out.data as { newRoomId: Id };
    const l = level(out.document);
    expect(Object.values(l.furniture).filter((f) => roomAtPoint(l, f.position) === newRoomId).map((f) => f.kind).sort()).toEqual(["basin", "toilet"]);
  });

  it("leaves pinned rooms as they are", () => {
    const { doc, living, kitchen } = kitchenOnTheSharedWall();
    const pinned = apply(doc, { type: "updateRoom", roomId: living.id, changes: { locked: true } });
    const out = changed(pinned, "set_room_type", { roomId: kitchen.id, type: "bedroom" });
    expect(level(out.document).furniture.sofa).toEqual(level(doc).furniture.sofa);
  });

  it("hands back a room left with no door, once", () => {
    let { doc } = kitchenOnTheSharedWall();
    doc = door(doc, "front", Object.values(level(doc).walls).find((w) => w.role !== "internal")!.id, 1);
    doc = door(doc, "between", "mid", 0.4);
    const out = changed(doc, "remove_opening", { openingId: "between" });
    expect(out.data?.leftToPutRight).toEqual([expect.stringMatching(/no door to the rest of the house/)]);
    expect(layoutFaults(doc).size).toBeLessThan(layoutFaults(out.document).size);
  });

  it("names the rooms a door joined, and notices rooms left with only a way in from outside", () => {
    let { doc } = kitchenOnTheSharedWall();
    const wall = Object.values(level(doc).walls).filter((w) => w.role !== "internal");
    wall.forEach((w, i) => (doc = door(doc, `out${i}`, w.id, 1)));
    doc = door(doc, "between", "mid", 0.4);
    const [living, kitchen] = rooms(doc);
    const out = changed(doc, "remove_opening", { openingId: "between" });
    expect(out.summary).toContain("between living room and kitchen");
    expect([...out.roomIds].sort()).toEqual([living.id, kitchen.id].sort());
    expect(out.data?.leftToPutRight).toEqual([expect.stringMatching(/only be reached by going outside/)]);
  });

  it("says a door came out of the room it was in when its wall runs past others", () => {
    let doc = addWall(newHouse(8, 10), "mid", [0.15, 5], [7.85, 5]);
    doc = addWall(doc, "split", [4, 5], [4, 9.85]);
    const [south, west, east] = rooms(doc);
    for (const [r, name] of [[south, "Hall"], [west, "Bedroom 2"], [east, "Kitchen"]] as const) doc = usedAs(doc, r.id, "unspecified", name);
    doc = door(doc, "d", "mid", 5);
    expect(changed(doc, "remove_opening", { openingId: "d" }).summary).toMatch(/between (hall and kitchen|kitchen and hall)/);
  });

  it("notices an ensuite that no longer opens off a bedroom", () => {
    let doc = addWall(newHouse(8, 10), "mid", [0.15, 5], [7.85, 5]);
    const [room, ensuite] = rooms(doc);
    doc = door(usedAs(usedAs(doc, room.id, "bedroom", "Bedroom"), ensuite.id, "ensuite", "Ensuite"), "d", "mid", 3);
    const out = changed(doc, "set_room_type", { roomId: room.id, type: "living", name: "Living Room" });
    expect(out.data?.leftToPutRight).toEqual(expect.arrayContaining(["Ensuite opens off Living Room, not a bedroom."]));
  });

  it("says so when a resize would swallow the next room, and never breaks", () => {
    const { doc, living } = kitchenOnTheSharedWall();
    for (const depthM of [9, 9.4, 12]) expect(call(doc, "resize_room", { roomId: living.id, depthM }).ok).toBe(false);
  });

  it("leaves no furniture floating or blocking a door in generated houses", () => {
    for (const bedrooms of [2, 4]) {
      const made = projectFromRooms(normaliseBrief({ ...DEFAULT_BRIEF, bedrooms }), { id: "p", idPrefix: "p", now: "", name: "Home", count: 2 });
      if (!made.ok) throw new Error(made.message);
      for (const { document: doc } of made.project.plans) {
        for (const l of doc.levels) {
          const before = new Set(badlyPlaced(doc, l));
          const list = Object.values(l.rooms);
          const asks = list.flatMap((a, i) => list.slice(i + 1).flatMap((b) => [["merge_rooms", { roomA: a.id, roomB: b.id }], ["add_door", { roomId: a.id, toRoomId: b.id }]] as const));
          for (const [name, input] of [...asks, ...list.map((r) => ["improve_room", { roomId: r.id, goal: "make_open_plan" }] as const)]) {
            const out = call(doc, name, input);
            if (!out.ok || out.kind !== "change") continue;
            const now = out.document.levels.find((x) => x.id === l.id)!;
            expect(badlyPlaced(out.document, now).filter((id) => !before.has(id)), out.summary).toEqual([]);
          }
        }
      }
    }
  }, 60_000);
});
