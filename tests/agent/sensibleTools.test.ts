import { describe, expect, it } from "vitest";
import { exteriorTools } from "@/domain/agent/exteriorTools";
import { layoutFaults, tidyByHand } from "@/domain/agent/knockOns";
import { createToolRegistry } from "@/domain/agent/registry";
import { builtinTools } from "@/domain/agent/tools";
import type { ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF, normaliseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { addFilledFloor } from "@/domain/design/fillFloor";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import type { Furniture, PlanDocument } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { addWall, apply, level, newHouse, rooms } from "../helpers";

const registry = createToolRegistry([...builtinTools, ...exteriorTools]);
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
const refused = (document: PlanDocument, name: string, input: unknown) => {
  const out = call(document, name, input);
  if (out.ok) throw new Error(`${name} should have been refused`);
  return out.message;
};
function generated(bedrooms: number, storeys: 1 | 2 = 1): PlanDocument {
  const made = projectFromRooms(normaliseBrief({ ...DEFAULT_BRIEF, bedrooms, storeys }), { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
  if (!made.ok) throw new Error(made.message);
  // The first plan is the empty shell.
  return made.project.plans[1].document;
}
/** One room south of a wall at y = 5, two rooms north of it, split at x = 4. */
function three() {
  const doc = addWall(newHouse(), "h", [0.15, 5], [7.85, 5]);
  return addWall(doc, "v", [4, 5], [4, 9.85]);
}

describe("chat tools that used to give illogical results", () => {
  it("joins two rooms whose wall runs on past a third, which stays as it was", () => {
    const doc = three();
    const [south, west, east] = rooms(doc);
    const out = changed(doc, "merge_rooms", { roomA: south.id, roomB: west.id });
    expect(rooms(out.document)).toHaveLength(2);
    expect(rooms(out.document).find((r) => r.id === east.id)?.clearArea).toBeCloseTo(east.clearArea, 1);
  });

  it("renames a plainly named room for its new use, but not one the user named", () => {
    const [south] = rooms(three());
    const named = (name: string) => apply(three(), { type: "updateRoom", roomId: south.id, changes: { type: "bedroom", name } });
    expect(level(changed(named("Bedroom 2"), "set_room_type", { roomId: south.id, type: "office" }).document).rooms[south.id].name).not.toMatch(/bedroom/i);
    expect(level(changed(named("Rosie's den"), "set_room_type", { roomId: south.id, type: "office" }).document).rooms[south.id].name).toBe("Rosie's den");
    expect(refused(named("Bedroom 2"), "set_room_type", { roomId: south.id, type: "bedroom" })).toMatch(/already/);
  });

  it("finds a corner for a new room itself, and leaves both rooms with their names and a door between", () => {
    const doc = apply(three(), { type: "updateRoom", roomId: rooms(three())[0].id, changes: { type: "living", name: "Living Room" } });
    const [living] = rooms(doc);
    const out = changed(doc, "add_room", { fromRoomId: living.id, widthM: 1.2, depthM: 1.8, type: "wc" });
    const now = Object.values(level(out.document).rooms);
    expect(now).toHaveLength(4);
    expect(now.find((r) => r.id === living.id)).toMatchObject({ name: "Living Room", type: "living" });
    expect(now.filter((r) => r.type === "wc")).toHaveLength(1);
    expect(Object.values(level(out.document).openings).filter((o) => o.kind === "door")).toHaveLength(1);
  });

  it("won't put a door in an upstairs outside wall, and says what to do instead", () => {
    const doc = generated(4, 2);
    const upstairs = Object.values(doc.levels[1].rooms).find((r) => r.type === "bedroom")!;
    for (const side of ["north", "south", "east", "west"]) expect(refused(doc, "add_door", { roomId: upstairs.id, side })).toMatch(/add_balcony/);
  });

  it("only puts a porch where there's a door for it, unless asked", () => {
    const doc = apply(newHouse(), { type: "addOpening", opening: { id: "front", wallId: level(newHouse()).envelope.wallIds[0], kind: "door", offset: 3, width: 1, height: 2.1, hinge: "start", swingSide: "left" } });
    changed(doc, "add_porch", { side: "south" });
    expect(refused(doc, "add_porch", { side: "north" })).toMatch(/south/);
    const asked = changed(doc, "add_porch", { side: "north", withoutDoor: true });
    expect([...layoutFaults(asked.document).values()]).toContain("The porch has no door under it.");
  });

  it("gives new bathrooms upstairs small high windows", () => {
    const added = addFilledFloor(generated(3), "new");
    if (!added.ok) throw new Error("no floor");
    const top = added.document.levels[1];
    expect(Object.values(top.rooms).some((r) => r.type === "bathroom")).toBe(true);
    expect([...layoutFaults(added.document).values()].filter((t) => /window/i.test(t))).toEqual([]);
  });
});

describe("tidying up after an edit made by hand", () => {
  const piece = (id: string, kind: Furniture["kind"], x: number, y: number, rotation: Furniture["rotation"] = 0): Furniture => {
    const { width, depth, height } = FURNITURE_CATALOG[kind];
    return { id, kind, position: { x, y }, rotation, width, depth, height };
  };
  /** A kitchen north of a wall at y = 5, with its units on that wall. */
  function kitchen() {
    let doc = addWall(newHouse(), "mid", [0.15, 5], [7.85, 5]);
    const [living, kit] = rooms(doc);
    doc = apply(doc, { type: "updateRoom", roomId: living.id, changes: { type: "living", name: "Living Room" } });
    doc = apply(doc, { type: "updateRoom", roomId: kit.id, changes: { type: "kitchen", name: "Kitchen" } });
    return apply(doc, { type: "addFurniture", item: piece("units", "kitchen_run", 3, 5.05 + FURNITURE_CATALOG.kitchen_run.depth / 2, 180) });
  }

  it("moves kitchen units to a wall when theirs is taken out, and says so", () => {
    const before = kitchen();
    const { document, note } = tidyByHand(before, apply(before, { type: "deleteWall", wallId: "mid" }), "h");
    const units = level(document).furniture.units;
    expect(units.position).not.toEqual(level(before).furniture.units.position);
    expect(note).toMatch(/kitchen units were moved/);
    expect(validateDocument(document)).toEqual([]);
  });

  it("changes nothing and says nothing when the edit broke nothing", () => {
    const before = kitchen();
    const after = apply(before, { type: "moveWall", wallId: "mid", delta: -0.5 });
    const { document, note } = tidyByHand(before, after, "h");
    expect(document).toBe(after);
    expect(note).toBe("");
  });

  it("never takes a piece away, even with nowhere good to put it", () => {
    let before = kitchen();
    before = addWall(before, "side", [1.6, 5], [1.6, 9.85]);
    before = apply(before, { type: "addFurniture", item: piece("bed", "bed_king", 0.95, 8) });
    const { document } = tidyByHand(before, apply(before, { type: "moveWall", wallId: "side", delta: -0.4 }), "h");
    expect(Object.keys(level(document).furniture).sort()).toEqual(["bed", "units"]);
  });

  it("says which rooms went when one wall divided several, and keeps the bed that was in one", () => {
    let before = kitchen();
    before = addWall(before, "split", [5, 5], [5, 9.85]);
    const bedroom = rooms(before).find((r) => !/Kitchen|Living/.test(r.name))!;
    before = apply(before, { type: "updateRoom", roomId: bedroom.id, changes: { type: "bedroom", name: "Bedroom 1" } });
    before = apply(before, { type: "addFurniture", item: piece("bed", "bed_double", 6.5, 9.7 - FURNITURE_CATALOG.bed_double.depth / 2) });
    const { document, note } = tidyByHand(before, apply(before, { type: "deleteWall", wallId: "mid" }), "h");
    expect(rooms(document)).toHaveLength(1);
    expect(note).toMatch(/ and .* are now part of /);
    // It stood well where it was, so it stays there.
    expect(level(document).furniture.bed).toEqual(level(before).furniture.bed);
  });
});
