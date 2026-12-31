import { describe, expect, it } from "vitest";
import { exteriorFacts } from "@/domain/design/exteriorFacts";
import { renderKey, renderPrompt, renderRequestSchema, renderViewFor } from "@/domain/design/renderRequest";
import type { PlanDocument } from "@/domain/plan/types";
import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { buildElevations } from "@/editor/rendering/drawing/elevations";
import { drawElevations, DRAWING_AREA, type Pen } from "@/editor/rendering/drawing/sheets";
import { apply, envelope, newHouse } from "../helpers";

const LOOK: Appearance = { ...DEFAULT_APPEARANCE, roof: "slate", roofForm: "hipped" };
const sides = (doc: PlanDocument) => envelope(doc).sides;

/** A box house: brick front, sash windows with shutters, a gabled porch on the front and a chimney on the east side. */
function dressed() {
  let doc = newHouse(12, 9);
  const s = sides(doc);
  doc = apply(doc, { type: "setWallFinish", wallIds: [s.south], finish: "brick" });
  doc = apply(doc, { type: "addOpening", opening: { id: "w", wallId: s.south, kind: "window", offset: 1, width: 1.2, height: 1.4, sillHeight: 0.9, style: "sash", shutters: true } });
  doc = apply(doc, { type: "addElement", element: { kind: "porch", wallId: s.south, offset: 6, width: 2.4, depth: 1.5, roof: "gabled" } });
  doc = apply(doc, { type: "addElement", element: { kind: "chimney", wallId: s.east, offset: 4, width: 0.9, depth: 0.6 } });
  return doc;
}

describe("elevations show the exterior model", () => {
  it("gives a wall its own facing and a window its bars and shutters", () => {
    const [front, rear] = buildElevations(dressed(), "hipped");
    expect(front.walls.every((w) => w.finish === "brick")).toBe(true);
    expect(rear.walls.every((w) => !w.finish)).toBe(true);
    const window = front.openings.find((o) => o.kind === "window")!;
    expect(window.style).toBe("sash");
    expect(window.bars.length).toBeGreaterThanOrEqual(1);
    expect(window.shutters).toHaveLength(2);
    // Either side of the window, as tall as it.
    expect(window.shutters[0].u1).toBeLessThan(window.u0);
    expect(window.shutters[1].u0).toBeGreaterThan(window.u1);
    expect(window.shutters[0].z1 - window.shutters[0].z0).toBeCloseTo(window.z1 - window.z0, 6);
  });

  it("puts a porch in front of the front wall and a chimney above the roof", () => {
    const [front, rear, left, right] = buildElevations(dressed(), "hipped");
    const porch = front.elements.filter((e) => e.element === "porch");
    expect(porch.length).toBeGreaterThan(0);
    expect(porch.every((p) => p.front)).toBe(true);
    expect(front.elementRoofs.some((r) => r.element === "porch" && r.front)).toBe(true);
    // The porch is nearer the viewer than the wall it stands against.
    expect(Math.min(...porch.map((p) => p.depth))).toBeLessThan(front.walls[0].depth);
    // The chimney is on the east side: the right side seen from the front (south).
    const stack = right.elements.filter((e) => e.element === "chimney");
    expect(stack.length).toBeGreaterThan(0);
    expect(stack.every((p) => p.front)).toBe(true);
    // It clears the roof near it, well above the eaves.
    const eaves = Math.min(...right.roofs.flatMap((r) => r.points.map((p) => p.z)));
    expect(Math.max(...stack.map((p) => p.z1))).toBeGreaterThan(eaves + 1.5);
    // From the other sides it is seen too, but behind the house.
    expect(front.elements.filter((e) => e.element === "chimney").every((p) => !p.front)).toBe(true);
    expect(left.elements.some((e) => e.element === "chimney")).toBe(true);
    expect(rear.elements.filter((e) => e.element === "porch").every((p) => !p.front)).toBe(true);
    // The drawing is tall enough for it.
    expect(right.extent.top).toBeGreaterThanOrEqual(Math.max(...right.elements.map((e) => e.z1)));
  });

  it("shows a dormer on its roof slope, in front of the roof", () => {
    let doc = apply(newHouse(12, 9), { type: "addLevel" });
    const upper = doc.levels[1];
    const env = envelope({ ...doc, levels: [upper] });
    doc = apply(doc, { type: "addElement", levelId: upper.id, element: { kind: "dormer", wallId: env.sides.south, offset: 2, width: 1.6, roof: "gabled" } });
    const [front] = buildElevations(doc, "hipped");
    const dormer = front.elements.filter((e) => e.element === "dormer");
    expect(dormer.some((p) => p.paint === "glass")).toBe(true);
    expect(dormer.every((p) => p.front)).toBe(true);
    // Above the upper floor's walls.
    expect(Math.min(...dormer.filter((p) => p.paint === "glass").map((p) => p.z0))).toBeGreaterThan(upper.elevation + upper.defaultWallHeight);
  });

  it("draws coursing, bars, shutters and elements on the PDF sheet", () => {
    const calls: string[] = [];
    const pen = new Proxy({} as Pen, { get: (_t, name) => (name === "getTextWidth" ? () => 10 : (...args: unknown[]) => calls.push(`${String(name)}:${args.join(",")}`)) });
    const plain = (() => {
      calls.length = 0;
      drawElevations(pen, buildElevations(newHouse(12, 9), "hipped"), DRAWING_AREA, "white_render");
      return calls.length;
    })();
    calls.length = 0;
    drawElevations(pen, buildElevations(dressed(), "hipped"), DRAWING_AREA, "white_render");
    expect(calls.length).toBeGreaterThan(plain + 20);
  });
});

