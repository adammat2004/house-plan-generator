import { describe, expect, it } from "vitest";
import { GROUND_KINDS, GROUND_STYLES, isStyledGround, POOL_SURROUND } from "@/domain/exterior/catalog";
import { groundRect, placeGround, plotRound, rectOverlap, restyleGround, styleSize } from "@/domain/exterior/grounds";
import { shapeChanges } from "@/domain/exterior/windowShape";
import type { ExteriorElement, Ground, NewGround, PlanDocument, PorchStyle, Window } from "@/domain/plan/types";
import { buildElevations } from "@/editor/rendering/drawing/elevations";
import { buildGarden } from "@/editor/rendering/scene/garden";
import { intersection } from "@/domain/geometry/polygons";
import { toPlot } from "@/domain/exterior/plotLay";
import { shellOf } from "@/domain/project/fromOutline";
import { siteFromLimits, type Site } from "@/domain/project/site";
import { gardenMarks, plantedTrees } from "@/editor/rendering/scene/gardenDrawing";
import { poolRing, type PoolShape } from "@/editor/rendering/scene/poolShape";
import { archRise, buildHouseModel, windowOutline, type HouseModelOptions } from "@/editor/rendering/three/houseModel";
import { apply, envelope, level, newHouse, reject } from "../helpers";

const OPTIONS: HouseModelOptions = { cutaway: false, roof: true, dimensions: false, landscape: true, furniture: false, roofForm: "hipped" };
const house = () => {
  const doc = newHouse(16, 10);
  return apply(doc, { type: "setRearWall", wallId: envelope(doc).sides.north });
};
const put = (doc: PlanDocument, ground: Omit<NewGround, "id"> & { id?: string }) => apply(doc, { type: "addGround", ground: ground as NewGround });
const placed = (doc: PlanDocument, kind: Ground["kind"], id: string = kind) => {
  const spot = placeGround(level(doc), kind);
  if (typeof spot === "string") throw new Error(spot);
  return put(doc, { ...spot, id });
};
const south = (doc: PlanDocument) => envelope(doc).sides.south;

