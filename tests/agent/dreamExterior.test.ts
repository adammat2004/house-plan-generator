import { describe, expect, it } from "vitest";
import { exteriorSummary, exteriorTools } from "@/domain/agent/exteriorTools";
import { gardenSummary, gardenTools } from "@/domain/agent/gardenTools";
import { createToolRegistry } from "@/domain/agent/registry";
import { builtinTools } from "@/domain/agent/tools";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import { exteriorFacts } from "@/domain/design/exteriorFacts";
import { exteriorTarget, renderPrompt, renderViewFor } from "@/domain/design/renderRequest";
import { GROUND_KINDS, GROUND_STYLES, isStyledGround } from "@/domain/exterior/catalog";
import type { PlanDocument } from "@/domain/plan/types";
import { NEW_PROJECT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { apply, envelope, level, newHouse } from "../helpers";

const registry = createToolRegistry([...builtinTools, ...exteriorTools, ...gardenTools]);
const pitched: Appearance = { ...NEW_PROJECT_APPEARANCE, roofForm: "hipped", roof: "slate" };
let n = 0;
function call(document: PlanDocument, name: string, input: unknown, appearance = pitched) {
  const tool = registry.get(name)!;
  return tool.run({ document, brief: DEFAULT_BRIEF, appearance, idPrefix: `d${++n}-` }, tool.input.parse(input));
}
function changed(document: PlanDocument, name: string, input: unknown, appearance = pitched) {
  const out = call(document, name, input, appearance);
  if (!out.ok || out.kind !== "change") throw new Error(`${name} failed: ${out.ok ? "not a change" : out.message}`);
  expect(validateDocument(out.document)).toEqual([]);
  return out;
}
const house = (width = 16, depth = 10) => {
  let doc = newHouse(width, depth);
  const { sides } = envelope(doc);
  doc = apply(doc, { type: "setRearWall", wallId: sides.north });
  return apply(doc, { type: "addOpening", opening: { id: "door", wallId: sides.south, kind: "door", offset: width / 2 - 0.5, width: 1, height: 2.1, hinge: "start", swingSide: "left" } });
};
const roomId = (doc: PlanDocument) => Object.keys(level(doc).rooms)[0];

describe("the assistant and a dream home's outside", () => {
  it("adds every kind and sort of thing there is for the garden", () => {
    for (const kind of GROUND_KINDS)
      for (const style of isStyledGround(kind) ? GROUND_STYLES[kind] : [undefined]) {
        const { document } = changed(house(), "add_to_garden", { kind, ...(style ? { style } : {}) });
        expect(gardenSummary(level(document)).items, `${kind} ${style}`).toHaveLength(1);
        if (style) expect(gardenSummary(level(document)).items![0].style).toBe(style);
      }
  });

  it("builds up a resort garden one thing at a time, and restyles it", () => {
    let doc = house();
    for (const ask of [{ kind: "pool", style: "freeform", surround: "decking" }, { kind: "garden_room", style: "pool_house" }, { kind: "hot_tub" }, { kind: "pergola", style: "white" }, { kind: "tree", style: "palm" }, { kind: "tree", style: "palm" }, { kind: "gates" }]) doc = changed(doc, "add_to_garden", ask).document;
    const items = gardenSummary(level(doc)).items!;
    expect(items).toHaveLength(7);
    const pool = items.find((i) => i.kind === "pool")!;
    expect(changed(doc, "update_garden_item", { itemId: pool.id, style: "oval", widthM: 8 }).summary).toBe("Changed the pool: 8.0 × 4.2 m (oval).");
  });

  it("says why a look doesn't go with a thing", () => {
    expect(call(house(), "add_to_garden", { kind: "pool", style: "palm" })).toMatchObject({ ok: false, message: "A pool can be rectangle, rounded, oval, freeform, l_shaped." });
    expect(call(house(), "add_to_garden", { kind: "pergola", roof: "flat" })).toMatchObject({ ok: false });
    expect(call(house(), "add_to_garden", { kind: "tree", surround: "paving" })).toMatchObject({ ok: false });
  });

  it("puts a portico over the front door, and narrows it for a narrow house", () => {
    const wide = changed(house(), "add_porch", { style: "portico" });
    expect(exteriorSummary(level(wide.document)).elements![0]).toMatchObject({ kind: "porch", style: "portico", side: "south", widthM: 6.4 });
    expect(exteriorSummary(level(changed(house(6, 8), "add_porch", { style: "portico" }).document)).elements![0].widthM).toBeLessThan(6.4);
  });

  it("lays solar panels and rooflights in the roof, never on a gable end", () => {
    const solar = changed(house(), "add_to_roof", { what: "solar" });
    expect(solar.summary).toBe("Added 4.3 m of solar panels on the south side of the roof.");
    const lights = changed(solar.document, "add_to_roof", { what: "rooflight", count: 3 });
    expect(lights.summary).toBe("Added 3 rooflights on the north side of the roof.");
    expect(call(house(), "add_to_roof", { what: "solar", side: "east" }, { ...pitched, roofForm: "gabled" })).toMatchObject({ ok: false, code: "no-slope" });
  });

  it("makes a wall of glass, glass doors, and arched and round windows", () => {
    const doc = house();
    const glass = changed(doc, "add_window", { roomId: roomId(doc), side: "north", glassWall: true });
    const made = Object.values(level(glass.document).openings).find((o) => o.kind === "window")!;
    expect(made).toMatchObject({ width: 4.6, style: "panes", sillHeight: 0.02 });
    expect(changed(doc, "add_door", { roomId: roomId(doc), side: "north", widthM: 3.6 }).summary).toContain("3.6 m door");
    const round = changed(doc, "add_window", { roomId: roomId(doc), side: "east", shape: "round" });
    expect(Object.values(level(round.document).openings).find((o) => o.kind === "window")).toMatchObject({ shape: "round", width: 0.9, height: 0.9 });
    const arched = changed(round.document, "set_window_style", { shape: "arched" });
    expect(exteriorSummary(level(arched.document)).windowStyles).toEqual({ "arched casement": 1 });
  });

  it("puts a wall of glass where a garden door and windows stand, and keeps the door beside it", () => {
    let doc = changed(house(10), "add_door", { roomId: roomId(house(10)), side: "north", widthM: 1.6 }).document;
    doc = changed(doc, "add_window", { roomId: roomId(doc), side: "north" }).document;
    const openings = (d: PlanDocument) => Object.values(level(d).openings).filter((o) => o.wallId === north.wallId).sort((a, b) => a.offset - b.offset);
    const north = Object.values(level(doc).openings).find((o) => o.width === 1.6)!;
    const refused = call(doc, "add_window", { roomId: roomId(doc), side: "north", glassWall: true, widthM: 6 });
    expect(refused).toMatchObject({ ok: false, code: "no-space" });
    expect(!refused.ok && refused.message).toMatch(/is the widest that fits beside what's there.*With replace it fits/);
    const out = changed(doc, "add_window", { roomId: roomId(doc), side: "north", glassWall: true, widthM: 6, replace: true });
    expect(out.summary).toContain("moved the 1.6 m door to the end of it");
    const now = openings(out.document);
    expect(now.filter((o) => o.kind === "window").map((o) => o.width)).toContain(6);
    expect(now.find((o) => o.id === north.id)).toMatchObject({ kind: "door", width: 1.6 });
    for (let i = 1; i < now.length; i++) expect(now[i].offset).toBeGreaterThanOrEqual(now[i - 1].offset + now[i - 1].width);
    // Too wide even so: it says what would go in.
    const most = call(doc, "add_window", { roomId: roomId(doc), side: "north", glassWall: true, widthM: 8, replace: true });
    if (!most.ok) expect(most.message).toMatch(/fits with replace/);
  });

  it("never moves the front door for a wall of glass", () => {
    const doc = house();
    const door = Object.values(level(doc).openings).find((o) => o.kind === "door")!;
    const out = call(doc, "add_window", { roomId: roomId(doc), side: "south", glassWall: true, widthM: 8, replace: true });
    const after = out.ok && out.kind === "change" ? out.document : doc;
    expect(level(after).openings[door.id]).toEqual(door);
  });

  it("tells the photo what's there", () => {
    let doc = changed(house(), "add_porch", { style: "portico" }).document;
    doc = changed(doc, "add_to_garden", { kind: "pool", style: "oval" }).document;
    doc = changed(doc, "add_to_roof", { what: "solar", side: "north" }).document;
    expect(exteriorFacts(doc, pitched)!.garden).toEqual([{ kind: "pool", where: "rear", style: "oval" }]);
    const view = renderViewFor(doc, exteriorTarget("aerial"), pitched)!;
    const prompt = renderPrompt(view, "warm_minimal");
    expect(prompt).toContain("a grand full-height portico of tall classical columns under a pediment on the front");
    expect(prompt).toContain("an oval swimming pool on the back");
    expect(prompt).toContain("solar panels");
  });
});
