import { describe, expect, it } from "vitest";
import { bayGarageTools } from "@/domain/agent/bayGarageTools";
import { exteriorTools, wallsFacing } from "@/domain/agent/exteriorTools";
import { countRooms, picksOfHouse, setPicks } from "@/domain/agent/houseRooms";
import { gardenTools } from "@/domain/agent/gardenTools";
import { houseTools } from "@/domain/agent/houseTools";
import { roomTools } from "@/domain/agent/roomTools";
import { builtinTools } from "@/domain/agent/tools";
import { missingFurniture } from "@/domain/agent/seating";
import type { ToolContext, ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF, normaliseBrief, type HouseBrief } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { furnitureIssues } from "@/domain/furniture/issues";
import { furnitureInRoom } from "@/domain/furniture/layout";
import { describeOutline } from "@/domain/geometry/outlineDescription";
import { groundRect } from "@/domain/exterior/grounds";
import { overlapArea, rectToPolygon } from "@/domain/geometry/polygons";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import type { PlanDocument, RoomType } from "@/domain/plan/types";
import { projectFromRooms } from "@/domain/project/fromRooms";
import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { apply, newHouse } from "../helpers";

const tools = [...builtinTools, ...houseTools, ...exteriorTools, ...bayGarageTools, ...gardenTools, ...roomTools];
let calls = 0;
function call(document: PlanDocument, name: string, input: unknown, extra: Partial<ToolContext> = {}): ToolOutcome {
  const tool = tools.find((t) => t.name === name)!;
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance: NEW_PROJECT_APPEARANCE, sizing: { footprint: "auto" }, idPrefix: `t${++calls}-`, ...extra }, tool.input.parse(input));
}
function changed(outcome: ToolOutcome) {
  if (!outcome.ok || outcome.kind !== "change") throw new Error(`Not a change: ${JSON.stringify(outcome)}`);
  expect(validateDocument(outcome.document)).toEqual([]);
  return outcome;
}
function made(brief: Partial<HouseBrief> = {}): PlanDocument {
  const result = projectFromRooms(normaliseBrief({ ...DEFAULT_BRIEF, ...brief }), { id: "p", idPrefix: "p", now: "", name: "Home", count: 1 });
  if (!result.ok) throw new Error(result.message);
  return result.project.plans.find((p) => p.id === result.project.activePlanId)!.document;
}
const roomsOf = (doc: PlanDocument) => doc.levels.flatMap((l) => Object.values(l.rooms));
const roomOf = (doc: PlanDocument, type: RoomType) => roomsOf(doc).find((r) => r.type === type)!;
const elements = (doc: PlanDocument) => doc.levels.flatMap((l) => Object.values(l.elements ?? {}));

const garden = (doc: PlanDocument) => Object.values(doc.levels[0].grounds ?? {});

