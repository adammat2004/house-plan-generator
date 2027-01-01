import { NEW_PROJECT_APPEARANCE } from "@/domain/project/schema";
import { describe, expect, it } from "vitest";
import { exteriorSummary, exteriorTools } from "@/domain/agent/exteriorTools";
import { createToolRegistry } from "@/domain/agent/registry";
import { builtinTools } from "@/domain/agent/tools";
import type { ToolOutcome } from "@/domain/agent/types";
import { DEFAULT_BRIEF } from "@/domain/brief/schema";
import { validateDocument } from "@/domain/commands";
import type { PlanDocument } from "@/domain/plan/types";
import { OUTLINES } from "../fixtures/outlines";
import { apply, envelope, level, newHouse, newOutlineHouse } from "../helpers";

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

/** A 12 × 9 m house with a front door and two windows on the south wall. */
function house(): PlanDocument {
  let doc = newHouse(12, 9);
  const south = envelope(doc).sides.south;
  doc = apply(doc, { type: "addOpening", opening: { id: "door", wallId: south, kind: "door", offset: 7, width: 1, height: 2.1, hinge: "start", swingSide: "left" } });
  doc = apply(doc, { type: "addOpening", opening: { id: "w1", wallId: south, kind: "window", offset: 2, width: 1.2, height: 1.2, sillHeight: 0.9 } });
  doc = apply(doc, { type: "addOpening", opening: { id: "w2", wallId: envelope(doc).sides.north, kind: "window", offset: 2, width: 1.2, height: 1.2, sillHeight: 0.9 } });
  return doc;
}

