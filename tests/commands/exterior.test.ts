import { describe, expect, it } from "vitest";
import { applyCommand, parsePlanDocumentJson, serializePlanDocument, validateDocument } from "@/domain/commands";
import { wallLayers } from "@/domain/exterior/buildUp";
import { deriveLevelGeometry } from "@/domain/geometry/derive";
import { pointAtParam } from "@/domain/geometry/walls";
import type { PlanDocument } from "@/domain/plan/types";
import { addWall, apply, envelope, level, newHouse, reject } from "../helpers";

const facing = (doc: PlanDocument, side: "north" | "south" | "east" | "west") => envelope(doc).sides[side];
const porch = (doc: PlanDocument, offset = 4, width = 2.4) =>
  apply(doc, { type: "addElement", element: { id: "porch", kind: "porch", wallId: facing(doc, "south"), offset, width, depth: 1.5, roof: "gabled" } });
const worldOf = (doc: PlanDocument, id: string) => {
  const e = level(doc).elements![id];
  return pointAtParam(deriveLevelGeometry(level(doc)).axes.get(e.wallId)!, e.offset);
};

describe("wall finishes", () => {
  it("faces chosen outside walls with their own finish and colour, and clears it again", () => {
    const doc = newHouse(12, 9);
    const south = facing(doc, "south");
    const done = apply(doc, { type: "setWallFinish", wallIds: [south], finish: "painted_brick", colour: "sage" });
    expect(level(done).walls[south]).toMatchObject({ finish: "painted_brick", finishColour: "sage" });
    const cleared = apply(done, { type: "setWallFinish", wallIds: [south], finish: null });
    expect(level(cleared).walls[south]).toEqual(level(doc).walls[south]);
  });

  it("refuses inside walls and colours a finish can't take", () => {
    const doc = addWall(newHouse(12, 9), "split", [6, 0.15], [6, 8.85]);
    expect(reject(doc, { type: "setWallFinish", wallIds: ["split"], finish: "brick" })[0].code).toBe("invalid-value");
    expect(reject(doc, { type: "setWallFinish", wallIds: [facing(doc, "east")], finish: "brick", colour: "sage" })[0].message).toMatch(/colour/);
  });

  it("is kept by both pieces when the wall splits", () => {
    const doc = apply(newHouse(12, 9), { type: "setWallFinish", wallIds: [facing(newHouse(12, 9), "north")], finish: "timber" });
    const bay = apply(doc, { type: "moveOutlineEdge", wallId: facing(doc, "north"), from: 4.5, to: 7.7, outward: 1 });
    const north = envelope(bay).wallsFacing.north;
    expect(north.length).toBeGreaterThan(1);
    for (const id of north) expect(level(bay).walls[id].finish).toBe("timber");
  });
});

describe("window styles", () => {
  it("are kept on the window and cleared with null", () => {
    let doc = newHouse(12, 9);
    doc = apply(doc, { type: "addOpening", opening: { id: "w", wallId: facing(doc, "south"), kind: "window", offset: 2, width: 1.2, height: 1.2, sillHeight: 0.9, style: "sash", shutters: true } });
    expect(level(doc).openings.w).toMatchObject({ style: "sash", shutters: true });
    doc = apply(doc, { type: "updateOpening", openingId: "w", changes: { width: 1.4 } });
    expect(level(doc).openings.w).toMatchObject({ style: "sash", shutters: true, width: 1.4 });
    doc = apply(doc, { type: "updateOpening", openingId: "w", changes: { style: null, shutters: false } });
    expect(level(doc).openings.w).not.toHaveProperty("style");
    expect(level(doc).openings.w).not.toHaveProperty("shutters");
  });
});