describe("the garden of a dream home", () => {
  it("finds room for one of everything, with nothing standing in anything else", () => {
    let doc = house();
    for (const kind of GROUND_KINDS) if (kind !== "court") doc = placed(doc, kind);
    const all = Object.values(level(doc).grounds!);
    expect(all).toHaveLength(GROUND_KINDS.length - 1);
    const pool = groundRect(all.find((g) => g.kind === "pool")!);
    for (const g of all) if (!["pool", "patio", "driveway"].includes(g.kind)) expect(rectOverlap(pool, groundRect(g)), g.kind).toBe(0);
    // All of it inside the hedge.
    const { plot } = plotRound(level(doc), undefined)!;
    for (const g of all) {
      if (g.kind === "driveway" || g.kind === "gates" || g.kind === "garden_wall") continue;
      const r = groundRect(g);
      expect(r.minX >= plot.minX - 1e-6 && r.maxX <= plot.maxX + 1e-6 && r.minY >= plot.minY - 1e-6 && r.maxY <= plot.maxY + 1e-6, g.kind).toBe(true);
    }
  });

  it("opens the hedge right through at the gates, and not at a tree", () => {
    const gated = placed(house(), "gates");
    const through = (doc: PlanDocument, id: string) => {
      const r = groundRect(level(doc).grounds![id]);
      const strip = { outer: [{ x: r.minX, y: r.minY - 2 }, { x: r.maxX, y: r.minY - 2 }, { x: r.maxX, y: r.maxY + 2 }, { x: r.minX, y: r.maxY + 2 }], holes: [] };
      return buildGarden(level(doc))!.hedges.flatMap((h) => intersection(h, strip)).length;
    };
    expect(through(gated, "gates")).toBe(0);
    const at = groundRect(level(gated).grounds!.gates);
    const tree = put(gated, { id: "t", kind: "tree", position: { x: at.maxX + 3, y: at.maxY + 1.9 }, facing: "south", width: 3.6, depth: 3.6 } as NewGround);
    expect(through(tree, "t")).toBeGreaterThan(0);
  });

  it("puts gates on the street and the pool in the garden, however the house is turned", () => {
    for (const turn of [90, 180, 270, 30]) {
      const site: Site = { ...siteFromLimits(undefined), place: { turn } };
      let doc = house();
      for (const kind of ["gates", "pool"] as const) {
        const spot = placeGround(level(doc), kind, { site });
        if (typeof spot === "string") throw new Error(spot);
        doc = put(doc, { ...spot, id: kind });
      }
      const round = plotRound(level(doc), site)!;
      const [gates, pool] = ["gates", "pool"].map((id) => toPlot(round.lay, level(doc).grounds![id].position));
      // In the plot's own directions the street is to the south.
      expect(gates.y, `${turn}`).toBeLessThan(round.lay.house.minY);
      expect(pool.y, `${turn}`).toBeGreaterThan(round.lay.about.y);
      if (turn % 90 === 0) expect(level(doc).grounds!.gates.facing).toBe(round.street);
    }
  });

  it("runs walls and gates along whichever side of the plot is asked for", () => {
    const doc = house();
    const { plot } = plotRound(level(doc), undefined)!;
    for (const kind of ["garden_wall", "gates"] as const)
      for (const side of ["front", "back", "left", "right"] as const) {
        const spot = placeGround(level(doc), kind, { side });
        if (typeof spot === "string") throw new Error(spot);
        const r = groundRect(level(put(doc, { ...spot, id: "g" })).grounds!.g);
        const [x, y] = [r.maxX - r.minX, r.maxY - r.minY];
        const beside = side === "left" || side === "right";
        expect(beside ? y > x : x > y, `${kind} ${side}`).toBe(true);
        expect(Math.min(r.minX - plot.minX, plot.maxX - r.maxX, r.minY - plot.minY, plot.maxY - r.maxY), `${kind} ${side}`).toBeCloseTo(0, 1);
      }
  });

  it("places everything round a drawn house with slanted walls, on any side", () => {
    const shapes = { triangle: [[0, 0], [16, 0], [8, 13]], diamond: [[8, 0], [16, 8], [8, 16], [0, 8]], chamfered: [[0, 0], [12, 0], [16, 4], [16, 10], [0, 10]] };
    for (const [name, corners] of Object.entries(shapes)) {
      const made = shellOf({ outline: corners.map(([x, y]) => ({ x, y })), garden: "north" }, { id: "drawn" });
      if (!made.ok) throw new Error(made.message);
      for (const kind of GROUND_KINDS)
        for (const side of [undefined, "front", "back", "left", "right"] as const) {
          const spot = placeGround(level(made.plan), kind, side ? { side } : {});
          if (typeof spot === "string") {
            // Everything has a place somewhere, even if not on the side asked for.
            expect(side, `${name} ${kind}: ${spot}`).toBeDefined();
            continue;
          }
          const doc = put(made.plan, { ...spot, id: "g" });
          expect(buildHouseModel(level(doc), OPTIONS).boxes.length, `${name} ${kind}`).toBeGreaterThan(0);
        }
    }
  });

  it("keeps a pool out of the house and out of a garden room", () => {
    const doc = placed(house(), "garden_room");
    reject(doc, { type: "addGround", ground: { kind: "pool", position: { x: 8, y: 9 }, facing: "north", width: 9, depth: 4 } as NewGround });
    const room = Object.values(level(doc).grounds!)[0];
    reject(doc, { type: "addGround", ground: { kind: "pool", position: room.position, facing: "north", width: 9, depth: 4 } as NewGround });
  });

  it("restyles a thing at its new sort's size, keeping it by the house", () => {
    const doc = placed(house(), "garden_room");
    const room = Object.values(level(doc).grounds!)[0];
    const size = styleSize("garden_room", "studio", "pool_house")!;
    const [near] = restyleGround(level(doc), room, size);
    expect(near).toMatchObject(size);
    expect(Math.hypot(near.position.x - room.position.x, near.position.y - room.position.y)).toBeLessThan(2);
  });

  it("draws every sort on the plan and in 3D", () => {
    for (const kind of GROUND_KINDS)
      for (const style of isStyledGround(kind) ? GROUND_STYLES[kind] : []) {
        const doc = put(house(), { ...(placeGround(level(house()), kind) as NewGround), id: "g", style } as NewGround);
        const model = buildHouseModel(level(doc), OPTIONS);
        const things = model.things ?? [];
        expect(things.length + model.boxes.filter((b) => b.groundId === "g").length, `${kind} ${style}`).toBeGreaterThan(0);
        if (kind !== "garden_room") expect(kind === "tree" ? plantedTrees(things).length : gardenMarks(things)[0]?.marks.length, `${kind} ${style}`).toBeGreaterThan(0);
      }
  });

  it("shapes pools within their size, smaller by their edge", () => {
    for (const shape of GROUND_STYLES.pool as readonly PoolShape[]) {
      const ring = poolRing(shape, 9, 4.2);
      for (const p of ring) expect(Math.abs(p.x) <= 4.5 + 1e-6 && Math.abs(p.y) <= 2.1 + 1e-6, shape).toBe(true);
      const out = poolRing(shape, 9, 4.2, -POOL_SURROUND);
      expect(Math.max(...out.map((p) => p.x))).toBeGreaterThan(Math.max(...ring.map((p) => p.x)) + 1);
    }
  });
});

