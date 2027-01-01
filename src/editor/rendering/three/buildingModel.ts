import { bayJoins } from "./bayWindow";
import { analyzeEnvelope } from "@/domain/geometry/envelope";
import { edgeNormal, offsetRing, outlineEdges, SIDE_NORMAL, type EnvelopeSide } from "@/domain/geometry/outline";
import { difference, rectToPolygon, type Ring } from "@/domain/geometry/polygons";
import { levelStairs, type StairPlan } from "@/domain/geometry/stairs";
import type { Rect } from "@/domain/geometry/vector";
import { extensionParts, hasStoreyOver, houseOutline, type ExtensionParts } from "@/domain/exterior/extensions";
import { BASEMENT, floorAt, floorIndex, floorThicknessOf, floorToFloor } from "@/domain/plan/levels";
import { CURRENT_SCHEMA_VERSION } from "@/domain/plan/schema";
import type { Id, Level, PlanDocument, Point2 } from "@/domain/plan/types";
import { balconyRects, elementGeometry } from "./exteriorElements";
import { platesOver, type Plate } from "./plates";
import { buildHouseModel, CUTAWAY_HEIGHT, elementsTop, type Box, type DimensionLabel, type FloorPiece, type FurniturePlacement, type HouseModel, type HouseModelOptions } from "./houseModel";
import { ridgeAxis, rearSideOf } from "@/domain/exterior/facing";
import { pitchRadians, roofTop, type RoofPiece } from "./roofModel";
import { floorRoof, PARAPET, ROOF_SLAB } from "./roofSections";
import { lengthText } from "@/components/units";

/**
 * The whole house in 3D: every floor's model from `buildHouseModel`, raised
 * to its elevation, with the floor structure between storeys (open where
 * stairs come up), the stairs themselves, a rail round each stairwell, and a
 * flat roof over whatever no floor above covers. An extension has a floor
 * and walls for each of its storeys, and its roof over the top one. Heights are baked into the data rather than group transforms,
 * so exports keep them. A house of one floor is exactly `buildHouseModel`. A
 * basement is there under the ground floor, for the rooms in it and the way
 * down the stairs; `undergroundView` lifts it out to be looked at by itself.
 */

export interface BuildingModelOptions extends HouseModelOptions {
  /** Show floors up to this one and leave off those above; the cutaway cuts this one. Every floor when absent. */
  upTo?: Id | null;
}

const RAIL_HEIGHT = 0.9;
const RAIL = 0.05;
/** How thick a flight of stairs is under its steps, m. */
const WAIST = 0.15;
const TINY = 1e-6;

const lone = new WeakMap<Level, PlanDocument>();

/** A floor on its own as a plan of one floor, the same object each time, for callers that still hold a Level. */
export function planOf(source: Level | PlanDocument): PlanDocument {
  if ("levels" in source) return source;
  let doc = lone.get(source);
  if (!doc) lone.set(source, (doc = { schemaVersion: CURRENT_SCHEMA_VERSION, id: source.id, name: source.name, units: "m", levels: [source] }));
  return doc;
}

const lifted = new WeakMap<PlanDocument, PlanDocument>();

/**
 * The plan as the 3D view shows its basement: the basement brought up to
 * ground level with the ground floor over it, so that showing floors "up to"
 * the basement looks down into it like any other floor. The same object each
 * time for a plan. The plan itself where there's no basement.
 */
export function undergroundView(doc: PlanDocument): PlanDocument {
  if (!doc.basement) return doc;
  let view = lifted.get(doc);
  if (!view) {
    const { basement, ...rest } = doc;
    const rise = doc.levels[0].elevation - basement.elevation;
    const [ground, ...upper] = doc.levels;
    view = {
      ...rest,
      levels: [
        { ...basement, elevation: doc.levels[0].elevation },
        { ...ground, elevation: ground.elevation + rise, floorThickness: basement.floorThickness },
        ...upper.map((l) => ({ ...l, elevation: l.elevation + rise })),
      ],
    };
    lifted.set(doc, view);
  }
  return view;
}

const cache = new WeakMap<PlanDocument, Map<string, HouseModel>>();

