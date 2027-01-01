import { extensionParts, extensionStoreys, extensionWallIds, type ExtensionParts } from "../../exterior/extensions";
import { analyzeEnvelope } from "../../geometry/envelope";
import { EPS, roundToPrecision } from "../../geometry/numeric";
import { levelStairRects } from "../../geometry/stairs";
import { axialParam, wallAxis, type WallAxis } from "../../geometry/walls";
import { LIMITS } from "../../plan/defaults";
import { replaceLevel, storeyName } from "../../plan/levels";
import type { Id, Level, PlanDocument, Point2 } from "../../plan/types";
import { EXTENSION_LIMITS } from "../../exterior/catalog";
import type { IdSource } from "../ids";
import { CommandFailure, fail } from "../ops";
import type { ExtensionChanges, NewExtension, PlanIssue } from "../types";
import { copyOfExtension, liftExtension, newExtension, normaliseSectionRoof, placeExtension, storeyAbove, wallFor, type LiftedExtension } from "./extensions";

/**
 * Extensions of one or more storeys, edited whole: every storey comes off
 * its floor, and they go back with the same plan, one over another. The
 * ground floor's decides where; the floors above say where it can't be.
 */

export interface LiftedStoreys {
  id: Id;
  /** From the ground up, with the floor each was on. */
  storeys: Array<{ levelId: Id; x: LiftedExtension }>;
}

const SAME = (a: number | undefined, b: number) => a === undefined || Math.abs(a - b) <= EPS;
const floorWord = (index: number) => storeyName(index).toLowerCase();

/** The ground floor extension an id means: its own, or the one an upper storey belongs to. */
export function baseOf(doc: PlanDocument, id: Id): Id {
  for (const level of doc.levels) if (level.extensions?.[id]) return level.extensions[id].base ?? id;
  return fail("not-found", "That extension no longer exists.", [id]);
}

/** Takes an extension off every floor it's on. */
function liftStoreys(doc: PlanDocument, id: Id): { document: PlanDocument; lifted: LiftedStoreys } {
  const all = extensionStoreys(doc, id);
  if (!all.length) fail("not-found", "That extension no longer exists.", [id]);
  let document = doc;
  const storeys: LiftedStoreys["storeys"] = [];
  all.forEach((x, k) => {
    const off = liftExtension(document.levels[k], x.extension.id);
    document = replaceLevel(document, k, off.level);
    storeys.push({ levelId: doc.levels[k].id, x: off.lifted });
  });
  return { document, lifted: { id, storeys } };
}

/** The wall of an upper floor standing over the house wall an extension is against, where the extension is. */
function wallOver(level: Level, along: WallAxis, middle: number): WallAxis | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return null;
  const own = extensionWallIds(level);
  for (const e of env.info.edges) {
    if (own.has(e.wallId)) continue;
    const axis = wallAxis(level, level.walls[e.wallId]);
    if (!axis || Math.abs(axis.dir.x - along.dir.x) > 1e-6 || Math.abs(axis.dir.y - along.dir.y) > 1e-6) continue;
    const across = (axis.start.x - along.start.x) * along.normal.x + (axis.start.y - along.start.y) * along.normal.y;
    const from = axialParam(along, axis.start);
    if (Math.abs(across) <= EPS && middle > from && middle < from + axis.length) return axis;
  }
  return null;
}

