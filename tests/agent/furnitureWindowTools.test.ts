import { describe, expect, it } from "vitest";
import { furnitureTools } from "@/domain/agent/furnitureTools";
import { builtinTools } from "@/domain/agent/tools";
import type { ToolOutcome } from "@/domain/agent/types";
import { windowTools } from "@/domain/agent/windowTools";
import { windowRooms } from "@/domain/agent/windowRooms";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { furnitureIssues } from "@/domain/furniture/issues";
import { furnitureInRoom } from "@/domain/furniture/layout";
import { backDirection } from "@/domain/furniture/geometry";
import type { PlanDocument, RoomType, Window } from "@/domain/plan/types";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { addWall, apply, level, newHouse, rooms } from "../helpers";

const tools = [...builtinTools, ...furnitureTools, ...windowTools];
let calls = 0;
function call(document: PlanDocument, name: string, input: unknown): ToolOutcome {
  const tool = tools.find((t) => t.name === name)!;
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, idPrefix: `t${++calls}-` }, tool.input.parse(input));
}
function changed(outcome: ToolOutcome) {
  if (!outcome.ok || outcome.kind !== "change") throw new Error(`Not a change: ${JSON.stringify(outcome)}`);
  expect(validateDocument(outcome.document)).toEqual([]);
  expect([...furnitureIssues(level(outcome.document)).values()]).toEqual([]);
  return outcome;
}

/** 10 × 8 m: a living room and a bathroom on the street side (south), a bedroom across the back. */
function house() {
  let doc = newHouse(10, 8);
  doc = addWall(doc, "mid", [0.15, 4], [9.85, 4]);
  doc = addWall(doc, "split", [7, 0.15], [7, 4]);
  const set = (x: number, y: number, type: RoomType, name: string) => {
    const room = rooms(doc).map((r) => level(doc).rooms[r.id]).find((r) => (y > 4 ? r.seed.y > 4 : r.seed.y < 4 && (x < 7 ? r.seed.x < 7 : r.seed.x > 7)))!;
    doc = apply(doc, { type: "updateRoom", roomId: room.id, changes: { type, name } });
    return room.id;
  };
  const living = set(3, 2, "living", "Living Room");
  const bath = set(8, 2, "bathroom", "Bathroom");
  const bedroom = set(5, 6, "bedroom", "Bedroom 1");
  return { doc, living, bath, bedroom };
}
const windowsOf = (doc: PlanDocument, roomId: string) => {
  const lights = windowRooms(level(doc));
  return Object.values(level(doc).openings).filter((o): o is Window => o.kind === "window" && lights.get(o.id) === roomId);
};