export function buildBuildingModel(doc: PlanDocument, options: BuildingModelOptions): HouseModel {
  const { upTo, ...base } = options;
  if (doc.levels.length === 1 && !doc.basement) return buildHouseModel(doc.levels[0], base);
  const shown = upTo ? floorIndex(doc, upTo) : null;
  const top = shown === null || shown === BASEMENT ? doc.levels.length - 1 : shown;
  const key = JSON.stringify([base, top]);
  const cached = cache.get(doc)?.get(key);
  if (cached) return cached;
  const model = build(doc, base, top);
  if (!cache.has(doc)) cache.set(doc, new Map());
  cache.get(doc)!.set(key, model);
  return model;
}

const rectBox = (kind: Box["kind"], r: Rect, z0: number, height: number): Box => ({
  kind,
  center: { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 },
  z0,
  length: r.maxX - r.minX,
  depth: r.maxY - r.minY,
  height,
  angle: 0,
});

/** A rail round a stairwell, open where you step off (and, where the stairs go on up, where you step on). */
function rails(plan: StairPlan, through: boolean, z0: number): Box[] {
  const b = plan.bounds;
  const gaps = [plan.arrival, ...(through ? [plan.departure] : [])];
  const edges: Array<{ horizontal: boolean; line: number; lo: number; hi: number }> = [
    { horizontal: true, line: b.minY, lo: b.minX, hi: b.maxX },
    { horizontal: true, line: b.maxY, lo: b.minX, hi: b.maxX },
    { horizontal: false, line: b.minX, lo: b.minY, hi: b.maxY },
    { horizontal: false, line: b.maxX, lo: b.minY, hi: b.maxY },
  ];
  const out: Box[] = [];
  for (const e of edges) {
    let spans: Array<[number, number]> = [[e.lo, e.hi]];
    for (const g of gaps) {
      const [across0, across1] = e.horizontal ? [g.minY, g.maxY] : [g.minX, g.maxX];
      if (across0 > e.line + TINY || across1 < e.line - TINY) continue;
      const [g0, g1] = e.horizontal ? [g.minX, g.maxX] : [g.minY, g.maxY];
      spans = spans.flatMap(([a, c]): Array<[number, number]> => (g1 <= a || g0 >= c ? [[a, c]] : ([[a, g0], [g1, c]] as Array<[number, number]>).filter(([x, y]) => y - x > 0.05)));
    }
    for (const [a, c] of spans) {
      const r = e.horizontal ? { minX: a, maxX: c, minY: e.line - RAIL / 2, maxY: e.line + RAIL / 2 } : { minX: e.line - RAIL / 2, maxX: e.line + RAIL / 2, minY: a, maxY: c };
      out.push(rectBox("stair_rail", r, z0, RAIL_HEIGHT));
    }
  }
  return out;
}

/**
 * The outside of the floor between two storeys: the walls below carried on up
 * past it in their own facing, so a stone front has no strip of the house's
 * brick across it. Where a floor juts out over nothing, the wall above comes
 * down instead. `inside` is the floor's outline within those walls.
 */