describe("exterior tools", () => {
  it("adds, changes and removes an extension by side, place and roof", () => {
    const added = changed(house(), "add_extension", { side: "north", widthM: 5, depthM: 3, roof: "gabled", place: "left", finish: "stone" });
    expect(added.summary).toBe("Added a 5.0 × 3.0 m extension on the north side with a gabled roof.");
    const seen = exteriorSummary(level(added.document)).extensions![0];
    expect(seen).toMatchObject({ side: "north", widthM: 5, depthM: 3, roof: "gabled" });
    expect(call(added.document, "update_extension", { extensionId: seen.id, covering: "membrane" })).toMatchObject({ ok: false });
    const moved = changed(added.document, "update_extension", { extensionId: seen.id, side: "east", depthM: 4, roof: "flat", covering: "zinc" });
    expect(exteriorSummary(level(moved.document)).extensions![0]).toMatchObject({ id: seen.id, side: "east", depthM: 4, roof: "flat", covering: "zinc" });
    const gone = changed(moved.document, "remove_extension", { extensionId: seen.id });
    expect(level(gone.document).extensions).toBeUndefined();
    expect(Object.keys(level(gone.document).openings).sort()).toEqual(["door", "w1", "w2"]);
  });

  it("builds an extension of two storeys, and takes one from one storey to two and back", () => {
    expect(call(house(), "add_extension", { side: "north", roof: "gabled", storeys: 2 })).toMatchObject({ ok: false, message: expect.stringContaining("add_floor") });
    const tall = apply(house(), { type: "addLevel" });
    const made = changed(tall, "add_extension", { side: "north", widthM: 5, depthM: 4, roof: "gabled", finish: "stone", storeys: 2 });
    expect(made.summary).toContain("5.0 × 4.0 m, two-storey extension on the north side");
    expect(made.summary).toContain("On the first floor:");
    expect(made.roomIds).toHaveLength(2);
    const [x] = exteriorSummary(made.document.levels[0], made.document).extensions!;
    expect(x).toMatchObject({ storeys: 2, widthM: 5 });
    // It's one extension, told of on the ground floor alone.
    expect(exteriorSummary(made.document.levels[1], made.document).extensions ?? []).toEqual([]);
    const clad = changed(made.document, "update_extension", { extensionId: x.id, finish: "timber" });
    for (const l of clad.document.levels) expect(Object.values(l.walls).filter((w) => w.finish === "timber")).toHaveLength(3);
    const low = changed(clad.document, "update_extension", { extensionId: x.id, storeys: 1 });
    expect(low.document.levels[1].extensions).toBeUndefined();
    const again = changed(low.document, "update_extension", { extensionId: x.id, storeys: 2, widthM: 4 });
    expect(again.summary).toContain("4.0 × 4.0 m, two-storey");
    expect(changed(again.document, "remove_extension", { extensionId: x.id }).document.levels.every((l) => !l.extensions)).toBe(true);
  });

  it("gives a wing its own roof and takes it back", () => {
    const doc = newOutlineHouse(OUTLINES.L);
    const [wing] = exteriorSummary(level(doc)).wings!;
    expect(wing).toEqual({ id: wing.id, reaches: "north", roof: "house" });
    const own = changed(doc, "set_wing_roof", { wingId: wing.id, roof: "flat", covering: "zinc" });
    expect(exteriorSummary(level(own.document)).wings).toEqual([{ id: wing.id, reaches: "north", roof: "flat", covering: "zinc" }]);
    expect(changed(own.document, "set_wing_roof", { wingId: wing.id, roof: "house" }).document.levels[0].wingRoofs).toBeUndefined();
  });

  it("fills a rectangle drawn on a wall with a window of that size, or a door from the floor", () => {
    const south = envelope(house()).sides.south;
    const window = changed(house(), "fill_marked_area", { wallId: south, fromM: 4, toM: 5.5, bottomM: 0.5, topM: 2, what: "window", style: "grid" });
    expect(Object.values(level(window.document).openings).find((o) => o.offset === 4)).toMatchObject({ kind: "window", width: 1.5, sillHeight: 0.5, height: 1.5, style: "grid" });
    const door = changed(house(), "fill_marked_area", { wallId: south, fromM: 10, toM: 11, bottomM: 1, topM: 2.2, what: "door" });
    expect(Object.values(level(door.document).openings).find((o) => o.offset === 10)).toMatchObject({ kind: "door", width: 1, height: 2.2 });
    // Over the window already there, it's refused.
    expect(call(house(), "fill_marked_area", { wallId: south, fromM: 2, toM: 3, bottomM: 1, topM: 2, what: "window" }).ok).toBe(false);
  });

  it("faces one side, or one floor, in its own finish", () => {
    let doc = apply(house(), { type: "addLevel" });
    doc = changed(doc, "set_wall_finish", { finish: "brick", floor: 0 }).document;
    doc = changed(doc, "set_wall_finish", { finish: "timber", floor: 1 }).document;
    expect(Object.values(doc.levels[0].walls).filter((w) => w.role === "external").every((w) => w.finish === "brick")).toBe(true);
    expect(Object.values(doc.levels[1].walls).filter((w) => w.role === "external").every((w) => w.finish === "timber")).toBe(true);
    const painted = changed(doc, "set_wall_finish", { finish: "painted_brick", colour: "sage", side: "west", floor: 0 });
    expect(painted.summary).toBe("Faced the west side on the ground floor in sage painted brick.");
    expect(call(doc, "set_wall_finish", { finish: "brick", colour: "sage" }).ok).toBe(false);
  });

  it("restyles windows and adds shutters", () => {
    const out = changed(house(), "set_window_style", { style: "sash", shutters: true, side: "south" });
    expect(level(out.document).openings.w1).toMatchObject({ style: "sash", shutters: true });
    expect(level(out.document).openings.w2).not.toHaveProperty("style");
    expect(exteriorSummary(level(out.document)).windowStyles).toEqual({ "sash with shutters": 1, casement: 1 });
  });

  it("puts a porch over the front door, and a chimney clear of the windows", () => {
    const porch = changed(house(), "add_porch", {});
    const [p] = Object.values(level(porch.document).elements ?? {});
    expect(p).toMatchObject({ kind: "porch", wallId: envelope(house()).sides.south });
    expect(p.offset + p.width / 2).toBeCloseTo(7.5, 6);
    expect(porch.summary).toMatch(/, centred over the door\./);
    const chimney = changed(porch.document, "add_chimney", { side: "south" });
    const c = Object.values(level(chimney.document).elements ?? {}).find((e) => e.kind === "chimney")!;
    for (const [a, b] of [[2, 3.2], [7, 8], [p.offset, p.offset + p.width]]) expect(c.offset >= b - 1e-6 || c.offset + c.width <= a + 1e-6).toBe(true);
  });

  it("says so when a door near the corner keeps a portico from being centred on it", () => {
    const doc = house();
    const cornered = apply(doc, { type: "updateOpening", openingId: Object.values(level(doc).openings).find((o) => o.kind === "door")!.id, changes: { offset: 0.6 } });
    expect(changed(cornered, "add_porch", { style: "portico" }).summary).toMatch(/over the door but not centred on it: the door is [\d.]+ m to one side/);
  });

  it("spaces dormers along the top floor and removes them by id", () => {
    const doc = apply(house(), { type: "addLevel" });
    const out = changed(doc, "add_dormers", { side: "south", count: 3 });
    const dormers = Object.values(doc.levels[1].elements ?? {}).length + Object.values(out.document.levels[1].elements ?? {}).length;
    expect(dormers).toBe(3);
    const summary = exteriorSummary(out.document.levels[1]);
    expect(summary.elements).toHaveLength(3);
    const removed = changed(out.document, "remove_exterior_element", { elementId: summary.elements![0].id });
    expect(Object.values(removed.document.levels[1].elements ?? {})).toHaveLength(2);
    expect(call(doc, "add_dormers", { side: "south", count: 4, widthM: 4 }).ok).toBe(false);
  });
});
