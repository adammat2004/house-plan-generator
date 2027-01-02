import { describe, expect, it } from "vitest";
import { buildRoomFromPhoto, roomPhotoSchema, type RoomPhotoReading } from "@/domain/agent/roomPhoto";
import { roomTools } from "@/domain/agent/roomTools";
import { planSummary } from "@/domain/agent/summary";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { roomBounds } from "@/domain/design/analysis";
import { backDirection, furnitureRect } from "@/domain/furniture/geometry";
import { furnitureIssues } from "@/domain/furniture/issues";
import type { Furniture, PlanDocument } from "@/domain/plan/types";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { apply, envelope, level, newHouse } from "../helpers";

const piece = (kind: RoomPhotoReading["furniture"][number]["kind"], x: number, y: number, rest: Partial<RoomPhotoReading["furniture"][number]> = {}) => ({ kind, x, y, against: null, faces: null, widthM: null, colour: null, top: null, ...rest });

const kitchen = (patch: Partial<RoomPhotoReading> = {}): RoomPhotoReading => ({
  roomType: "kitchen",
  widthM: 4,
  depthM: 5,
  style: "modern",
  walls: "chalk",
  floor: { material: "boards", tone: "dark" },
  windows: [{ wall: "left", along: 0.5, widthM: 1.2, size: "standard" }],
  furniture: [
    piece("kitchen_run", 0.5, 0.95, { against: "back", widthM: 3.9, colour: "navy", top: "marble" }),
    piece("worktop", 0.95, 0.6, { against: "right", widthM: 2.4, colour: "navy", top: "marble" }),
    piece("kitchen_island", 0.4, 0.5, { faces: "back", widthM: 2, colour: "oak", top: "marble" }),
  ],
  fittings: [],
  notMatched: ["bar stools"],
  ...patch,
});

const living = (patch: Partial<RoomPhotoReading> = {}): RoomPhotoReading => ({
  roomType: "living",
  widthM: 4.5,
  depthM: 4.5,
  style: "scandinavian",
  walls: "sage",
  fittings: [],
  floor: { material: "timber", tone: null },
  windows: [],
  furniture: [
    piece("sofa_3", 0.5, 0.9, { against: "back", colour: "green" }),
    piece("coffee_table", 0.5, 0.6, { faces: "front", colour: "walnut" }),
    piece("armchair", 0.12, 0.5, { faces: "right", colour: "mustard" }),
    piece("plant", 0.95, 0.95),
  ],
  notMatched: [],
  ...patch,
});

/** One open room, 5.4 × 5.4 m clear, with a door in the south wall and a window in the west. */
function oneRoom(): { doc: PlanDocument; roomId: string } {
  let doc = newHouse(6, 6);
  const { sides } = envelope(doc);
  doc = apply(doc, { type: "addOpening", opening: { id: "door", wallId: sides.south, kind: "door", offset: 4.5, width: 0.9, height: 2.1, hinge: "start", swingSide: "left" } });
  doc = apply(doc, { type: "addOpening", opening: { id: "win", wallId: sides.west, kind: "window", offset: 2.4, width: 1.2, height: 1.2, sillHeight: 0.9 } });
  return { doc, roomId: Object.keys(level(doc).rooms)[0] };
}

function build(doc: PlanDocument, roomId: string, reading: RoomPhotoReading, prefix = "p-") {
  const out = buildRoomFromPhoto(doc, roomId, reading, prefix);
  if (!out.ok) throw new Error(out.message);
  return out;
}
const items = (doc: PlanDocument) => Object.values(level(doc).furniture);
const one = (doc: PlanDocument, kind: Furniture["kind"]) => items(doc).find((f) => f.kind === kind)!;