function floorEdge(below: Level, level: Level, z0: number, height: number): { boxes: Box[]; inside: Ring } {
  const own = houseOutline(level);
  if (!own) return { boxes: [], inside: [] };
  const lower = houseOutline(below);
  const under = lower ? outlineEdges(lower.ring).map((e, i) => ({ ...e, wall: below.walls[lower.wallIds[i]] })) : [];
  const thickness = own.wallIds.map((id) => level.walls[id].thickness);
  const boxes: Box[] = [];
  outlineEdges(own.ring).forEach((e, i) => {
    if (e.oblique) {
      // At an angle, a wall below carries on up only where it's the same wall.
      const same = under.find((u) => u.oblique && Math.hypot(u.start.x - e.start.x, u.start.y - e.start.y) < 0.01 && Math.hypot(u.end.x - e.end.x, u.end.y - e.end.y) < 0.01);
      const wall = same?.wall ?? level.walls[own.wallIds[i]];
      const out = edgeNormal(e);
      const deep = thickness[i];
      boxes.push({
        kind: "wall",
        center: { x: (e.start.x + e.end.x) / 2 - out.x * (deep / 2), y: (e.start.y + e.end.y) / 2 - out.y * (deep / 2) },
        z0,
        length: e.length,
        depth: deep,
        height,
        angle: Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x),
        wallId: wall.id,
        outward: out,
        buried: [true, true],
        ...(wall.finish ? { finish: { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } } : {}),
      });
      return;
    }
    const along = (p: Point2) => (e.horizontal ? p.x : p.y);
    const line = e.horizontal ? e.start.y : e.start.x;
    const [lo, hi] = [Math.min(along(e.start), along(e.end)), Math.max(along(e.start), along(e.end))];
    const beneath = under
      .filter((u) => !u.oblique && u.facing === e.facing && Math.abs((u.horizontal ? u.start.y : u.start.x) - line) < 0.01)
      .map((u) => ({ wall: u.wall, a: Math.max(lo, Math.min(along(u.start), along(u.end))), b: Math.min(hi, Math.max(along(u.start), along(u.end))) }))
      .filter((u) => u.b - u.a > TINY)
      .sort((p, q) => p.a - q.a);
    const spans: typeof beneath = [];
    let at = lo;
    for (const u of [...beneath, { wall: level.walls[own.wallIds[i]], a: hi, b: hi }]) {
      if (u.a - at > TINY) spans.push({ wall: level.walls[own.wallIds[i]], a: at, b: u.a });
      if (u.b - u.a > TINY) spans.push(u);
      at = Math.max(at, u.b);
    }
    const out = SIDE_NORMAL[e.facing];
    const deep = thickness[i];
    for (const { wall, a, b } of spans) {
      const middle = (a + b) / 2;
      const across = line - (e.horizontal ? out.y : out.x) * (deep / 2);
      boxes.push({
        kind: "wall",
        center: e.horizontal ? { x: middle, y: across } : { x: across, y: middle },
        z0,
        length: b - a,
        depth: deep,
        height,
        angle: e.horizontal ? 0 : Math.PI / 2,
        wallId: wall.id,
        outward: out,
        // The ends meet the next stretch or the wall round the corner.
        buried: [true, true],
        ...(wall.finish ? { finish: { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } } : {}),
      });
    }
  });
  return { boxes, inside: offsetRing(own.ring, thickness.map((t) => -t)) };
}

/** The same for an upper storey of an extension, and the floor inside its walls. */
function storeyEdge(below: Level, level: Level, x: ExtensionParts, z0: number, height: number): Box[] {
  const under = extensionParts(below).find((p) => (p.extension.base ?? p.extension.id) === x.extension.base) ?? null;
  const t = level.walls[x.frontWallId].thickness;
  const out = SIDE_NORMAL[x.facing];
  const r = x.rect;
  const boxes: Box[] = [];
  const side = (facing: EnvelopeSide, id: Id, lower: Id | undefined) => {
    const n = SIDE_NORMAL[facing];
    const horizontal = n.y !== 0;
    const line = facing === "north" ? r.maxY : facing === "south" ? r.minY : facing === "east" ? r.maxX : r.minX;
    const across = line - (horizontal ? n.y : n.x) * (t / 2);
    const wall = (lower ? below.walls[lower] : undefined) ?? level.walls[id];
    boxes.push({
      kind: "wall",
      center: horizontal ? { x: (r.minX + r.maxX) / 2, y: across } : { x: across, y: (r.minY + r.maxY) / 2 },
      z0,
      length: horizontal ? r.maxX - r.minX : r.maxY - r.minY,
      depth: t,
      height,
      angle: horizontal ? 0 : Math.PI / 2,
      wallId: wall.id,
      outward: n,
      buried: [true, true],
      ...(wall.finish ? { finish: { exterior: wall.finish, ...(wall.finishColour ? { colour: wall.finishColour } : {}) } } : {}),
    });
  };
  const facingAlong = (k: number): EnvelopeSide => (Object.keys(SIDE_NORMAL) as EnvelopeSide[]).find((f) => SIDE_NORMAL[f].x === -out.y * k && SIDE_NORMAL[f].y === out.x * k) ?? x.facing;
  side(x.facing, x.frontWallId, under?.frontWallId);
  // Going round counterclockwise, its first side faces clockwise of its front.
  side(facingAlong(-1), x.sideAId, under?.sideAId);
  side(facingAlong(1), x.sideBId, under?.sideBId);
  const inner: Rect = { minX: r.minX + (out.x === 1 ? 0 : t), maxX: r.maxX - (out.x === -1 ? 0 : t), minY: r.minY + (out.y === 1 ? 0 : t), maxY: r.maxY - (out.y === -1 ? 0 : t) };
  boxes.push(rectBox("slab", inner, z0, height));
  return boxes;
}