describe("photos are told about the exterior model", () => {
  it("names the facings, windows, shutters and elements in the prompt", () => {
    const view = renderViewFor(dressed(), { kind: "exterior" }, LOOK)!;
    expect(renderRequestSchema.shape.view.parse(view)).toEqual(view);
    const prompt = renderPrompt(view, "modern");
    expect(prompt).toMatch(/the front faced in red-brown brick/);
    expect(prompt).toMatch(/sliding sash windows/);
    expect(prompt).toMatch(/shutters/);
    expect(prompt).toMatch(/a gabled porch with slim posts on the front/);
    expect(prompt).toMatch(/a red-brown brick chimney stack with chimney pots on the right-hand side/);
    // From the back, the porch can't be seen and the chimney is on the left.
    const rear = renderPrompt(renderViewFor(dressed(), { kind: "exterior", angle: "rear" }, LOOK)!, "modern");
    expect(rear).not.toMatch(/porch/);
    expect(rear).toMatch(/chimney stack with chimney pots on the left-hand side/);
  });

  it("calls the house by the facing that covers most of it", () => {
    let doc = newHouse(12, 9);
    const s = sides(doc);
    doc = apply(doc, { type: "setWallFinish", wallIds: [s.south, s.north, s.east], finish: "timber" });
    const facts = exteriorFacts(doc, LOOK)!;
    expect(facts.main).toEqual({ finish: "timber" });
    expect(facts.accents).toEqual([{ where: "left", finish: "white_render" }]);
    const prompt = renderPrompt(renderViewFor(doc, { kind: "exterior" }, LOOK)!, "modern");
    expect(prompt).toMatch(/: vertical timber cladding,/);
    expect(prompt).toMatch(/the left-hand side faced in smooth white render/);
  });

  it("names a storey faced on its own", () => {
    let doc = apply(newHouse(12, 9), { type: "addLevel" });
    const upper = doc.levels[1];
    doc = apply(doc, { type: "setWallFinish", wallIds: [...upper.envelope.wallIds], finish: "timber" });
    const view = renderViewFor(doc, { kind: "exterior" }, LOOK)!;
    expect(renderPrompt(view, "modern")).toMatch(/the upper floor of the front faced in vertical timber cladding/);
  });

  it("leaves a plain house's prompt and photo key as they were", () => {
    const doc = newHouse(12, 9);
    const view = renderViewFor(doc, { kind: "exterior" }, LOOK)!;
    expect(view).not.toHaveProperty("facings");
    expect(view).not.toHaveProperty("elements");
    expect(renderPrompt(view, "modern")).not.toMatch(/It has/);
    // And changing the exterior model makes the photo out of date.
    expect(renderKey(dressed(), { kind: "exterior" }, LOOK, "modern")).not.toBe(renderKey(newHouse(12, 9), { kind: "exterior" }, LOOK, "modern"));
  });

  it("only mentions dormers that the roof can hold", () => {
    let doc = apply(newHouse(12, 9), { type: "addLevel" });
    const upper = doc.levels[1];
    const env = envelope({ ...doc, levels: [upper] });
    doc = apply(doc, { type: "addElement", levelId: upper.id, element: { kind: "dormer", wallId: env.sides.east, offset: 2, width: 1.6, roof: "flat" } });
    // On a gabled roof the east wall is a gable end, so the dormer isn't built.
    expect(exteriorFacts(doc, { ...LOOK, roofForm: "gabled" })!.elements).toEqual([]);
    expect(exteriorFacts(doc, LOOK)!.elements).toEqual([{ kind: "dormer", where: "right", roof: "flat" }]);
  });
});