/** Puts an extension down with this many storeys. Storeys it had keep what was in them; new ones start as bare rooms. */
function placeStoreys(doc: PlanDocument, { id, storeys }: LiftedStoreys, count: number, ids: IdSource): PlanDocument {
  const n = doc.levels.length;
  if (!Number.isInteger(count) || count < 1) fail("invalid-value", "An extension has at least one storey.", [id]);
  if (count > LIMITS.maxLevels || count > n) fail("invalid-value", n === 1 ? "The house has one floor, so an extension can't go higher. Add a floor to the house first." : `The house has ${n} floors, so an extension can have at most ${n} storeys.`, [id]);
  const ground = storeys[0].x;
  const host = doc.levels[0].walls[ground.hostWallId];
  const along = host && wallAxis(doc.levels[0], host);
  const middle = along ? Math.min(Math.max(ground.offset + ground.width / 2, EPS), along.length - EPS) : 0;
  const above = along
    ? doc.levels.slice(1, count).map((level, i) => {
        const over = wallOver(level, along, middle);
        if (!over) fail("invalid-value", `The ${floorWord(i + 1)} doesn't come out as far as that wall, so an extension there can't go up to it.`, [id]);
        return storeyAbove(level, over, along);
      })
    : [];
  const names = (d: PlanDocument) => new Set([...d.levels, ...(d.basement ? [d.basement] : [])].flatMap((l) => Object.values(l.rooms).map((r) => r.name)));

  let next = replaceLevel(doc, 0, placeExtension(doc.levels[0], ground, ids, { under: n > 1, names: names(doc), above, carries: count > 1 }));
  const placed = extensionParts(next.levels[0]).find((x) => x.extension.id === id);
  if (!placed) fail("invalid-value", "An extension doesn't fit there.", [id]);
  const corner = (wallId: Id, end: "startVertexId" | "endVertexId"): Point2 => next.levels[0].vertices[next.levels[0].walls[wallId][end]];
  const over = { from: corner(placed.sideAId, "startVertexId"), to: corner(placed.sideBId, "endVertexId") };
  for (let k = 1; k < count; k++) {
    const level = next.levels[k];
    const axis = above[k - 1].host;
    const t = axis.wall.thickness;
    const had = storeys[k]?.x;
    const size = { hostWallId: axis.wallId, offset: roundToPrecision(axialParam(axis, over.from) - t / 2), width: roundToPrecision(placed.width), depth: ground.depth, roof: ground.roof };
    const height = Math.max(EXTENSION_LIMITS.height.min, Math.min(EXTENSION_LIMITS.height.max, level.defaultWallHeight));
    const finishes = { sideA: ground.finishes.sideA, front: ground.finishes.front, sideB: ground.finishes.sideB };
    const storey: LiftedExtension = had ? { ...had, ...size } : { ...newExtension(level, { wallId: axis.wallId, offset: 0 }, ids.next("extension")), base: id, height, finishes, ...size };
    next = onFloor(k, () => replaceLevel(next, k, placeExtension(level, storey, ids, { under: k < n - 1, names: names(next), carries: k < count - 1, over: { ...over, stairs: levelStairRects(next, level.id) } })));
  }
  return next;
}

function onFloor<T>(index: number, edit: () => T): T {
  try {
    return edit();
  } catch (error) {
    if (error instanceof CommandFailure) throw new CommandFailure(error.issues.map((i) => ({ ...i, message: `On the ${floorWord(index)}: ${i.message}` })));
    throw error;
  }
}

export function addExtension(doc: PlanDocument, input: NewExtension, ids: IdSource): PlanDocument {
  if (!input || typeof input !== "object") fail("invalid-value", "Nothing to add.");
  if (doc.levels.slice(1).some((l) => l.walls[input.wallId])) fail("invalid-value", "Extensions stand on the ground floor.");
  let id = input.id;
  if (id !== undefined) {
    if (typeof id !== "string" || !id || ids.isTaken(id)) fail("invalid-value", "An entity with that id already exists.");
    ids.reserve(id);
  } else id = ids.next("extension");
  if (input.copyOf === undefined) return placeStoreys(doc, { id, storeys: [{ levelId: doc.levels[0].id, x: newExtension(doc.levels[0], input, id) }] }, input.storeys ?? 1, ids);
  const source = liftStoreys(doc, baseOf(doc, input.copyOf)).lifted.storeys;
  const count = input.storeys ?? source.length;
  const storeys = source.slice(0, count).map(({ levelId, x }, k) => {
    const copy = copyOfExtension(x, k ? ids.next("extension") : id, ids);
    if (k) copy.base = id;
    return { levelId, x: copy };
  });
  const top = storeys[storeys.length - 1].x;
  if (input.height !== undefined) top.height = input.height;
  const ground = storeys[0].x;
  Object.assign(ground, { hostWallId: input.wallId, offset: input.offset, width: input.width ?? ground.width, depth: input.depth ?? ground.depth, roof: input.roof ?? ground.roof });
  return placeStoreys(doc, { id, storeys }, count, ids);
}

