import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { isAngled, outlineEdges, SIDE_NORMAL } from "../geometry/outline";
import { maximalRects } from "../geometry/maximalRects";
import { overlapArea, pointInRing, rectToPolygon, type Ring } from "../geometry/polygons";
import { rectFromPoints, type Rect } from "../geometry/vector";
import { LIMITS } from "../plan/defaults";
import type { Extension, Id, Level, PlanDocument } from "../plan/types";

/**
 * The house as sections: the main part, wings (the arms of an L, T or U)
 * and extensions. Everything here is read off the outline walls, so a
 * section never has a position of its own to fall out of step.
 */

export interface ExtensionParts {
  extension: Extension;
  /** The house wall before it in the outline, which keeps the wall's id; the stretch after it has an id of its own. */
  hostWallId: Id;
  beyondWallId: Id;
  /** Its three outside walls, in outline order. */
  sideAId: Id;
  frontWallId: Id;
  sideBId: Id;
  innerWallId: Id;
  facing: EnvelopeSide;
  /** Its plan, from the house's outside face to the outside of its front wall. */
  rect: Rect;
  /** On the outside faces: along the house, and out from it. */
  width: number;
  depth: number;
  /** To the top of its walls. */
  height: number;
  /** From the start of the house wall it stands against to its near outside face. */
  offset: number;
}

/** Each extension's walls and size, in record order. Any whose walls don't make one are left out (validation refuses those). */
export function extensionParts(level: Level): ExtensionParts[] {
  const all = Object.values(level.extensions ?? {});
  if (!all.length) return [];
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  const { edges } = env.info;
  const n = edges.length;
  const out: ExtensionParts[] = [];
  for (const extension of all) {
    const f = edges.findIndex((e) => e.wallId === extension.frontWallId);
    if (f < 0) continue;
    const at = (k: number) => edges[(f + k + n) % n];
    const [host, sideA, front, sideB, beyond] = [at(-2), at(-1), at(0), at(1), at(2)];
    if (host.facing !== front.facing || beyond.facing !== front.facing) continue;
    if (front.startCorner !== "convex" || front.endCorner !== "convex" || sideA.startCorner !== "reflex" || sideB.endCorner !== "reflex") continue;
    if (Math.abs(sideA.axis.length - sideB.axis.length) > EPS) continue;
    const t = level.walls[front.wallId].thickness;
    const out_ = SIDE_NORMAL[front.facing];
    const a = { x: sideA.outside.start.x, y: sideA.outside.start.y };
    const depth = roundToPrecision(Math.abs((front.outside.start.x - a.x) * out_.x + (front.outside.start.y - a.y) * out_.y));
    const back = { x: front.outside.start.x - out_.x * depth, y: front.outside.start.y - out_.y * depth };
    out.push({
      extension,
      hostWallId: host.wallId,
      beyondWallId: beyond.wallId,
      sideAId: sideA.wallId,
      frontWallId: front.wallId,
      sideBId: sideB.wallId,
      innerWallId: extension.innerWallId,
      facing: front.facing,
      rect: rectFromPoints([back, front.outside.start, front.outside.end]),
      width: roundToPrecision(front.outside.length),
      depth,
      height: level.walls[front.wallId].height,
      offset: roundToPrecision(host.axis.length - t / 2),
    });
  }
  return out;
}

export const extensionById = (level: Level, id: Id): ExtensionParts | undefined => extensionParts(level).find((x) => x.extension.id === id);

/** An extension's storeys from the ground up, by its id or any storey's; none when it isn't there. */
export function extensionStoreys(doc: Pick<PlanDocument, "levels">, id: Id): ExtensionParts[] {
  const own = doc.levels.find((l) => l.extensions?.[id])?.extensions?.[id];
  const base = own?.base ?? id;
  const out: ExtensionParts[] = [];
  for (const level of doc.levels) {
    const x = extensionParts(level).find((p) => (p.extension.base ?? p.extension.id) === base);
    if (!x) break;
    out.push(x);
  }
  return out;
}

/** How many storeys the extension of this id has. */
export const storeysOf = (doc: Pick<PlanDocument, "levels">, id: Id): number => extensionStoreys(doc, id).length;

/** How high the top of an extension's walls stands over the ground floor. */
export function extensionTop(doc: PlanDocument, id: Id): number {
  const all = extensionStoreys(doc, id);
  return all.length ? roundToPrecision(doc.levels[all.length - 1].elevation - doc.levels[0].elevation + all[all.length - 1].height) : 0;
}

/** An extension as one box: its ground floor's plan, with the height of its top storey's walls. */
export const wholeExtension = (doc: PlanDocument, id: Id): ExtensionParts | undefined => {
  const all = extensionStoreys(doc, id);
  return all.length ? { ...all[0], height: all[all.length - 1].height } : undefined;
};

/** Every extension of the house whole, its storeys as one. */
export const wholeExtensions = (doc: PlanDocument): ExtensionParts[] => extensionParts(doc.levels[0]).flatMap((x) => wholeExtension(doc, x.extension.id) ?? []);

/** Whether another storey of its extension stands on this floor's: then it has no roof here. */
export const hasStoreyOver = (above: Level | null | undefined, x: ExtensionParts): boolean =>
  Object.values(above?.extensions ?? {}).some((e) => e.base === (x.extension.base ?? x.extension.id));

