import { describe, expect, it } from "vitest";
import { applyCommand, createPlanDocument, validateDocument } from "@/domain/commands";
import { deriveLevelGeometry, deriveRoomRegions, deriveWallMass } from "@/domain/geometry/derive";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { checkOutlineRing, offsetRing, outlineEdges, outsideToAxis, type EnvelopeSide } from "@/domain/geometry/outline";
import { multiPolygonArea, ringSignedArea } from "@/domain/geometry/polygons";
import { roomWalls } from "@/domain/design/analysis";
import type { Point2 } from "@/domain/plan/types";

const ring = (s: string): Point2[] => s.split(" ").map((p) => { const [x, y] = p.split(",").map(Number); return { x, y }; });
const HOUSES = {
  chamfer: ring("0,0 14,0 14,8 10,12 0,12"),
  diamond: ring("8,0 16,8 8,16 0,8"),
  octagon: ring("4,0 10,0 14,4 14,10 10,14 4,14 0,10 0,4"),
  triangle: ring("0,0 18,0 9,14"),
  arrow: ring("0,0 16,0 16,9 8,14 0,9"),
  splayed: ring("0,0 9,0 17,6 13.4,10.8 7.5,6.4 7.5,14 0,14"),
};

describe("houses with walls at an angle", () => {
  for (const [name, outline] of Object.entries(HOUSES)) {
    it(`${name}: a valid house with one room and the right areas`, () => {
      const doc = createPlanDocument({ id: name, outline });
      expect(validateDocument(doc)).toEqual([]);
      const env = analyzeEnvelope(doc.levels[0]);
      if (!env.ok) throw new Error(env.message);
      expect(env.info.angled).toBe(true);
      expect(env.info.isRectangle).toBe(false);
      expect(env.info.grossArea).toBeCloseTo(ringSignedArea(outline), 1);
      const [room] = deriveRoomRegions(doc.levels[0]);
      expect(room.clearArea).toBeCloseTo(ringSignedArea(env.info.insideRing), 2);
      expect(multiPolygonArea(deriveWallMass(doc.levels[0]))).toBeCloseTo(env.info.grossArea - ringSignedArea(env.info.insideRing), 2);
      // Every wall is one of the room's.
      expect(roomWalls(doc.levels[0], Object.keys(doc.levels[0].rooms)[0]).map((w) => w.wallId).sort()).toEqual([...doc.levels[0].envelope.wallIds].sort());
      for (const side of ["north", "south", "east", "west"] as EnvelopeSide[]) expect(doc.levels[0].walls[env.info.sides[side]]).toBeDefined();
    });
  }

  it("takes inside walls that end on a wall at an angle, and doors and windows in it", () => {
    let doc = createPlanDocument({ id: "c", outline: HOUSES.chamfer });
    const env = analyzeEnvelope(doc.levels[0]);
    if (!env.ok) throw new Error(env.message);
    const slant = env.info.edges.find((e) => outlineEdges(env.info.axisRing)[e.index].oblique)!;
    const { start, end } = slant.axis;
    // A wall up x = 12 from the south wall to the slant.
    const y = Math.round((start.y + ((12 - start.x) * (end.y - start.y)) / (end.x - start.x)) * 1000) / 1000;
    const run = (c: Parameters<typeof applyCommand>[1]) => {
      const r = applyCommand(doc, c);
      if (!r.ok) throw new Error(r.issues[0].message);
      doc = r.document;
    };
    run({ type: "addWall", wallId: "w", start: { x: 12, y: 0.15 }, end: { x: 12, y }, thickness: 0.1 });
    expect(Object.keys(doc.levels[0].rooms)).toHaveLength(2);
    const areas = deriveRoomRegions(doc.levels[0]).reduce((a, r) => a + r.clearArea, 0);
    expect(areas).toBeCloseTo(ringSignedArea(env.info.insideRing) - multiPolygonArea([deriveLevelGeometry(doc.levels[0]).footprints.get("w")!.polygon]), 0);
    run({ type: "addOpening", opening: { id: "win", kind: "window", wallId: slant.wallId, offset: 0.7, width: 1.2, height: 1.2, sillHeight: 0.9 } as never });
    expect(validateDocument(doc)).toEqual([]);
    const across = applyCommand(doc, { type: "addOpening", opening: { id: "bad", kind: "window", wallId: slant.wallId, offset: slant.axis.length / 2 - 0.5, width: 1, height: 1.2, sillHeight: 0.9 } as never });
    expect(across.ok).toBe(false);
  });

  it("refuses corners too sharp to build, and outlines that cross themselves", () => {
    const check = (s: string) => checkOutlineRing(outsideToAxis(ring(s), 0.3), 0.3)?.message;
    expect(check("0,0 20,0 20,4")).toMatch(/too sharp/);
    expect(check("0,0 12,0 2,10 12,10")).toMatch(/touches itself|counterclockwise|sharp/);
    expect(check("0,0 14,0 14,8 10,12 0,12")).toBeUndefined();
  });

  it("moves every wall out by the same distance and back", () => {
    for (const outline of Object.values(HOUSES)) {
      const back = offsetRing(offsetRing(outline, 0.4), -0.4);
      back.forEach((p, i) => {
        expect(p.x).toBeCloseTo(outline[i].x, 6);
        expect(p.y).toBeCloseTo(outline[i].y, 6);
      });
    }
  });
});