function build(doc: PlanDocument, base: HouseModelOptions, top: number): HouseModel {
  const n = doc.levels.length;
  // Extensions stand beside the floors above, so what's over them is worked out apart from the house.
  const outlines: Ring[] = doc.levels.map((l) => houseOutline(l)?.ring ?? []);
  /** Where stairs come up through a floor. */
  const openings = (i: number) => levelStairs(doc, floorAt(doc, i)!.id).filter((s) => s.role !== "start").flatMap((s) => s.plan.footprint);
  const boxes: Box[] = [];
  const floors: FloorPiece[] = [];
  const labels: DimensionLabel[] = [];
  const ceilings: Array<Plate & { z: number }> = [];
  const furniture: FurniturePlacement[] = [];
  const externalWallIds = new Set<Id>();
  let ground: HouseModel | null = null;
  let height = 0;
  const wallTops: number[] = [];

  const lowest = doc.basement ? BASEMENT : 0;
  for (let i = lowest; i <= top; i++) {
    const level = floorAt(doc, i)!;
    const z = level.elevation;
    const isTop = i === top;
    const cut = base.cutaway && isTop;
    const m = buildHouseModel(level, { ...base, cutaway: cut, roof: false, dimensions: false, landscape: base.landscape && i === 0, roomLabels: base.roomLabels && isTop, skipElements: true, overRooms: i > lowest });
    if (i === 0) ground = m;
    for (const b of m.boxes) boxes.push(z ? { ...b, z0: b.z0 + z, ...(b.kind === "door" && b.wallId && m.externalWallIds?.has(b.wallId) ? { glazed: true } : {}) } : b);
    // A basement's walls face the soil, not the garden.
    if (i !== BASEMENT) for (const id of m.externalWallIds ?? []) externalWallIds.add(id);
    for (const f of m.furniture ?? []) furniture.push({ ...f, z: f.z + z });
    const holes = i > lowest ? openings(i) : [];
    for (const f of m.floors) {
      if (i === 0 && !holes.length) {
        floors.push(f);
        continue;
      }
      const polygons = holes.length ? f.polygons.flatMap((p) => difference(p, holes.map(rectToPolygon))) : f.polygons;
      floors.push({ ...f, polygons, z, levelId: level.id });
    }
    for (const l of m.labels) labels.push(z ? { ...l, z: l.z + z } : l);
    if (i !== BASEMENT) wallTops.push(z + m.wallHeight);
    height = Math.max(height, z + m.wallHeight);

    // The floor this one stands on, open where the stairs come up.
    if (i > 0) {
      const t = floorThicknessOf(doc, i);
      const edge = floorEdge(doc.levels[i - 1], level, z - t, t);
      boxes.push(...edge.boxes);
      for (const { rect, shape } of platesOver(edge.inside, holes)) boxes.push({ ...rectBox("slab", rect, z - t, t), ...(shape ? { shape } : {}) });
      for (const x of extensionParts(level)) boxes.push(...storeyEdge(doc.levels[i - 1], level, x, z - t, t));
    } else if (i > lowest) {
      // Under the ground floor its edge is in the soil, so only the floor itself is there.
      const t = floorToFloor(doc, BASEMENT) - doc.basement!.defaultWallHeight;
      for (const { rect, shape } of platesOver(outlines[0], holes)) boxes.push({ ...rectBox("slab", rect, z - t, t), ...(shape ? { shape } : {}) });
    }
    if (i > lowest) for (const s of levelStairs(doc, level.id)) if (s.role !== "start") boxes.push(...rails(s.plan, s.role === "through", z));
    // The ceiling, open where the stairs go on up.
    const above = i + 1 < n ? openings(i + 1) : [];
    for (const plate of platesOver(i === BASEMENT ? (houseOutline(level)?.ring ?? []) : outlines[i], above)) ceilings.push({ ...plate, z: z + level.defaultWallHeight });
    for (const x of extensionParts(level)) ceilings.push({ rect: x.rect, z: z + x.height });

    // The stairs climbing from this floor: solid steps, each as high as its tread.
    const cap = cut ? CUTAWAY_HEIGHT : Infinity;
    for (const s of levelStairs(doc, level.id)) {
      if (s.role === "end") continue;
      const rise = floorToFloor(doc, i) / s.plan.risers;
      for (const t of s.plan.treads) {
        const h = Math.min(t.step * rise, cap);
        // Over a flight coming up from below the steps are a slope open underneath, or they'd fill the way up it.
        const thick = s.role === "through" ? Math.min(h, rise + WAIST) : h;
        if (h > TINY) boxes.push(rectBox("stair", t.rect, z + h - thick, thick));
      }
    }
  }

  // A roof over every part of a floor that no floor above covers: hipped or
  // gabled over the top floor and a lean-to against the walls above, or flat throughout.
  // A floor shown with the ones above it left off stays open, like a dollhouse.
  const roofs: RoofPiece[] = [];
  const pitched = base.roofForm === "hipped" || base.roofForm === "gabled" ? base.roofForm : null;
  const ridge = base.gableFacing ? ridgeAxis(base.gableFacing, rearSideOf(doc.levels[0])) : undefined;
  if (base.roof && !base.cutaway) {
    for (let i = 0; i <= top; i++) {
      if (i === top && top < n - 1) continue;
      const above = i < top ? { outline: outlines[i + 1], floor: doc.levels[i + 1].elevation } : null;
      const made = floorRoof(doc.levels[i], { pitched, pitch: base.roofPitch === undefined ? undefined : pitchRadians(base.roofPitch), ridge, eaves: base.eaves, profile: base.roofProfile, wallTop: wallTops[i], above, built: (x) => i < top && hasStoreyOver(doc.levels[i + 1], x) });
      roofs.push(...made.pieces);
      boxes.push(...made.boxes);
    }
  }

  // A bay carries on up through the floors between it and the one above.
  for (const join of bayJoins(doc, base.cutaway ? top - 1 : top)) boxes.push(...join.boxes);

  // Porches, chimneys and dormers, now the whole roof is known. Not in a cutaway.
  const elementRoofs: RoofPiece[] = [...(ground?.elementRoofs ?? [])];
  let elementTop = 0;
  if (!base.cutaway) {
    const flatTop = base.roof && !(pitched && roofs.length) ? height + ROOF_SLAB + PARAPET : null;
    for (let i = 0; i <= top; i++) {
      const extra = elementGeometry(doc.levels[i], { z: doc.levels[i].elevation, roofs: base.roof ? roofs : [], flatTop, wallsTop: height, balconies: balconyRects(doc.levels.slice(i + 1)) });
      boxes.push(...extra.boxes);
      elementRoofs.push(...extra.roofs);
      elementTop = Math.max(elementTop, elementsTop(extra.boxes, extra.roofs));
    }
  }

  const g = ground!;
  const wells = doc.basement ? openings(0) : (g.wells ?? []);
  if (base.dimensions && g.outside) {
    const env = analyzeEnvelope(doc.levels[0]);
    const o = g.outside;
    const z = (base.cutaway ? doc.levels[top].elevation + CUTAWAY_HEIGHT : height) + 0.4;
    if (env.ok) {
      labels.push(
        { text: lengthText(env.info.width, 3), at: { x: (o.minX + o.maxX) / 2, y: o.maxY + 0.6 }, z },
        { text: lengthText(env.info.depth, 3), at: { x: o.minX - 0.6, y: (o.minY + o.maxY) / 2 }, z },
      );
    }
  }
  const flatTop = base.roof && !base.cutaway && !pitched && top === n - 1 ? ROOF_SLAB + PARAPET : 0;
  return { boxes, floors, ...(wells.length ? { wells } : {}), outside: g.outside, outline: g.outline, slabs: [], wallHeight: height, labels, externalWallIds, site: g.site, paving: g.paving, ...(g.things ? { things: g.things } : {}), ceilings, furniture, ...(roofs.length ? { roofs } : {}), ...(elementRoofs.length ? { elementRoofs } : {}), ...(base.roof && !base.cutaway && top === n - 1 ? { storeys: outlines.flatMap((outline, i) => (outline.length ? [{ outline, z0: doc.levels[i].elevation, z1: wallTops[i] }] : [])) } : {}), top: Math.max(elementTop, height + flatTop, roofTop(roofs), ...doc.levels.slice(0, top + 1).flatMap((l) => extensionParts(l).map((x) => l.elevation + x.height))) };
}