export function updateExtension(doc: PlanDocument, anyId: Id, changes: ExtensionChanges, ids: IdSource): PlanDocument {
  const id = baseOf(doc, anyId);
  if (!changes || typeof changes !== "object") fail("invalid-value", "Nothing to change.", [id]);
  const all = extensionStoreys(doc, id);
  const [current] = all;
  if (!current) fail("not-found", "That extension no longer exists.", [id]);
  const top = all[all.length - 1];
  const count = changes.storeys ?? all.length;
  const roof = changes.roof === undefined ? top.extension.roof : normaliseSectionRoof(changes.roof);
  const stays = (changes.wallId === undefined || changes.wallId === current.hostWallId) && SAME(changes.offset, current.offset) && SAME(changes.width, current.width) && SAME(changes.depth, current.depth) && SAME(changes.height, top.height) && count === all.length;
  if (stays) {
    if (JSON.stringify(roof) === JSON.stringify(top.extension.roof)) return doc;
    return all.reduce((next, x, k) => replaceLevel(next, k, { ...next.levels[k], extensions: { ...next.levels[k].extensions, [x.extension.id]: { ...x.extension, roof } } }), doc);
  }
  const { document: bare, lifted } = liftStoreys(doc, id);
  const ground = lifted.storeys[0].x;
  const resized = !SAME(changes.width, current.width);
  const next: LiftedExtension = {
    ...ground,
    roof,
    hostWallId: changes.wallId === ground.ids!.beyond ? ground.hostWallId : (changes.wallId ?? ground.hostWallId),
    offset: changes.offset ?? ground.offset,
    width: changes.width ?? ground.width,
    depth: changes.depth ?? ground.depth,
    ...(resized ? { moved: SAME(changes.offset, current.offset) ? ("end" as const) : ("start" as const) } : {}),
  };
  const moved = next.hostWallId !== ground.hostWallId;
  const storeys = lifted.storeys.map(({ levelId, x }, k) => {
    const own = k ? { ...x } : next;
    // On another wall, the house wall left behind goes back to one piece, so its second half's own facing isn't carried over.
    if (moved) own.finishes = { ...x.finishes, beyond: undefined };
    return { levelId, x: own };
  });
  const last = storeys[Math.min(count, storeys.length) - 1]?.x;
  if (changes.height !== undefined && last && count <= storeys.length) last.height = changes.height;
  else if (last) last.height = Math.max(EXTENSION_LIMITS.height.min, Math.min(EXTENSION_LIMITS.height.max, last.height));
  const made = placeStoreys(bare, { id, storeys }, count, ids);
  return changes.height !== undefined && count > storeys.length ? updateExtension(made, id, { height: changes.height }, ids) : made;
}

export const deleteExtension = (doc: PlanDocument, id: Id): PlanDocument => liftStoreys(doc, baseOf(doc, id)).document;

/** Takes every extension off, last first, so putting them back in reverse finds each wall as it was. */
export function liftAll(doc: PlanDocument): { document: PlanDocument; lifted: LiftedStoreys[] } {
  let document = doc;
  const lifted: LiftedStoreys[] = [];
  for (const id of Object.keys(doc.levels[0].extensions ?? {})) {
    const off = liftStoreys(document, id);
    document = off.document;
    lifted.unshift(off.lifted);
  }
  return { document, lifted };
}

/** Puts lifted extensions back after the house changed: each where it stood, on the wall now there. Storeys whose floor has gone go with it. */
export function placeAll(doc: PlanDocument, lifted: readonly LiftedStoreys[], ids: IdSource): PlanDocument {
  let next = doc;
  for (const { id, storeys } of lifted) {
    const left = storeys.filter((s) => next.levels.some((l) => l.id === s.levelId));
    const ground = left[0].x;
    const wall = wallFor(next.levels[0], ground);
    if (!wall) fail("move-blocked", `${ground.room?.name ?? "The extension"} would no longer fit on its wall. Move or shrink it first.`, [id]);
    const top = left[left.length - 1].x;
    const kept = left.map((s) => ({ ...s, x: { ...s.x, height: s.x === top ? Math.max(EXTENSION_LIMITS.height.min, Math.min(EXTENSION_LIMITS.height.max, s.x.height)) : s.x.height } }));
    kept[0].x = { ...kept[0].x, hostWallId: wall.wallId, offset: wall.offset };
    next = placeStoreys(next, { id, storeys: kept }, kept.length, ids);
  }
  return next;
}

/** An upper storey stands on the same extension's storey on the floor below, whose walls stop at that floor's ceiling. */
export function validateStoreys(doc: PlanDocument): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const tops = new Map<Id, number>(Object.keys(doc.levels[0].extensions ?? {}).map((id) => [id, 0]));
  doc.levels.forEach((level, i) => {
    for (const x of extensionParts(level)) {
      const { id, base } = x.extension;
      if (i === 0) {
        if (base) issues.push({ code: "invalid-structure", message: "An extension on the ground floor stands on its own.", entityIds: [id] });
        continue;
      }
      const below = base && tops.get(base) === i - 1 ? storeyOn(doc.levels[i - 1], base) : undefined;
      if (!below || Math.abs(below.rect.minX - x.rect.minX) + Math.abs(below.rect.minY - x.rect.minY) + Math.abs(below.rect.maxX - x.rect.maxX) + Math.abs(below.rect.maxY - x.rect.maxY) > 0.5) {
        issues.push({ code: "invalid-structure", message: "An upper storey of an extension doesn't stand on the one below.", entityIds: [id] });
        continue;
      }
      tops.set(base!, i);
      if (below.height > doc.levels[i - 1].defaultWallHeight + EPS) issues.push({ code: "level-stack", message: `The extension's walls on the ${floorWord(i - 1)} can be at most as high as its ceiling, because its next storey stands on them.`, entityIds: [below.frontWallId] });
    }
  });
  return issues;
}

const storeyOn = (level: Level, base: Id): ExtensionParts | undefined => extensionParts(level).find((x) => (x.extension.base ?? x.extension.id) === base);