describe("grand touches on the house", () => {
  const porch = (style: PorchStyle) => {
    let doc = apply(house(), { type: "addLevel" });
    doc = apply(doc, { type: "addElement", element: { kind: "porch", wallId: south(doc), offset: 5, width: 6, depth: 2.4, roof: "gabled", style } });
    return doc;
  };

  it("keeps a porch's style, but not the usual one", () => {
    const element = (doc: PlanDocument) => Object.values(level(doc).elements!)[0] as Extract<ExteriorElement, { kind: "porch" }>;
    expect(element(porch("portico")).style).toBe("portico");
    const back = apply(porch("portico"), { type: "updateElement", elementId: element(porch("portico")).id, changes: { style: "posts" } });
    expect(element(back)).not.toHaveProperty("style");
  });

  it("draws solar panels up the slope and a rooflight with its glass", () => {
    let doc = house();
    doc = apply(doc, { type: "addElement", element: { kind: "solar", wallId: south(doc), offset: 4, width: 4.3, depth: 3.6 } });
    doc = apply(doc, { type: "addElement", element: { kind: "rooflight", wallId: south(doc), offset: 9, width: 0.9, depth: 1.3 } });
    const model = buildHouseModel(level(doc), OPTIONS);
    const solar = model.boxes.filter((b) => b.kind === "solar");
    expect(solar.length).toBeGreaterThanOrEqual(6);
    for (const b of solar) expect(b.tilt).toBeGreaterThan(0.2);
    expect(model.boxes.filter((b) => b.kind === "skylight")).toHaveLength(1);
    // On a flat roof they lie nearly level instead.
    const flat = buildHouseModel(level(doc), { ...OPTIONS, roofForm: "flat" });
    expect(flat.boxes.filter((b) => b.kind === "solar").length).toBeGreaterThan(0);
    // Two in the roof can't overlap.
    reject(doc, { type: "addElement", element: { kind: "rooflight", wallId: south(doc), offset: 5, width: 0.9, depth: 1.3 } });
  });

  it("rounds windows about their middle, and arches their heads", () => {
    const tall: Window = { id: "w", kind: "window", wallId: "a", offset: 2, width: 1, height: 1.6, sillHeight: 0.6, shutters: true };
    expect(shapeChanges(tall, "round")).toEqual({ shape: "round", shutters: null, width: 1, height: 1, offset: 2, sillHeight: 0.9 });
    expect(shapeChanges(tall, null)).toEqual({ shape: null });
    const ring = windowOutline("arched", 0, 1, 0, 1.6);
    expect(Math.max(...ring.map((p) => p.z))).toBeCloseTo(1.6);
    expect(ring.filter((p) => p.z > 0.001 && p.z < 1.6 - archRise(1, 1.6) - 1e-6)).toHaveLength(0);
  });

  it("draws glass doors as glass on the elevations, and an arched window with its arch", () => {
    let doc = house();
    doc = apply(doc, { type: "addOpening", opening: { id: "doors", wallId: south(doc), kind: "door", offset: 2, width: 3.6, height: 2.2, hinge: "start", swingSide: "left" } });
    doc = apply(doc, { type: "addOpening", opening: { id: "arch", wallId: south(doc), kind: "window", offset: 9, width: 1.2, height: 1.4, sillHeight: 0.8, shape: "arched" } });
    const front = buildElevations(doc, "hipped").find((e) => e.openings.length)!;
    const doors = front.openings.find((o) => o.kind === "door")!;
    expect(doors.glazed).toBe(true);
    expect(doors.bars.length).toBeGreaterThanOrEqual(2);
    expect(front.openings.find((o) => o.kind === "window")!.outline!.length).toBeGreaterThan(10);
  });
});