describe("porches, chimneys and dormers", () => {
  it("adds, edits and removes a porch, with a stable id", () => {
    const doc = porch(newHouse(12, 9));
    expect(level(doc).elements?.porch).toMatchObject({ kind: "porch", width: 2.4, depth: 1.5, roof: "gabled" });
    const wider = apply(doc, { type: "updateElement", elementId: "porch", changes: { width: 3, roof: "flat" } });
    expect(level(wider).elements?.porch).toMatchObject({ width: 3, roof: "flat" });
    const gone = apply(wider, { type: "deleteElement", elementId: "porch" });
    expect(level(gone)).not.toHaveProperty("elements");
  });

  it("moves to another outside wall on the same floor, and refuses an inside one", () => {
    const doc = porch(newHouse(12, 9));
    const east = facing(doc, "east");
    const moved = apply(doc, { type: "updateElement", elementId: "porch", changes: { wallId: east, offset: 2 } });
    expect(level(moved).elements?.porch).toMatchObject({ wallId: east, offset: 2, width: 2.4 });
    expect(reject(doc, { type: "updateElement", elementId: "porch", changes: { wallId: east, offset: 8 } })[0].code).toBe("opening-out-of-bounds");
    const split = addWall(doc, "split", [6, 0.15], [6, 8.85]);
    expect(reject(split, { type: "updateElement", elementId: "porch", changes: { wallId: "split", offset: 1 } })[0].message).toMatch(/outside wall/);
    expect(reject(doc, { type: "updateElement", elementId: "porch", changes: { wallId: "nope" } })[0].code).toBe("not-found");
  });

  it("makes an id when none is given", () => {
    const doc = newHouse(12, 9);
    const result = applyCommand(doc, { type: "addElement", element: { kind: "chimney", wallId: facing(doc, "east"), offset: 4, width: 0.9, depth: 0.6 } });
    expect(result.ok && result.createdIds).toEqual(["chimney-1"]);
  });

  it("refuses elements off an outside wall, past its end, or clashing", () => {
    const doc = addWall(newHouse(12, 9), "split", [6, 0.15], [6, 8.85]);
    const south = facing(doc, "south");
    expect(reject(doc, { type: "addElement", element: { kind: "porch", wallId: "split", offset: 1, width: 2, depth: 1.5, roof: "flat" } })[0].message).toMatch(/outside wall/);
    expect(reject(doc, { type: "addElement", element: { kind: "porch", wallId: south, offset: 10.5, width: 2.4, depth: 1.5, roof: "flat" } })[0].code).toBe("opening-out-of-bounds");
    expect(reject(doc, { type: "addElement", element: { kind: "porch", wallId: south, offset: 1, width: 0.5, depth: 1.5, roof: "flat" } })[0].message).toMatch(/width/);
    const withPorch = porch(doc);
    expect(reject(withPorch, { type: "addElement", element: { kind: "chimney", wallId: south, offset: 5, width: 0.9, depth: 0.6 } })[0].code).toBe("opening-overlap");
    const withWindow = apply(doc, { type: "addOpening", opening: { id: "w", wallId: south, kind: "window", offset: 1, width: 1.2, height: 1.2, sillHeight: 0.9 } });
    expect(reject(withWindow, { type: "addElement", element: { kind: "chimney", wallId: south, offset: 1.5, width: 0.9, depth: 0.6 } })[0].message).toMatch(/cover window/);
  });

  it("keeps porches and chimneys on the ground floor and dormers on the top one", () => {
    const doc = apply(newHouse(12, 9), { type: "addLevel" });
    const upper = doc.levels[1];
    const wall = upper.envelope.wallIds[0];
    expect(reject(doc, { type: "addElement", levelId: upper.id, element: { kind: "porch", wallId: wall, offset: 1, width: 2, depth: 1.5, roof: "flat" } })[0].message).toMatch(/ground floor/);
    expect(reject(doc, { type: "addElement", element: { kind: "dormer", wallId: facing(doc, "south"), offset: 1, width: 1.6, roof: "gabled" } })[0].message).toMatch(/top floor/);
    const dormer = apply(doc, { type: "addElement", levelId: upper.id, element: { kind: "dormer", wallId: wall, offset: 1, width: 1.6, roof: "gabled" } });
    expect(Object.values(dormer.levels[1].elements ?? {})).toHaveLength(1);
  });

  it("stays put in the world when its wall is pushed out or split", () => {
    const doc = porch(newHouse(12, 9));
    const before = worldOf(doc, "porch");
    const pushed = apply(doc, { type: "moveOutlineEdge", wallId: facing(doc, "south"), outward: 1 });
    expect(worldOf(pushed, "porch")).toEqual({ x: before.x, y: before.y - 1 });
    // A bay elsewhere on the wall splits it; the porch moves to whichever piece holds it.
    const bay = apply(doc, { type: "moveOutlineEdge", wallId: facing(doc, "south"), from: 8, to: 11, outward: 1 });
    expect(worldOf(bay, "porch")).toEqual(before);
    expect(validateDocument(bay)).toEqual([]);
  });

  it("is dropped when its wall becomes too short", () => {
    const doc = porch(newHouse(12, 9), 0.5, 8);
    const narrow = apply(doc, { type: "resizeFootprint", width: 6 });
    expect(level(narrow)).not.toHaveProperty("elements");
  });

  it("round-trips through a saved file", () => {
    let doc = porch(newHouse(12, 9));
    doc = apply(doc, { type: "setWallFinish", wallIds: [facing(doc, "west")], finish: "stone" });
    const loaded = parsePlanDocumentJson(serializePlanDocument(doc));
    expect(loaded.ok && loaded.document).toEqual(doc);
  });

  it("opens files saved before the exterior model", () => {
    const doc = newHouse(12, 9);
    const loaded = parsePlanDocumentJson(JSON.stringify({ ...doc, schemaVersion: 6 }));
    expect(loaded.ok && loaded.document).toEqual(doc);
  });
});

describe("wall build-ups", () => {
  it("add up to the wall's thickness, outside first", () => {
    for (const finish of ["white_render", "brick", "timber", "stone"] as const) {
      for (const thickness of [0.25, 0.3, 0.45]) {
        const layers = wallLayers({ role: "external", thickness, finish });
        expect(layers.reduce((s, l) => s + l.thickness, 0)).toBeCloseTo(thickness, 6);
        expect(layers[0].role).toBe("facing");
        expect(layers.at(-1)!.role).toBe("lining");
        expect(layers.every((l) => l.thickness > 0)).toBe(true);
      }
    }
    const partition = wallLayers({ role: "internal", thickness: 0.1 });
    expect(partition.map((l) => l.role)).toEqual(["lining", "structure", "lining"]);
  });
});