describe("building a room from a photo", () => {
  it("builds the kitchen: units along the back wall, more round the corner, an island in front, all in their colours", () => {
    const { doc, roomId } = oneRoom();
    const out = build(doc, roomId, kitchen());
    expect(validateDocument(out.document)).toEqual([]);
    expect(furnitureIssues(level(out.document)).size).toBe(0);
    expect(level(out.document).rooms[roomId]).toMatchObject({ type: "kitchen", name: "Kitchen", wallColour: "chalk", floorMaterial: "boards", floorTone: "dark", interiorStyle: "modern" });
    const [run, more, island] = [one(out.document, "kitchen_run"), one(out.document, "worktop"), one(out.document, "kitchen_island")];
    expect(run).toMatchObject({ colour: "navy", top: "marble" });
    expect(island).toMatchObject({ colour: "oak", top: "marble" });
    // The photo's window is on the left, and this room's is in the west, so the back wall is the north one.
    expect(backDirection(run.rotation)).toEqual({ x: 0, y: 1 });
    expect(backDirection(more.rotation)).toEqual({ x: 1, y: 0 });
    // Units that filled the photo's wall fill this one, and the corner is closed.
    const b = roomBounds(level(out.document), roomId)!;
    expect(run.width).toBeCloseTo(b.maxX - b.minX, 2);
    expect(furnitureRect(more).maxY).toBeCloseTo(furnitureRect(run).minY, 2);
    // Room to work between the units and the island.
    expect(furnitureRect(run).minY - furnitureRect(island).maxY).toBeGreaterThan(0.75);
    expect(out.skipped).toEqual(["bar stools"]);
  });

  it("keeps a sofa group together in a room bigger than the photo's", () => {
    const { doc, roomId } = oneRoom();
    const out = build(doc, roomId, living());
    const [sofa, table, chair] = [one(out.document, "sofa_3"), one(out.document, "coffee_table"), one(out.document, "armchair")];
    expect(sofa.colour).toBe("green");
    const gap = Math.hypot(sofa.position.x - table.position.x, sofa.position.y - table.position.y);
    expect(gap).toBeGreaterThan(0.9);
    expect(gap).toBeLessThan(1.8);
    expect(Math.hypot(chair.position.x - table.position.x, chair.position.y - table.position.y)).toBeLessThan(2.6);
    expect(items(out.document)).toHaveLength(4);
    expect(furnitureIssues(level(out.document)).size).toBe(0);
  });

  it("replaces what was there, so building twice is the same as once", () => {
    const { doc, roomId } = oneRoom();
    const once = build(doc, roomId, kitchen(), "a-");
    const twice = build(once.document, roomId, kitchen(), "b-");
    const bare = (d: PlanDocument) => items(d).map(({ id: _, ...rest }) => (void _, rest));
    expect(bare(twice.document)).toEqual(bare(once.document));
    expect(Object.keys(level(twice.document).openings)).toHaveLength(2);
  });

  it("adds a window the photo has on an outside wall with none", () => {
    const plain = newHouse(6, 6);
    const roomId = Object.keys(level(plain).rooms)[0];
    const out = build(plain, roomId, kitchen());
    expect(Object.values(level(out.document).openings).filter((o) => o.kind === "window")).toHaveLength(1);
    expect(out.matched).toContain("a window where the photo has one");
    expect(validateDocument(out.document)).toEqual([]);
  });

  it("leaves out what doesn't fit and says so, and leaves pinned rooms alone", () => {
    const small = newHouse(3, 3);
    const roomId = Object.keys(level(small).rooms)[0];
    const out = build(small, roomId, living({ furniture: [...living().furniture, piece("dining_set_6", 0.5, 0.3), piece("sofa_3", 0.1, 0.5, { against: "left" })] }));
    expect(out.skipped.some((s) => /no space/.test(s))).toBe(true);
    expect(furnitureIssues(level(out.document)).size).toBe(0);
    const pinned = apply(small, { type: "updateRoom", roomId, changes: { locked: true } });
    expect(buildRoomFromPhoto(pinned, roomId, living(), "x-")).toMatchObject({ ok: false, message: expect.stringMatching(/pinned/) });
  });

  it("copes with numbers that make no sense", () => {
    const { doc, roomId } = oneRoom();
    const odd = living({ widthM: 0, depthM: 900, furniture: [piece("sofa_3", 7, -3, { against: "left", widthM: 40 }), piece("kitchen_run", Number.NaN, 0.5, { against: "back", widthM: -2 })] });
    expect(furnitureIssues(level(build(doc, roomId, odd).document)).size).toBe(0);
  });
});

describe("the assistant's room tools", () => {
  const run = (name: string, doc: PlanDocument, input: unknown) => {
    const tool = roomTools.find((t) => t.name === name)!;
    return tool.run({ document: doc, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, idPrefix: "t-" }, tool.input.parse(input) as never);
  };

  it("builds, recolours and repaints, and the summary shows it", () => {
    const { doc, roomId } = oneRoom();
    const built = run("build_room_from_photo", doc, { roomId, ...roomPhotoSchema.parse(kitchen()) });
    if (!built.ok || built.kind !== "change") throw new Error("not built");
    expect(built.data).toEqual({ notMatched: ["bar stools"] });
    const green = run("set_furniture_colour", built.document, { roomId, kinds: ["kitchen_run", "worktop"], colour: "green", worktop: "oak" });
    if (!green.ok || green.kind !== "change") throw new Error("not coloured");
    expect(one(green.document, "kitchen_run")).toMatchObject({ colour: "green", top: "oak" });
    expect(one(green.document, "kitchen_island").colour).toBe("oak");
    const painted = run("set_room_finishes", green.document, { roomId, walls: "forest", floorTone: "natural" });
    if (!painted.ok || painted.kind !== "change") throw new Error("not painted");
    expect(level(painted.document).rooms[roomId]).toMatchObject({ wallColour: "forest", floorMaterial: "boards" });
    expect(level(painted.document).rooms[roomId]).not.toHaveProperty("floorTone");
    const room = planSummary(painted.document, DEFAULT_BRIEF).floors[0].rooms[0];
    expect(room).toMatchObject({ inside: { walls: "forest", floor: "boards", furniture: expect.arrayContaining(["kitchen_run, green, oak top"]) } });
    expect(run("set_furniture_colour", doc, { roomId, kinds: ["sofa_3"], colour: "red" })).toMatchObject({ ok: false, code: "no-furniture" });
  });
});