describe("replan_house", () => {
  it("keeps the patio, driveway, detached garage and balcony", () => {
    let doc = made({ bedrooms: 4, storeys: 2 });
    for (const [name, input] of [
      ["add_to_garden", { kind: "patio", surface: "decking", widthM: 5 }],
      ["add_to_garden", { kind: "garage", cars: 2, roof: "hipped" }],
      ["add_to_garden", { kind: "driveway", surface: "tarmac" }],
      ["add_balcony", { balustrade: "glass" }],
    ] as const) doc = changed(call(doc, name, input)).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 5, outsideMayChange: true }));
    const now = garden(out.document);
    expect(now.map((g) => g.kind).sort()).toEqual(["driveway", "garage", "patio"]);
    const of = <K extends string>(kind: K) => now.find((g) => g.kind === kind)!;
    expect(of("patio")).toMatchObject({ surface: "decking", width: 5 });
    expect(of("garage")).toMatchObject({ roof: "hipped", width: 6 });
    expect(of("driveway")).toMatchObject({ surface: "tarmac" });
    expect(of("driveway").position.x).toBeCloseTo(of("garage").position.x, 1);
    const env = analyzeEnvelope(out.document.levels[0]);
    if (!env.ok) throw new Error("no outline");
    for (const g of now) expect(overlapArea(rectToPolygon(groundRect(g)), { outer: env.info.outsideRing, holes: [] })).toBeLessThan(0.02);
    const balcony = Object.values(out.document.levels[1].elements ?? {}).find((e) => e.kind === "balcony");
    expect(balcony).toMatchObject({ balustrade: "glass" });
    expect(balcony?.kind === "balcony" && out.document.levels[1].openings[balcony.door!.id]).toBeTruthy();
    expect(out.data?.notKept).toBeUndefined();
    expect(out.summary).toMatch(/the balcony.*the detached garage/);
  });

  it("says so when the driveway is widened to suit its garage", () => {
    let doc = made({ bedrooms: 3 });
    for (const input of [{ kind: "driveway", widthM: 2.8 }, { kind: "garage" }]) doc = changed(call(doc, "add_to_garden", input)).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 4 }));
    expect(garden(out.document).find((g) => g.kind === "driveway")!.width).toBe(3.4);
    expect(out.summary).toContain("the driveway (now 3.4 m wide, from 2.8 m)");
  });

  it("makes a detached garage a double, or takes it away, when that's what's asked", () => {
    const doc = changed(call(made({ bedrooms: 3 }), "add_to_garden", { kind: "garage", roof: "hipped" })).document;
    const double = changed(call(doc, "replan_house", { rooms: { double_garage: 1 } })).document;
    expect(garden(double)).toMatchObject([{ kind: "garage", width: 6, roof: "hipped" }]);
    expect(Object.keys(double.levels[0].extensions ?? {})).toEqual([]);
    expect(garden(changed(call(doc, "replan_house", { rooms: { garage: 0 } })).document)).toEqual([]);
    // Nothing said about garages, or the one it has asked for again: it stays as it is.
    expect(garden(changed(call(doc, "replan_house", { bedrooms: 4, rooms: { garage: 1 } })).document)).toMatchObject([{ kind: "garage", width: 3.4 }]);
  });

  it("says a balcony went when its floor did, and keeps a garden without a terrace bare", () => {
    let doc = made({ bedrooms: 4, storeys: 2 });
    doc = changed(call(doc, "add_balcony", {})).document;
    doc = changed(call(doc, "remove_garden_item", { kind: "patio" })).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 3, storeys: 1 }));
    expect(JSON.stringify(out.data?.notKept)).toContain("balcony");
    expect(out.document.levels[0].bareGarden).toEqual(["patio"]);
  });

  it("makes a three-bedroom bungalow five bedrooms over two floors, and the brief with it", () => {
    const doc = made();
    const out = changed(call(doc, "replan_house", { bedrooms: 5, storeys: 2 }));
    expect(countRooms(out.document).bedrooms).toBe(5);
    expect(out.document.levels).toHaveLength(2);
    expect(Object.keys(out.document.staircases ?? {})).toHaveLength(1);
    expect(out.brief).toMatchObject({ bedrooms: 5, storeys: 2 });
    expect(out.summary).toMatch(/5 bedrooms.*on two floors.*it had 3 bedrooms/);
    // The same plan to the project, and the rooms not mentioned are still there.
    expect([out.document.id, out.document.name]).toEqual([doc.id, doc.name]);
    expect(roomsOf(out.document).some((r) => r.type === "living" || /living/i.test(r.name))).toBe(true);
    // The model gets the new ids for whatever comes next.
    expect(JSON.stringify(out.data)).toContain(roomOf(out.document, "primary_bedroom").id);
  });

  it("puts the outside back on: finishes, window styles, porch, chimney, dormers and an extension", () => {
    let doc = made();
    for (const [name, input] of [
      ["add_porch", { roof: "flat" }],
      ["add_chimney", { side: "east" }],
      ["add_dormers", { side: "south", count: 2 }],
      ["set_window_style", { style: "sash", side: "south" }],
      ["set_wall_finish", { finish: "brick", side: "south" }],
      ["add_extension", { side: "north", widthM: 3, depthM: 3, roof: "gabled" }],
    ] as const) doc = changed(call(doc, name, input)).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 5, storeys: 2 }));
    const [ground, upper] = out.document.levels;
    expect(elements(out.document).map((e) => e.kind).sort()).toEqual(["chimney", "dormer", "dormer", "porch"]);
    // Dormers stand in the roof, so they went up with it; the porch is still a flat one over a door.
    expect(Object.values(upper.elements ?? {}).map((e) => e.kind)).toEqual(["dormer", "dormer"]);
    const porch = Object.values(ground.elements ?? {}).find((e) => e.kind === "porch")!;
    expect(porch).toMatchObject({ roof: "flat" });
    expect(Object.values(ground.openings).some((o) => o.kind === "door" && o.wallId === porch.wallId && o.offset < porch.offset + porch.width && o.offset + o.width > porch.offset)).toBe(true);
    for (const level of out.document.levels) for (const id of wallsFacing(level, "south")) expect(level.walls[id].finish).toBe("brick");
    for (const id of wallsFacing(upper, "north")) expect(upper.walls[id].finish).toBeUndefined();
    expect(Object.values(ground.extensions ?? {}).map((x) => x.roof.form)).toEqual(["gabled"]);
    expect(out.summary).toMatch(/Kept the extension.*the porch.*2 dormers/);
    expect(out.data?.notKept).toBeUndefined();
  });

  it("puts paint, floors and chosen names on the rooms that took each one's place", () => {
    let doc = made();
    const main = roomOf(doc, "primary_bedroom");
    doc = changed(call(doc, "set_room_finishes", { roomId: main.id, walls: "sage", floor: "carpet" })).document;
    doc = changed(call(doc, "rename_room", { roomId: roomOf(doc, "bedroom").id, name: "Emma's room" })).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 4 }));
    expect(roomOf(out.document, "primary_bedroom")).toMatchObject({ wallColour: "sage", floorMaterial: "carpet" });
    expect(roomsOf(out.document).filter((r) => r.name === "Emma's room")).toHaveLength(1);
  });

  it("says what couldn't be kept", () => {
    let doc = made({ bedrooms: 4, bathrooms: 3, storeys: 2 });
    doc = changed(call(doc, "set_wall_finish", { finish: "timber", floor: 1 })).document;
    const office = roomsOf(doc).find((r) => r.type === "living")!;
    doc = changed(call(doc, "set_room_type", { roomId: office.id, type: "other", name: "Gym" })).document;
    const out = changed(call(doc, "replan_house", { storeys: 1 }));
    expect(out.document.levels).toHaveLength(1);
    expect(out.summary).toContain("Couldn't keep");
    expect(out.data?.notKept).toEqual(expect.arrayContaining([expect.stringMatching(/gym/), expect.stringMatching(/wall finish on the first floor/)]));
  });

  it("reaches three floors, with the bedrooms shared between the upper two", () => {
    const out = changed(call(made(), "replan_house", { bedrooms: 6, storeys: 3, threeFloorsAskedFor: true }));
    expect(out.document.levels).toHaveLength(3);
    expect(countRooms(out.document).bedrooms).toBe(6);
  });

  it("gives a mansion two floors unless three were asked for", () => {
    const doc = made();
    const mansion = { bedrooms: 6, bathrooms: 7, rooms: { ensuite: 6, office: 1, utility: 1 }, outsideMayChange: true };
    expect(call(doc, "replan_house", { ...mansion, storeys: 3 })).toMatchObject({ ok: false, code: "three-floors-unasked" });
    expect(changed(call(doc, "replan_house", { ...mansion, storeys: 2 })).document.levels).toHaveLength(2);
  });

  it("opens the plan up, adds a study, and changes the shape", () => {
    const doc = made();
    const open = changed(call(doc, "replan_house", { rooms: { open_plan: 1 } })).document;
    expect(roomsOf(open).some((r) => r.type === "living" || r.type === "kitchen")).toBe(false);
    expect(roomOf(open, "kitchen_dining")).toBeTruthy();
    expect(roomOf(changed(call(doc, "replan_house", { rooms: { office: 1 } })).document, "office")).toBeTruthy();
    const shaped = analyzeEnvelope(changed(call(doc, "replan_house", { shape: "L" })).document.levels[0]);
    expect(shaped.ok && describeOutline(shaped.info).shape).toBe("L");
  });

  it("adds a room downstairs, and says so, when an open plan is too little to carry the bedrooms", () => {
    const out = changed(call(made({ bedrooms: 4, bathrooms: 3, storeys: 2 }), "replan_house", { rooms: { open_plan: 1 }, outsideMayChange: true }));
    expect(out.summary).toMatch(/is added downstairs/);
    expect(countRooms(out.document).bedrooms).toBe(4);
  });

  it("keeps a drawn house's size when the rooms fit it, and says when it had to change", () => {
    const drawn = newHouse(12, 10);
    const size = (d: PlanDocument) => {
      const env = analyzeEnvelope(d.levels[0]);
      return env.ok ? [env.info.width, env.info.depth] : null;
    };
    const keep = changed(call(drawn, "replan_house", { bedrooms: 3, bathrooms: 2, rooms: { kitchen_dining: 1, living_room: 1 } }, { sizing: { footprint: "source" } }));
    expect(size(keep.document)).toEqual(size(drawn));
    const grown = changed(call(newHouse(6, 6), "replan_house", { outsideMayChange: true, bedrooms: 4, bathrooms: 2, rooms: { kitchen_dining: 1, living_room: 1 } }, { sizing: { footprint: "source" } }));
    expect(JSON.stringify(grown.data?.plannerNotes)).toMatch(/changed size/);
  });

  it("stays inside the plot, refuses pinned rooms, and needs something to change", () => {
    const doc = made();
    const tight = call(doc, "replan_house", { bedrooms: 5, outsideMayChange: true }, { sizing: { footprint: "auto", plot: { maxWidth: 5, maxDepth: 6 } } });
    expect(tight).toMatchObject({ ok: false, code: "does-not-fit" });
    const pinned = apply(doc, { type: "updateRoom", roomId: roomOf(doc, "primary_bedroom").id, changes: { locked: true } });
    expect(call(pinned, "replan_house", { bedrooms: 5 })).toMatchObject({ ok: false, code: "room-pinned" });
    expect(call(doc, "replan_house", {})).toMatchObject({ ok: false, code: "invalid" });
  });

  it("gives an open plan somewhere to sit, without stretching the house to carry the bedrooms", () => {
    const doc = made();
    const out = changed(call(doc, "replan_house", { bedrooms: 5, storeys: 2, rooms: { open_plan: 1 } }));
    const ground = out.document.levels[0];
    const open = Object.values(ground.rooms).find((r) => r.type === "kitchen_dining")!;
    const kinds = furnitureInRoom(ground, open.id).map((f) => f.kind);
    expect(kinds.some((k) => k === "sofa_3" || k === "sofa_2")).toBe(true);
    expect(kinds).toEqual(expect.arrayContaining(["kitchen_run", "coffee_table", "tv_unit"]));
    expect([...furnitureIssues(ground).values()]).toEqual([]);
    const env = analyzeEnvelope(ground);
    if (!env.ok) throw new Error("no outline");
    expect(Math.max(env.info.width, env.info.depth) / Math.min(env.info.width, env.info.depth)).toBeLessThan(1.8);
    expect(out.summary).toMatch(/The ground floor is smaller: \d+ m², from \d+ m²/);
    expect(out.summary).toContain("The furniture is laid out afresh.");
  });

  it("gives the size of the same part of the house as the area", () => {
    const doc = changed(call(made(), "add_extension", { side: "north", widthM: 3.6, depthM: 3, roof: "gabled" })).document;
    const out = changed(call(doc, "replan_house", { bedrooms: 5, storeys: 2 }));
    const [, w, d] = out.summary.match(/([\d.]+) × ([\d.]+) m outside without what's built on/)!.map(Number);
    const [, area] = out.summary.match(/ground floor is \w+: (\d+) m²/)!.map(Number);
    expect(Math.abs(w * d - area)).toBeLessThanOrEqual(1);
  });

  it("says which main pieces of furniture a new layout has none of", () => {
    const doc = made();
    const bare = { ...doc, levels: doc.levels.map((l) => ({ ...l, furniture: {} })) };
    expect(missingFurniture(doc, bare)).toEqual(expect.arrayContaining(["the sofa", "the dining table"]));
    expect(missingFurniture(doc, doc)).toEqual([]);
  });

  it("add_floor moves the brief on, and carries a stone front up", () => {
    let doc = made();
    const plain = changed(call(doc, "add_floor", {}));
    expect(plain.brief).toMatchObject({ storeys: 2, bedrooms: countRooms(plain.document).bedrooms });
    doc = changed(call(doc, "set_wall_finish", { side: "south", finish: "stone" })).document;
    const top = changed(call(doc, "add_floor", {})).document.levels[1];
    expect(wallsFacing(top, "south").map((id) => top.walls[id].finish)).toEqual(["stone"]);
  });

  it("turns away a misnamed field instead of planning without it", () => {
    const [tool] = houseTools;
    expect(tool.input.safeParse({ bedrooms: 5, floors: 2 }).success).toBe(false);
    expect(tool.input.safeParse({ bedrooms: 5, storeys: 2 }).success).toBe(true);
  });

  it("offers a different layout of the same rooms", () => {
    const doc = made();
    const out = changed(call(doc, "replan_house", { differentLayout: true }));
    expect(picksOfHouse(out.document).picks).toEqual(picksOfHouse(doc).picks);
    expect(JSON.stringify(Object.values(out.document.levels[0].vertices))).not.toBe(JSON.stringify(Object.values(doc.levels[0].vertices)));
  });
});

