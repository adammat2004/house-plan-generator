import { describe, expect, it } from "vitest";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { distanceToRing, intersection, multiPolygonArea, union, type MultiPolygon } from "@/domain/geometry/polygons";
import { groundRect, groundsOf, placeGround } from "@/domain/exterior/grounds";
import { ringOnPlan, toPlot } from "@/domain/exterior/plotLay";
import type { PlanDocument } from "@/domain/plan/types";
import type { Site } from "@/domain/project/site";
import { buildGarden, type Garden } from "@/editor/rendering/scene/garden";
import { apply, level, newHouse } from "../helpers";

const door = (doc: PlanDocument, id: string, wall: number, offset: number, width = 0.9) =>
  apply(doc, { type: "addOpening", opening: { id, wallId: level(doc).envelope.wallIds[wall], kind: "door", offset, width, height: 2.1, hinge: "start", swingSide: "left" } });
const overlap = (a: MultiPolygon, b: MultiPolygon) => a.reduce((sum, p) => sum + b.reduce((s, q) => s + multiPolygonArea(intersection(p, q)), 0), 0);

const house = () => {
  let doc = door(door(newHouse(10, 9), "front", 0, 4), "garden", 2, 4, 1.8);
  for (const kind of ["garage", "driveway"] as const) {
    const ground = placeGround(level(doc), kind);
    if (typeof ground === "string") throw new Error(ground);
    doc = apply(doc, { type: "addGround", ground });
  }
  return doc;
};
const turned = (turn: number, plot?: Site["plot"]): Site => ({ setbacks: { front: 6, side: 1, rear: 11 }, place: { turn }, ...(plot ? { plot } : {}) });

/** Whether a surface runs, in one piece, up to the street edge of the plot: every piece of it. */
const reaches = (g: Garden, shape: MultiPolygon) => {
  // The house's back is to the north, so the plot's street edge is its lowest.
  const whole = union(shape).filter((p) => multiPolygonArea([p]) > 0.5);
  return whole.length > 0 && whole.every((q) => q.outer.some((p) => toPlot(g.lay, p).y < g.lay.plot.minY + 0.02));
};

describe("the garden round a turned house", () => {
  const doc = house();
  const lvl = level(doc);
  const env = analyzeEnvelope(lvl);
  if (!env.ok) throw new Error("no outline");
  const walls: MultiPolygon = [{ outer: env.info.outsideRing, holes: [] }];
  const drive = groundsOf(lvl).find((g) => g.kind === "driveway")!;

  for (const plot of [undefined, { width: 36, depth: 40 }])
    it.each([15, 30, 90, 135, 180, 225, 270, 330])(`at %i° still leads its door and driveway to the street${plot ? " on a plot of its own" : ""}`, (turn) => {
      const g = buildGarden(lvl, turned(turn, plot))!;
      const paving = g.paving.find((p) => p.id === drive.id)!;
      expect(reaches(g, paving.shape)).toBe(true);
      // The path may cross the driveway, or join it.
      expect(reaches(g, [...g.path, ...paving.shape])).toBe(true);
      for (const shape of [g.lawn, g.path, g.terrace, g.hedges, paving.shape]) expect(overlap(shape, walls)).toBeLessThan(1e-6);
      // Hedges leave the way through open, and everything stays on the plot.
      expect(overlap(g.hedges, [...g.path, ...paving.shape])).toBeLessThan(0.02);
      const edge = ringOnPlan(g.lay, g.lay.plot);
      for (const shape of [g.lawn, g.path, paving.shape]) expect(multiPolygonArea(shape) - overlap(shape, [{ outer: edge, holes: [] }])).toBeLessThan(0.01);
      for (const t of g.trees) expect(distanceToRing(env.info.outsideRing, t)).toBeGreaterThan(1);
    });

  it("leaves what's in the garden where it is", () => {
    const g = buildGarden(lvl, turned(90))!;
    expect(g.garages.map(groundRect)).toEqual(buildGarden(lvl)!.garages.map(groundRect));
  });

  it("puts the terrace by the doors on the garden's side, else leaves it at the back", () => {
    const side = (garden: "left" | "right", d: PlanDocument) => buildGarden(level(d), { ...turned(0), place: { garden } })!.terraceSide;
    expect(side("left", doc)).toBe("north");
    expect(side("left", door(doc, "side", 3, 3, 1.8))).toBe("west");
  });
});
