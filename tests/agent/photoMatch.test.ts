import { describe, expect, it } from "vitest";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { lookTools } from "@/domain/agent/lookTools";
import { matchPhoto, photoReadingSchema, type PhotoReading } from "@/domain/agent/photoMatch";
import { planSummary } from "@/domain/agent/summary";
import type { ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { extensionWallIds } from "@/domain/exterior/extensions";
import { compassSide, ridgeAxis } from "@/domain/exterior/facing";
import type { PlanDocument } from "@/domain/plan/types";
import { NEW_PROJECT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { apply, envelope, level, newHouse } from "../helpers";

function upperEnv(doc: PlanDocument) {
  const env = analyzeEnvelope(doc.levels[1]);
  if (!env.ok) throw new Error(env.message);
  return env.info;
}

/** A 12 × 9 m two-storey house with a front door and windows on both floors. */
function house(): PlanDocument {
  let doc = newHouse(12, 9);
  const south = envelope(doc).sides.south;
  doc = apply(doc, { type: "addOpening", opening: { id: "door", wallId: south, kind: "door", offset: 7, width: 1, height: 2.1, hinge: "start", swingSide: "left" } });
  doc = apply(doc, { type: "addOpening", opening: { id: "w1", wallId: south, kind: "window", offset: 2, width: 1.2, height: 1.2, sillHeight: 0.9 } });
  doc = apply(doc, { type: "addLevel" });
  const upper = doc.levels[1];
  doc = apply(doc, { type: "addOpening", levelId: upper.id, opening: { id: "w2", wallId: upperEnv(doc).sides.south, kind: "window", offset: 3, width: 1.2, height: 1.2, sillHeight: 0.9 } });
  return doc;
}

const reading = (patch: Partial<PhotoReading> = {}): PhotoReading => ({
  isHouse: true,
  isRoom: false,
  summary: "A brick farmhouse.",
  storeys: 2,
  shape: null,
  frontage: null,
  frontDoorAt: null,
  style: "farmhouse",
  roof: { form: "gabled", finish: "slate", pitch: 45, gables: "sides" },
  walls: { finish: "brick", colour: null },
  upperWalls: { finish: "weatherboard", colour: "white" },
  accents: [],
  frames: "black",
  frontDoor: "red",
  windows: { style: "sash", shutters: true },
  frontWindows: { ground: 0, upper: 0 },
  bays: [],
  garage: { cars: 0, side: "left" },
  porch: { size: "door", roof: "gabled" },
  chimneys: [{ side: "left" }],
  dormers: null,
  notMatched: ["a balcony"],
  ...patch,
});

const walls = (doc: PlanDocument, i: number) => Object.values(doc.levels[i].walls).filter((w) => w.role === "external");
const elements = (doc: PlanDocument) => doc.levels.flatMap((l) => Object.values(l.elements ?? {}));

describe("matching a photo", () => {
  it("dresses the whole outside: roof, walls floor by floor, frames, door, windows, porch and chimney", () => {
    const out = matchPhoto(house(), NEW_PROJECT_APPEARANCE, reading(), "m-");
    expect(validateDocument(out.document)).toEqual([]);
    expect(out.appearance).toMatchObject({ roofForm: "gabled", roof: "slate", roofPitch: 45, gableFacing: "sides", exterior: "brick", frames: "black", doorColour: "red", exteriorStyle: "farmhouse" });
    expect(out.appearance).not.toHaveProperty("wallColour");
    expect(walls(out.document, 0).every((w) => !w.finish)).toBe(true);
    expect(walls(out.document, 1).every((w) => w.finish === "weatherboard" && w.finishColour === "white")).toBe(true);
    expect(level(out.document).openings.w1).toMatchObject({ style: "sash", shutters: true });
    expect(out.document.levels[1].openings.w2).toMatchObject({ style: "sash", shutters: true });
    const [porch, chimney] = [elements(out.document).find((e) => e.kind === "porch")!, elements(out.document).find((e) => e.kind === "chimney")!];
    expect(porch.wallId).toBe(envelope(out.document).sides.south);
    expect(porch.offset + porch.width / 2).toBeCloseTo(7.5, 6);
    // Left as seen from the street, which is south: west.
    expect(chimney.wallId).toBe(envelope(out.document).sides.west);
    expect(out.matched).toEqual(expect.arrayContaining(["a 45° gabled slate roof, gables to the sides", "brick walls", "white weatherboard upstairs", "sash windows with shutters", "a gabled porch", "a chimney on the left side"]));
    expect(out.skipped).toEqual(["a balcony"]);
  });

  it("replaces what was there, so matching twice changes nothing more", () => {
    const once = matchPhoto(house(), NEW_PROJECT_APPEARANCE, reading({ dormers: { side: "front", count: 2, roof: "gabled" }, roof: { form: "hipped", finish: "tile", pitch: 30, gables: null } }), "a-");
    const twice = matchPhoto(once.document, once.appearance, reading({ dormers: { side: "front", count: 2, roof: "gabled" }, roof: { form: "hipped", finish: "tile", pitch: 30, gables: null } }), "b-");
    expect(elements(twice.document).map((e) => e.kind).sort()).toEqual(["chimney", "dormer", "dormer", "porch"]);
    expect(twice.appearance).toEqual(once.appearance);
    // A plainer photo clears the porch, chimney, dormers and the upper floor's own facing.
    const plain = matchPhoto(twice.document, twice.appearance, reading({ upperWalls: null, porch: null, chimneys: [], dormers: null }), "c-");
    expect(elements(plain.document)).toEqual([]);
    expect(walls(plain.document, 1).every((w) => !w.finish)).toBe(true);
  });

  it("explains what it can't make, and keeps going", () => {
    const one = newHouse(12, 9);
    const out = matchPhoto(one, NEW_PROJECT_APPEARANCE, reading({ roof: { form: "gabled", finish: "slate", pitch: 40, gables: "front" }, dormers: { side: "front", count: 2, roof: "flat" }, chimneys: [] , porch: null }), "d-");
    expect(out.skipped).toEqual(expect.arrayContaining([expect.stringMatching(/upper floor's white weatherboard \(this house has one floor\)/), expect.stringMatching(/gable end/), "the photo's house has 2 floors; this one has 1", "a balcony"]));
    expect(out.appearance.gableFacing).toBe("front");
    const flat = matchPhoto(one, NEW_PROJECT_APPEARANCE, reading({ roof: { form: "flat", finish: "slate", pitch: null, gables: null }, dormers: { side: "back", count: 1, roof: "flat" } }), "e-");
    // Slate can't lie flat: the roof takes a flat roof's covering.
    expect(flat.appearance).toMatchObject({ roofForm: "flat", roof: "membrane" });
    expect(flat.appearance).not.toHaveProperty("gableFacing");
    expect(flat.skipped).toContain("dormers (they need a pitched roof)");
  });

  it("puts accents on the side and floor named, as seen from the street", () => {
    const out = matchPhoto(house(), NEW_PROJECT_APPEARANCE, reading({ upperWalls: null, accents: [{ side: "right", floor: "upper", finish: "timber", colour: null }] }), "f-");
    const east = upperEnv(out.document).sides.east;
    expect(out.document.levels[1].walls[east].finish).toBe("timber");
    expect(walls(out.document, 0).every((w) => !w.finish)).toBe(true);
    expect(out.matched).toContain("timber upstairs on the right side");
  });

  it("lays out the front windows as the photo has them, evenly and clear of the door, and once is enough", () => {
    const front = (doc: PlanDocument, i: number) => {
      const env = analyzeEnvelope(doc.levels[i]);
      if (!env.ok) throw new Error(env.message);
      return Object.values(doc.levels[i].openings).filter((o) => o.wallId === env.info.sides.south).sort((a, b) => a.offset - b.offset);
    };
    const asked = reading({ frontWindows: { ground: 4, upper: 5 }, porch: null, chimneys: [] });
    const once = matchPhoto(house(), NEW_PROJECT_APPEARANCE, asked, "w-");
    expect(validateDocument(once.document)).toEqual([]);
    expect(front(once.document, 0).map((o) => o.kind).sort()).toEqual(["door", "window", "window", "window", "window"]);
    expect(front(once.document, 1)).toHaveLength(5);
    expect(front(once.document, 1).every((o) => o.kind === "window" && o.style === "sash" && o.shutters)).toBe(true);
    const centres = front(once.document, 1).map((o) => o.offset + o.width / 2);
    const gaps = centres.slice(1).map((c, i) => c - centres[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.05);
    expect(once.matched).toEqual(expect.arrayContaining(["4 windows across the front downstairs", "5 windows across the front upstairs"]));
    const twice = matchPhoto(once.document, once.appearance, asked, "x-");
    expect(front(twice.document, 0).map((o) => o.offset)).toEqual(front(once.document, 0).map((o) => o.offset));
    // A count the photo doesn't show leaves the windows alone.
    expect(front(matchPhoto(house(), NEW_PROJECT_APPEARANCE, reading(), "y-").document, 0)).toHaveLength(2);
  });

  it("stands bays out over both floors, as wide as each other, and builds the garage on its side", () => {
    const both = reading({ frontWindows: { ground: 3, upper: 3 }, bays: [{ at: "left", floors: "both" }], garage: { cars: 1, side: "right" } });
    const out = matchPhoto(house(), NEW_PROJECT_APPEARANCE, both, "m-");
    expect(validateDocument(out.document)).toEqual([]);
    expect(out.matched).toEqual(expect.arrayContaining(["a two-storey bay window at the left of the front", "a single garage on the right"]));
    const bays = out.document.levels.map((l) => Object.values(l.openings).filter((o) => o.kind === "window" && o.bay));
    expect(bays.map((b) => b.length)).toEqual([1, 1]);
    expect(bays[0][0].width).toBeCloseTo(bays[1][0].width, 6);
    expect(bays.flat().some((o) => o.kind === "window" && o.shutters)).toBe(false);
    expect(Object.values(level(out.document).rooms).filter((r) => r.type === "garage")).toHaveLength(1);
    // The same photo again: still one garage and one bay a floor.
    const again = matchPhoto(out.document, out.appearance, both, "n-");
    expect(Object.values(level(again.document).rooms).filter((r) => r.type === "garage")).toHaveLength(1);
    expect(again.document.levels.map((l) => Object.values(l.openings).filter((o) => o.kind === "window" && o.bay).length)).toEqual([1, 1]);
  });

  it("says when a bay has no window to be made from, or stands under a veranda", () => {
    const veranda = matchPhoto(house(), NEW_PROJECT_APPEARANCE, reading({ bays: [{ at: "left", floors: "ground" }], porch: { size: "wide", roof: "flat" } }), "m-");
    expect(veranda.skipped.join()).toMatch(/bay window at the left/);
  });

  it("leaves an extension on the front with its own glazing", () => {
    const south = envelope(house()).sides.south;
    const built = apply(house(), { type: "addExtension", extension: { id: "x", wallId: south, width: 3, offset: 8.5, roof: { form: "flat" } } });
    const own = extensionWallIds(built.levels[0]);
    const glazing = (doc: PlanDocument) => Object.values(doc.levels[0].openings).filter((o) => own.has(o.wallId)).map((o) => [o.id, o.offset, o.width]);
    const out = matchPhoto(built, NEW_PROJECT_APPEARANCE, reading({ frontWindows: { ground: 3, upper: 4 }, porch: null, chimneys: [] }), "e-");
    expect(validateDocument(out.document)).toEqual([]);
    expect(glazing(built).length).toBeGreaterThan(0);
    expect(glazing(out.document)).toEqual(glazing(built));
  });

  it("makes dormers narrower, then fewer, to fit a short roof", () => {
    const hipped = { roof: { form: "hipped" as const, finish: "slate" as const, pitch: 40, gables: null }, porch: null, chimneys: [], dormers: { side: "front" as const, count: 3, roof: "gabled" as const } };
    const seven = matchPhoto(newHouse(7.2, 9), NEW_PROJECT_APPEARANCE, reading(hipped), "n-");
    expect(elements(seven.document)).toHaveLength(3);
    expect(seven.matched).toContain("3 dormers on the front");
    const five = matchPhoto(newHouse(4.6, 6), NEW_PROJECT_APPEARANCE, reading(hipped), "o-");
    expect(elements(five.document)).toHaveLength(2);
    expect(five.skipped).toContain("all 3 dormers on the front (2 fit this roof)");
  });

  it("says when a long house can't turn its gables, rather than claiming it did", () => {
    const deep = matchPhoto(newHouse(7, 15), NEW_PROJECT_APPEARANCE, reading({ roof: { form: "gabled", finish: "tile", pitch: 45, gables: "sides" } }), "g-");
    expect(deep.matched[0]).toBe("a 45° gabled tile roof");
    expect(deep.skipped).toContain("the gables at the sides (this house is too deep for them)");
  });

  it("names sides from the street, wherever the garden is", () => {
    expect(compassSide("front", "north")).toBe("south");
    expect(compassSide("left", "north")).toBe("west");
    expect(compassSide("right", "north")).toBe("east");
    expect(compassSide("left", "east")).toBe("north");
    expect(ridgeAxis("front", "north")).toBe("y");
    expect(ridgeAxis("sides", "north")).toBe("x");
    expect(ridgeAxis("front", "west")).toBe("x");
  });

  it("compiles to a strict schema: every field is required", () => {
    expect(() => photoReadingSchema.parse({ ...reading(), roof: undefined })).toThrow();
    // The API refuses a schema with more than 16 nullable fields, and with it every photo.
    const unions = JSON.stringify(betaZodOutputFormat(photoReadingSchema).schema).match(/"anyOf"|"type":\[/g) ?? [];
    expect(unions.length).toBeGreaterThan(5);
    expect(unions.length).toBeLessThanOrEqual(16);
  });
});

describe("look tools", () => {
  const run = (name: string, input: unknown, appearance: Appearance = NEW_PROJECT_APPEARANCE, document = house()): ToolOutcome => {
    const tool = lookTools.find((t) => t.name === name)!;
    return tool.run({ document, brief: DEFAULT_BRIEF, appearance, idPrefix: "l-" }, tool.input.parse(input));
  };

  it("changes the roof and the house-wide colours", () => {
    const out = run("set_house_look", { roofForm: "gabled", roof: "shingle", roofPitchDegrees: 50, gables: "front", walls: "weatherboard", wallColour: "slate_blue", frontDoor: "yellow" });
    if (!out.ok || out.kind !== "change") throw new Error("failed");
    expect(out.appearance).toMatchObject({ roofForm: "gabled", roof: "shingle", roofPitch: 50, gableFacing: "front", exterior: "weatherboard", wallColour: "slate_blue", doorColour: "yellow" });
    expect(out.summary).toBe("Gave the house a 50° gabled shingle roof, the gable facing the street, slate blue painted weatherboard walls, a yellow front door.");
    const back = run("set_house_look", { gables: "auto" }, out.appearance);
    expect(back.ok && back.kind === "change" && back.appearance).not.toHaveProperty("gableFacing");
  });

  it("refuses a look that can't be built", () => {
    expect(run("set_house_look", { walls: "brick", wallColour: "sage" })).toMatchObject({ ok: false });
    expect(run("set_house_look", { roofForm: "flat", roof: "slate" })).toMatchObject({ ok: false });
    expect(run("set_house_look", {})).toMatchObject({ ok: false });
  });

  it("matches a photo in one call, and the summary shows the look", () => {
    const input: Partial<PhotoReading> = reading();
    delete input.isHouse;
    delete input.isRoom;
    delete input.summary;
    const out = run("match_photo", input);
    if (!out.ok || out.kind !== "change") throw new Error("failed");
    expect(out.appearance).toMatchObject({ roofForm: "gabled", exterior: "brick" });
    expect(out.data).toEqual({ notMatched: ["a balcony"] });
    expect(planSummary(out.document, DEFAULT_BRIEF, null, undefined, out.appearance!).look).toEqual({ walls: "brick", frames: "black", frontDoor: "red", roof: { form: "gabled", finish: "slate", pitch: 45, gables: "sides" }, style: "farmhouse" });
  });
});