describe("the rooms a house has", () => {
  it("reads them off the house, not the brief", () => {
    const doc = made({ bedrooms: 4 });
    const more = apply(doc, { type: "updateRoom", roomId: roomOf(doc, "living").id, changes: { type: "bedroom" } });
    expect(countRooms(more).bedrooms).toBe(5);
  });

  it("splits and joins an open plan", () => {
    expect(setPicks({ kitchen_dining: 1, living_room: 1 }, { open_plan: 1 })).toEqual({ open_plan: 1 });
    expect(setPicks({ open_plan: 1 }, { open_plan: 0 })).toEqual({ kitchen_dining: 1, living_room: 1 });
    expect(setPicks({ open_plan: 1 }, { kitchen: 1 })).toEqual({ kitchen: 1, living_room: 1 });
    expect(setPicks({ kitchen_dining: 1 }, { kitchen: 1 })).toEqual({ kitchen: 1, dining_room: 1 });
  });
});

describe("replan_house and garages", () => {
  const garages = (doc: PlanDocument) => roomsOf(doc).filter((r) => r.type === "garage").map((r) => r.name);
  const carDoors = (doc: PlanDocument) => Object.values(doc.levels[0].openings).flatMap((o) => (o.kind === "door" && o.garage ? [o.width > 4 ? 2 : 1] : []));
  const withGarage = (cars: 1 | 2, side: "left" | "right" = "left") => changed(call(made(), "add_garage", { side, cars })).document;
  /** Which side of the house the garage stands on. */
  const sideOf = (doc: PlanDocument) => {
    const l = doc.levels[0];
    const others = Object.values(l.rooms).filter((r) => r.type !== "garage").map((r) => r.seed.x);
    return Object.values(l.rooms).find((r) => r.type === "garage")!.seed.x < Math.min(...others) ? "left" : "right";
  };

  it("keeps the garage when the change is about other rooms, and the brief knows it has one", () => {
    const out = changed(call(withGarage(2), "replan_house", { bedrooms: 4 }));
    expect(carDoors(out.document)).toEqual([2]);
    expect(out.summary).not.toMatch(/Couldn't keep[^.]*garage/i);
    expect(out.brief?.rooms).toMatchObject({ double_garage: 1 });
  });

  it("takes the garage off when asked for none", () => {
    for (const input of [{ rooms: { garage: 0 } }, { rooms: { double_garage: 0, garage: 0 }, bedrooms: 4 }]) {
      const out = changed(call(withGarage(1), "replan_house", input));
      expect(garages(out.document)).toEqual([]);
      expect(carDoors(out.document)).toEqual([]);
      expect(out.summary).not.toMatch(/garage/i);
      expect(out.brief?.requiredSpaces).not.toContain("garage");
    }
  });

  it("swaps a single for a double and back, on the same side, with nothing reported lost", () => {
    for (const [from, to] of [[1, 2], [2, 1]] as const) {
      const out = changed(call(withGarage(from, "right"), "replan_house", { rooms: { [to === 2 ? "double_garage" : "garage"]: 1 } }));
      expect(carDoors(out.document)).toEqual([to]);
      expect(garages(out.document)).toHaveLength(1);
      expect(sideOf(out.document)).toBe("right");
      expect(out.summary).not.toMatch(/Couldn't keep[^.]*garage/i);
    }
  });

  it("keeps the one garage when asked for the kind it has, and builds one on a house without", () => {
    const same = changed(call(withGarage(1), "replan_house", { rooms: { garage: 1 }, bedrooms: 4 }));
    expect(carDoors(same.document)).toEqual([1]);
    const fresh = changed(call(made(), "replan_house", { rooms: { double_garage: 1 }, storeys: 2 }));
    expect(carDoors(fresh.document)).toEqual([2]);
    expect(garages(fresh.document)).toEqual(["Double Garage"]);
  });

  it("counts the garage in the brief's target area, over the size asked for", () => {
    const out = changed(call(withGarage(2), "replan_house", { targetAreaM2: 130 }));
    expect(carDoors(out.document)).toEqual([2]);
    expect(out.brief?.targetArea).toBe(160);
  });
});