/** The extension a wall belongs to (its front, a side, or the house wall it covers), if any. */
export const extensionOfWall = (level: Level, wallId: Id): ExtensionParts | undefined =>
  level.extensions ? extensionParts(level).find((x) => x.sideAId === wallId || x.frontWallId === wallId || x.sideBId === wallId || x.innerWallId === wallId) : undefined;

/** Walls whose height is an extension's rather than the floor's. */
export function extensionWallIds(level: Level): ReadonlySet<Id> {
  return new Set(extensionParts(level).flatMap((x) => [x.sideAId, x.frontWallId, x.sideBId, x.innerWallId]));
}

export interface HouseOutline {
  /** Outside faces, counterclockwise. */
  ring: Ring;
  /** The wall along each edge: edge i runs from ring[i]. Where an extension splits a wall, the first piece's id. */
  wallIds: Id[];
}

/** The outline of the house itself, its extensions left off; null when the floor has no closed outline. */
export function houseOutline(level: Level): HouseOutline | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const skip = new Set(extensionParts(level).flatMap((x) => [x.sideAId, x.frontWallId, x.sideBId, x.beyondWallId]));
  const ids = level.envelope.wallIds;
  const kept = ids.map((_, i) => i).filter((i) => !skip.has(ids[i]));
  return { ring: kept.map((i) => env.info.outsideRing[i]), wallIds: kept.map((i) => ids[i]) };
}

/** The height of the house's own walls on a floor, extensions left out. */
export function houseWallHeight(level: Level): number {
  const own = extensionWallIds(level);
  let height = level.defaultWallHeight;
  for (const w of Object.values(level.walls)) if (!own.has(w.id)) height = Math.max(height, w.height);
  return height;
}

export interface Wing {
  /** The wall at the end of the wing, farthest from the main part: what its roof is kept under. */
  wallId: Id;
  facing: EnvelopeSide;
  rect: Rect;
}

const areaOf = (r: Rect) => (r.maxX - r.minX) * (r.maxY - r.minY);
const shared = (a: Rect, b: Rect) => Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));

/**
 * The arms of a shaped house: rectangles ending in a wall between two
 * outward corners and reaching back to where the outline turns in, beside
 * the largest rectangle the house holds. A rectangular house has none.
 */
export function wingsOf(level: Level): Wing[] {
  const outline = houseOutline(level);
  if (!outline || outline.ring.length <= 4 || isAngled(outline.ring)) return [];
  const { ring, wallIds } = outline;
  const sorted = (k: "x" | "y") => [...new Set(ring.map((p) => p[k]))].sort((a, b) => a - b);
  const rects = maximalRects(sorted("x"), sorted("y"), (x, y) => pointInRing(ring, { x, y }));
  const main = rects.reduce<Rect | null>((best, r) => (!best || areaOf(r) > areaOf(best) + 1e-6 ? r : best), null);
  if (!main) return [];
  const edges = outlineEdges(ring);
  const n = edges.length;
  const turns = (i: number) => {
    const a = ring[(i - 1 + n) % n];
    const b = ring[i % n];
    const c = ring[(i + 1) % n];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
  };
  const wings: Wing[] = [];
  for (const e of edges) {
    if (!turns(e.index) || !turns(e.index + 1)) continue;
    const before = edges[(e.index - 1 + n) % n];
    const after = edges[(e.index + 1) % n];
    const back = Math.min(before.length, after.length);
    const inward = SIDE_NORMAL[e.facing];
    const rect = rectFromPoints([e.start, e.end, { x: e.start.x - inward.x * back, y: e.start.y - inward.y * back }]);
    if (shared(rect, main) > 1e-6 || wings.some((w) => shared(w.rect, rect) > 1e-6)) continue;
    wings.push({ wallId: wallIds[e.index], facing: e.facing, rect });
  }
  return wings;
}

/** The wings of a floor that no floor above stands over: the ones a roof of their own can go on. */
export function openWings(level: Level, above: Ring | null): Wing[] {
  return wingsOf(level).filter((w) => !(above && overlapArea(rectToPolygon(w.rect), { outer: above, holes: [] }) > 1e-3));
}

/** Every wing of the house that can have a roof of its own, floor by floor. */
export const openWingsOf = (levels: readonly Level[]): Array<{ level: Level; wing: Wing }> =>
  levels.flatMap((level, i) => openWings(level, levels[i + 1] ? (houseOutline(levels[i + 1])?.ring ?? null) : null).map((wing) => ({ level, wing })));

/** The shortest piece of house wall left either side of an extension, on the centreline. */
export const extensionSetback = (thickness: number) => Math.max(LIMITS.minOutlineStep, thickness);

/** Where along its house wall an extension can reach: its near face's least offset, and its far face's most. */
export function extensionReach(level: Level, x: ExtensionParts): { min: number; max: number } {
  const length = (id: Id) => {
    const [a, b] = [level.vertices[level.walls[id].startVertexId], level.vertices[level.walls[id].endVertexId]];
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const t = level.walls[x.hostWallId].thickness;
  const whole = length(x.hostWallId) + length(x.frontWallId) + length(x.beyondWallId);
  return { min: roundToPrecision(extensionSetback(t) - t / 2), max: roundToPrecision(whole - extensionSetback(t) + t / 2) };
}