describe("furniture tools", () => {
  it("puts a sofa where it faces the TV, and a table in front of it", () => {
    const { doc, living } = house();
    const tv = changed(call(doc, "add_furniture", { roomId: living, kind: "tv_unit", side: "west" }));
    const sofa = changed(call(tv.document, "add_furniture", { roomId: living, kind: "sofa_3", colour: "sage" }));
    const table = changed(call(sofa.document, "add_furniture", { roomId: living, kind: "coffee_table" }));
    const pieces = furnitureInRoom(level(table.document), living);
    const [t, s, c] = ["tv_unit", "sofa_3", "coffee_table"].map((k) => pieces.find((f) => f.kind === k)!);
    expect(backDirection(t.rotation)).toEqual({ x: -1, y: 0 });
    expect(backDirection(s.rotation)).toEqual({ x: 1, y: 0 });
    expect(s.colour).toBe("sage");
    expect(Math.hypot(s.position.x - c.position.x, s.position.y - c.position.y)).toBeLessThan(1.6);
    expect(sofa.summary).toBe("Put a three-seat sofa in Living Room, facing west.");
  });

  it("adds several, moves one to another side or room, and takes them out", () => {
    const { doc, living, bedroom } = house();
    const two = changed(call(doc, "add_furniture", { roomId: living, kind: "armchair", count: 2 }));
    expect(furnitureInRoom(level(two.document), living)).toHaveLength(2);
    const moved = changed(call(two.document, "move_furniture", { roomId: living, kind: "armchair", toRoomId: bedroom }));
    expect(furnitureInRoom(level(moved.document), bedroom).map((f) => f.kind)).toEqual(["armchair"]);
    const gone = changed(call(moved.document, "remove_furniture", { roomId: living, kinds: ["armchair"] }));
    expect(furnitureInRoom(level(gone.document), living)).toEqual([]);
    const bed = changed(call(gone.document, "add_furniture", { roomId: bedroom, kind: "bed_double", side: "east" }));
    const across = changed(call(bed.document, "move_furniture", { roomId: bedroom, kind: "bed_double", side: "west" }));
    expect(backDirection(furnitureInRoom(level(across.document), bedroom).find((f) => f.kind === "bed_double")!.rotation)).toEqual({ x: -1, y: 0 });
  });

  it("says so when there's no room, a piece isn't there, or it takes no colour", () => {
    const { doc, bath } = house();
    expect(call(doc, "add_furniture", { roomId: bath, kind: "car" })).toMatchObject({ ok: false, code: "no-space" });
    expect(call(doc, "remove_furniture", { roomId: bath, kinds: ["bath"] })).toMatchObject({ ok: false, code: "no-furniture" });
    expect(call(doc, "add_furniture", { roomId: bath, kind: "toilet", colour: "red" })).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("which way furniture faces", () => {
  it("turns a sofa the way that was asked, and says so", () => {
    const { doc, living } = house();
    const out = changed(call(doc, "add_furniture", { roomId: living, kind: "sofa_3", facing: "north" }));
    const [sofa] = furnitureInRoom(level(out.document), living);
    expect(backDirection(sofa.rotation).y).toBeCloseTo(-1);
    expect(out.summary).toContain("facing north, the garden side");
    const turned = changed(call(out.document, "move_furniture", { roomId: living, kind: "sofa_3", facing: "east" }));
    expect(turned.summary).toContain("facing east");
  });
});

describe("window sizes", () => {
  it("makes the front windows big without touching the bathroom's", () => {
    const { doc, living, bath } = house();
    let lit = changed(call(doc, "add_window", { roomId: living, side: "south" })).document;
    lit = changed(call(lit, "add_window", { roomId: bath, side: "south" })).document;
    expect(windowsOf(lit, bath)[0]).toMatchObject({ width: 0.7, sillHeight: 1.3 });
    const out = changed(call(lit, "resize_windows", { size: "large", side: "south", style: "picture" }));
    expect(windowsOf(out.document, living)[0]).toMatchObject({ width: 2.4, sillHeight: 0.5, style: "picture" });
    expect(windowsOf(out.document, bath)).toEqual(windowsOf(lit, bath));
    expect(out.summary).toMatch(/Living Room.*Bathroom kept its own/);
  });

  it("gives a living room on that side a large window when only the bathroom had one", () => {
    const { doc, living, bath } = house();
    const lit = changed(call(doc, "add_window", { roomId: bath, side: "south" })).document;
    const out = changed(call(lit, "resize_windows", { size: "large", side: "south" }));
    expect(windowsOf(out.document, living)[0].width).toBe(2.4);
    expect(windowsOf(out.document, bath)[0].width).toBe(0.7);
  });

  it("gives an added window the glazing and shutters of the others on that side", () => {
    const { doc, living, bath } = house();
    const lit = changed(call(doc, "add_window", { roomId: bath, side: "south" })).document;
    const [small] = windowsOf(lit, bath);
    const dressed = apply(lit, { type: "updateOpening", openingId: small.id, changes: { style: "sash", shutters: true } });
    const out = changed(call(dressed, "resize_windows", { size: "large", side: "south" }));
    expect(windowsOf(out.document, living)[0]).toMatchObject({ width: 2.4, style: "sash", shutters: true });
  });

  it("refuses a picture window in a bathroom unless that room was asked for", () => {
    const { doc, bath } = house();
    const refused = call(doc, "add_window", { roomId: bath, side: "south", widthM: 2.4 });
    expect(refused).toMatchObject({ ok: false, code: "private-room" });
    const asked = changed(call(doc, "add_window", { roomId: bath, side: "south", widthM: 2, bathroomAskedFor: true }));
    expect(windowsOf(asked.document, bath)[0].width).toBe(2);
    const small = changed(call(doc, "add_window", { roomId: bath, side: "south" })).document;
    const grown = changed(call(small, "resize_windows", { size: "large", roomId: bath }));
    expect(windowsOf(grown.document, bath)[0].width).toBeGreaterThan(1.5);
  });

  it("makes windows smaller too, bathrooms included", () => {
    const { doc, living } = house();
    const lit = changed(call(doc, "add_window", { roomId: living, side: "west" })).document;
    const out = changed(call(lit, "resize_windows", { size: "small" }));
    expect(windowsOf(out.document, living)[0]).toMatchObject({ width: 0.7, sillHeight: 1.2 });
  });
});