describe("gables facing a chosen way", () => {
  it("are named in the photo prompt and change the photo's key", () => {
    const doc = newHouse(12, 9);
    const gabled = { ...LOOK, roofForm: "gabled" as const };
    const view = renderViewFor(doc, { kind: "exterior" }, { ...gabled, gableFacing: "front" })!;
    expect(renderRequestSchema.shape.view.parse(view)).toEqual(view);
    expect(renderPrompt(view, "modern")).toMatch(/the main gable facing the street/);
    expect(renderPrompt(renderViewFor(doc, { kind: "exterior" }, gabled)!, "modern")).not.toMatch(/gable facing/);
  });

  it("move the gable ends, so dormers show on the sides they now can", () => {
    let doc = newHouse(12, 9);
    const s = sides(doc);
    doc = apply(doc, { type: "addElement", element: { kind: "dormer", wallId: s.east, offset: 3, width: 1.6, roof: "gabled" } });
    const gabled = { ...LOOK, roofForm: "gabled" as const };
    expect(exteriorFacts(doc, gabled)!.elements).toEqual([]);
    expect(exteriorFacts(doc, { ...gabled, gableFacing: "front" })!.elements).toEqual([{ kind: "dormer", where: "right", roof: "gabled" }]);
  });
});

describe("extensions in photos", () => {
  it("are told apart from the house, with their own roof, and change what a photo is current for", () => {
    const plain = newHouse(12, 9);
    const doc = apply(plain, { type: "addExtension", extension: { id: "x", wallId: sides(plain).north, offset: 3, width: 5, depth: 3, roof: { form: "flat" } } });
    const target = { kind: "exterior", angle: "rear" } as const;
    const view = renderViewFor(doc, target, LOOK)!;
    expect(view).toMatchObject({ sections: [{ kind: "extension", where: "rear", roof: "flat", covering: "membrane" }] });
    expect(view).not.toHaveProperty("shape");
    expect(renderPrompt(view, "modern")).toContain("a single-storey extension on the back with its own flat dark roof");
    const gabled = apply(doc, { type: "updateExtension", extensionId: "x", changes: { roof: { form: "gabled" } } });
    expect(renderKey(gabled, target, LOOK, "modern")).not.toBe(renderKey(doc, target, LOOK, "modern"));
  });
});
