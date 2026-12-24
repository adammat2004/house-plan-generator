import { describe, expect, it } from "vitest";
import { validateDocument } from "@/domain/commands";
import { balconyCommands } from "@/domain/exterior/balcony";
import { balconiesOf, groundOver, groundRect, placeGround, rectOverlap } from "@/domain/exterior/grounds";
import { quarterTurn } from "@/domain/geometry/quarterTurn";
import { migrateToCurrent } from "@/domain/plan/migrations";
import { CURRENT_SCHEMA_VERSION } from "@/domain/plan/schema";
import type { NewGround, PlanDocument } from "@/domain/plan/types";
import { apply, envelope, level, newHouse, reject } from "../helpers";

const patio: NewGround = { id: "p", kind: "patio", position: { x: 6, y: 11 }, facing: "north", width: 5, depth: 4 };
const garage: NewGround = { id: "g", kind: "garage", position: { x: 15, y: 4 }, facing: "south", width: 3.4, depth: 6, roof: "gabled" };
const grounds = (doc: PlanDocument) => level(doc).grounds ?? {};
/** 12 × 9 m, its back to the north. */
const house = () => {
  const doc = newHouse(12, 9);
  return apply(doc, { type: "setRearWall", wallId: envelope(doc).sides.north });
};

describe("patios, driveways and detached garages", () => {
  it("adds, changes and removes them", () => {
    let doc = apply(house(), { type: "addGround", ground: patio });
    expect(grounds(doc).p).toEqual(patio);
    doc = apply(doc, { type: "updateGround", groundId: "p", changes: { width: 6, surface: "decking" } });
    expect(grounds(doc).p).toMatchObject({ width: 6, depth: 4, surface: "decking" });
    // The usual surface isn't written down.
    doc = apply(doc, { type: "updateGround", groundId: "p", changes: { surface: "paving" } });
    expect(grounds(doc).p).not.toHaveProperty("surface");
    doc = apply(doc, { type: "addGround", ground: garage });
    doc = apply(doc, { type: "updateGround", groundId: "g", changes: { roof: "hipped", finish: "brick" } });
    doc = apply(doc, { type: "updateGround", groundId: "g", changes: { finish: null } });
    expect(grounds(doc).g).toEqual({ ...garage, roof: "hipped" });
    expect(validateDocument(doc)).toEqual([]);
    doc = apply(apply(doc, { type: "deleteGround", groundId: "g" }), { type: "deleteGround", groundId: "p" });
    expect(level(doc).grounds).toBeUndefined();
    // With the last patio goes the terrace the garden would otherwise be drawn with, until it's asked for.
    expect(level(doc).bareGarden).toEqual(["patio"]);
    expect(level(apply(doc, { type: "setBareGarden", part: "patio", bare: false })).bareGarden).toBeUndefined();
  });

  it("refuses what doesn't fit, in words", () => {
    const doc = house();
    expect(reject(doc, { type: "addGround", ground: { ...patio, width: 40 } })[0].message).toBe("Patio width must be between 1.5 m and 20 m.");
    expect(reject(doc, { type: "addGround", ground: { ...patio, surface: "tarmac" } as unknown as NewGround })[0].message).toMatch(/can't be laid in that/);
    expect(reject(doc, { type: "addGround", ground: { ...patio, position: { x: 6, y: 4 } } })[0].message).toMatch(/hidden under the house/);
    expect(reject(doc, { type: "addGround", ground: { ...garage, position: { x: 12, y: 4 } } })[0]).toMatchObject({ code: "ground-clash", message: "The garage and the house would run into each other." });
    const one = apply(doc, { type: "addGround", ground: garage });
    expect(reject(one, { type: "addGround", ground: { ...garage, id: "g2", position: { x: 16, y: 4 } } })[0].message).toMatch(/two garages/);
    expect(reject(one, { type: "addElement", element: { kind: "porch", wallId: envelope(one).sides.east, offset: 3, width: 3, depth: 2, roof: "flat" } })[0].message).toMatch(/run into each other/);
    const tall = apply(doc, { type: "addLevel" });
    expect(reject(tall, { type: "addGround", levelId: tall.levels[1].id, ground: patio })[0].message).toMatch(/stand on the ground/);
  });

  it("turns with the house", () => {
    const doc = apply(house(), { type: "addGround", ground: patio });
    let turned = doc;
    for (let i = 0; i < 4; i++) turned = quarterTurn(turned, 1);
    expect(grounds(turned).p).toEqual(grounds(doc).p);
    const once = quarterTurn(doc, 1);
    expect(grounds(once).p.facing).toBe("west");
    expect(validateDocument(once)).toEqual([]);
    const h = envelope(once);
    expect(h).toBeTruthy();
    expect(groundRect(grounds(once).p).maxX - groundRect(grounds(once).p).minX).toBeCloseTo(4);
  });

  it("opens a project saved before there were any", () => {
    const doc = house();
    expect(migrateToCurrent({ ...doc, schemaVersion: 11 })).toEqual({ ok: true, value: { ...doc, schemaVersion: CURRENT_SCHEMA_VERSION } });
  });
});

describe("where a new one goes", () => {
  const at = (doc: PlanDocument, ...args: [Parameters<typeof placeGround>[1], Parameters<typeof placeGround>[2]?]) => {
    const made = placeGround(level(doc), ...args);
    if (typeof made === "string") throw new Error(made);
    return made;
  };

  it("puts a patio by the garden doors, a garage beside the house and a driveway to its door", () => {
    let doc = house();
    doc = apply(doc, { type: "addOpening", opening: { id: "d", wallId: envelope(doc).sides.north, kind: "door", offset: 8, width: 1.8, height: 2.1, hinge: "start", swingSide: "left" } });
    const p = at(doc, "patio");
    // Against the back wall. The north wall runs from east to west.
    expect(groundRect(p).minY).toBeCloseTo(9);
    expect(groundRect(p).minX).toBeLessThan(2);
    const g = at(doc, "garage");
    expect(g.facing).toBe("south");
    expect(groundRect(g).minX).toBeGreaterThan(12);
    doc = apply(doc, { type: "addGround", ground: { ...g, id: "g" } });
    const d = at(doc, "driveway");
    expect(d.position.x).toBeCloseTo(g.position.x);
    expect(groundRect(d).maxY).toBeCloseTo(groundRect(g).minY);
    // The next one keeps clear.
    expect(rectOverlap(groundRect(at(doc, "garage")), groundRect(g))).toBe(0);
  });

  it("keeps to a side asked for and to the plot, and says when there's no room", () => {
    expect(at(house(), "patio", { side: "left" }).facing).toBe("west");
    expect(groundRect(at(house(), "garage", { side: "left" })).maxX).toBeLessThan(0);
    const site = (width: number) => ({ plot: { width, depth: 25 }, setbacks: { front: 5, side: 1, rear: 11 } });
    // A plot with room for a garage beside the house on one side, and one with room only behind.
    expect(groundRect(at(house(), "garage", { site: site(22) })).minX).toBeGreaterThan(12);
    expect(groundRect(at(house(), "garage", { site: site(14) })).minY).toBeGreaterThan(9);
    expect(placeGround(level(house()), "garage", { side: "right", site: site(14) })).toMatch(/no room at the right/);
    expect(groundOver(groundRect(patio), "north")).toEqual({ position: patio.position, facing: "north", width: 5, depth: 4 });
  });
});

describe("balconies", () => {
  const two = () => apply(house(), { type: "addLevel" });
  const north = (doc: PlanDocument, i = 1) => envelope({ ...doc, levels: [doc.levels[i]] }).sides.north;
  const balcony = (wallId: string, offset = 3) => ({ kind: "balcony", wallId, offset, width: 2.8, depth: 1.4 }) as const;

  it("go on upper floors, clear of each other, with a railing of choice", () => {
    let doc = two();
    doc = apply(doc, { type: "addElement", element: { id: "b", ...balcony(north(doc)) } });
    expect(doc.levels[1].elements!.b).toMatchObject({ kind: "balcony", width: 2.8 });
    doc = apply(doc, { type: "updateElement", elementId: "b", changes: { balustrade: "glass", depth: 2 } });
    expect(doc.levels[1].elements!.b).toMatchObject({ balustrade: "glass", depth: 2 });
    expect(reject(doc, { type: "addElement", element: balcony(north(doc), 4) })).toHaveLength(1);
    expect(reject(house(), { type: "addElement", element: balcony(envelope(house()).sides.north) }).length).toBeGreaterThan(0);
  });

  it("and garages keep clear of each other", () => {
    let doc = apply(two(), { type: "addGround", ground: garage });
    const east = envelope({ ...doc, levels: [doc.levels[1]] }).sides.east;
    expect(reject(doc, { type: "addElement", element: { ...balcony(east), depth: 2 } })[0].message).toBe("The balcony and the garage would run into each other.");
    doc = apply(doc, { type: "deleteGround", groundId: "g" });
    doc = apply(doc, { type: "addElement", element: { ...balcony(east), depth: 2 } });
    const spot = placeGround(level(doc), "garage", { avoid: balconiesOf(doc) });
    if (typeof spot === "string") throw new Error(spot);
    expect(validateDocument(apply(doc, { type: "addGround", ground: spot }))).toEqual([]);
  });

  it("come with doors, in place of a window where there's one", () => {
    const plain = two();
    const made = balconyCommands(plain, balcony(north(plain)), "x-");
    if (typeof made === "string") throw new Error(made);
    const doc = made.commands.reduce(apply, plain);
    expect(Object.values(doc.levels[1].openings)).toMatchObject([{ kind: "door", width: 1.8 }]);
    const windowed = apply(plain, { type: "addOpening", levelId: plain.levels[1].id, opening: { id: "w", wallId: north(plain), kind: "window", offset: 4, width: 1.2, height: 1.2, sillHeight: 0.9 } });
    const swapped = balconyCommands(windowed, balcony(north(plain)), "x-");
    if (typeof swapped === "string") throw new Error(swapped);
    expect(swapped.note).toMatch(/in place of a window/);
    expect(Object.values(swapped.commands.reduce(apply, windowed).levels[1].openings).map((o) => o.kind)).toEqual(["door"]);
    // One with a door already is left as it is.
    expect(balconyCommands(doc, balcony(north(doc), 6.5), "y-")).not.toBeNull();
  });
});
