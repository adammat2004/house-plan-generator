import { EXTENSION_LIMITS, SECTION_PITCH, SECTION_ROOF_FINISHES, SECTION_ROOF_FORMS, inRoof } from "../../exterior/catalog";
import { extensionById, extensionOfWall, extensionParts, extensionSetback, extensionStoreys, extensionWallIds, wingsOf, type ExtensionParts } from "../../exterior/extensions";
import { deriveLevelGeometry, openingHostIntervals, roomFaceIndices } from "../../geometry/derive";
import { analyzeEnvelope } from "../../geometry/envelope";
import { EPS, roundToPrecision } from "../../geometry/numeric";
import { findFaceIndexContaining } from "../../geometry/faces";
import { pointsEqual, roundPoint, type Rect } from "../../geometry/vector";
import { axialParam, pointAtParam, pointOnAxis, wallAxis, type WallAxis } from "../../geometry/walls";
import { DOOR_PRESET, LIMITS, WINDOW_PRESET } from "../../plan/defaults";
import type { ExteriorElement, Extension, Furniture, Id, Level, Opening, Point2, PlanDocument, Room, SectionRoof, Wall, Window } from "../../plan/types";
import { describeEntity } from "../describe";
import type { IdSource } from "../ids";
import { fail, removeOrphanVertices, requireFinite, requireLength } from "../ops";
import type { ExtensionChanges, NewExtension, PlanCommand, PlanIssue } from "../types";
import { normalizeOutline } from "./outline";

/**
 * Extensions are edited by lifting one off the house whole (its walls, what
 * is on them, its room and furniture) and putting it down again with the new
 * place or size. Adding, moving, resizing and removing are all that one pair,
 * so whatever the edit, the house wall behind comes back exactly as it was.
 */

type Face = "sideA" | "front" | "sideB" | "inner";
const FACES: readonly Face[] = ["sideA", "front", "sideB", "inner"];
type Finish = Pick<Wall, "finish" | "finishColour">;

/** An extension (or one storey of it) off the house: everything needed to put it down again. */
export interface LiftedExtension {
  id: Id;
  /** For an upper storey: the extension on the ground floor it belongs to. */
  base?: Id;
  /** Ids to give its walls and corners, so it keeps its identity; made fresh for a new one. */
  ids: { front: Id; sideA: Id; sideB: Id; inner: Id; beyond: Id } | null;
  hostWallId: Id;
  /** From the host wall's start (on its centreline) to the extension's near outside face. */
  offset: number;
  width: number;
  depth: number;
  height: number;
  roof: SectionRoof;
  room: Room | null;
  openings: Record<Face, Opening[]>;
  elements: Record<Face, ExteriorElement[]>;
  finishes: Partial<Record<Face | "beyond", Finish>>;
  /** Furniture in it, with where each piece stands: along the host wall from its near side, and out from the wall. */
  furniture: Array<{ item: Furniture; s: number; d: number }>;
  /** The size its walls' contents were laid out for. */
  laidOut: { width: number; depth: number } | null;
  /** The host's direction then, to turn furniture by. */
  dir: Point2 | null;
  /** Where its near corner stood, to find its wall again after the house changes. */
  anchor: Point2 | null;
  rear: boolean;
  /** The end that moved, when a resize moved one: the other stays put. */
  moved?: "start" | "end";
}

const perFace = <T>(make: () => T): Record<Face, T> => ({ sideA: make(), front: make(), sideB: make(), inner: make() });
const finishOf = (w: Wall): Finish => ({ ...(w.finish ? { finish: w.finish } : {}), ...(w.finishColour ? { finishColour: w.finishColour } : {}) });
const without = <T>(record: Record<Id, T>, ids: Iterable<Id>): Record<Id, T> => {
  const next = { ...record };
  for (const id of ids) delete next[id];
  return next;
};

function withExtensions(level: Level, extensions: Record<Id, Extension>): Level {
  const next = { ...level };
  if (Object.keys(extensions).length) next.extensions = extensions;
  else delete next.extensions;
  return next;
}

function withElements(level: Level, elements: Record<Id, ExteriorElement>): Level {
  const next = { ...level };
  if (Object.keys(elements).length) next.elements = elements;
  else delete next.elements;
  return next;
}

/** Whether something along a wall runs over a stretch of it. */
const over = (o: { offset: number; width: number }, from: number, to: number) => o.offset < to - EPS && o.offset + o.width > from + EPS;
const groupOf = (e: ExteriorElement) => (inRoof(e.kind) ? "roof" : "ground");

/** Takes an extension off: the house wall is whole again, with the doors and windows it covered back in it. */
export function liftExtension(level: Level, id: Id): { level: Level; lifted: LiftedExtension } {
  const parts = extensionById(level, id);
  if (!parts) fail("not-found", "That extension no longer exists.", [id]);
  const { extension } = parts;
  const host = level.walls[parts.hostWallId];
  const beyond = level.walls[parts.beyondWallId];
  const hostAxis = wallAxis(level, host)!;
  const t = host.thickness;
  const faceWall: Record<Face, Id> = { sideA: parts.sideAId, front: parts.frontWallId, sideB: parts.sideBId, inner: parts.innerWallId };
  const faceOf = new Map(FACES.map((f) => [faceWall[f], f]));

  const lifted: LiftedExtension = {
    id,
    ...(extension.base ? { base: extension.base } : {}),
    ids: { front: parts.frontWallId, sideA: parts.sideAId, sideB: parts.sideBId, inner: parts.innerWallId, beyond: parts.beyondWallId },
    hostWallId: host.id,
    offset: roundToPrecision(hostAxis.length - t / 2),
    width: roundToPrecision(parts.width),
    depth: roundToPrecision(parts.depth),
    height: parts.height,
    roof: extension.roof,
    room: level.rooms[extension.roomId] ?? null,
    openings: perFace(() => []),
    elements: perFace(() => []),
    finishes: { beyond: finishOf(beyond) },
    furniture: [],
    laidOut: { width: parts.width - t, depth: parts.depth },
    dir: hostAxis.dir,
    anchor: hostAxis.end,
    rear: level.rearWallId === parts.frontWallId || level.rearWallId === parts.sideAId || level.rearWallId === parts.sideBId,
  };
  for (const f of ["sideA", "front", "sideB"] as const) lifted.finishes[f] = finishOf(level.walls[faceWall[f]]);

  const beyondStart = axialParam(hostAxis, level.vertices[beyond.startVertexId]);
  const openings: Record<Id, Opening> = {};
  for (const o of Object.values(level.openings)) {
    const face = faceOf.get(o.wallId);
    if (face) lifted.openings[face].push(o);
    else openings[o.id] = o.wallId === beyond.id ? { ...o, wallId: host.id, offset: roundToPrecision(o.offset + beyondStart) } : o;
  }
  const elements: Record<Id, ExteriorElement> = {};
  for (const e of Object.values(level.elements ?? {})) {
    const face = faceOf.get(e.wallId);
    if (face) lifted.elements[face].push(e);
    else elements[e.id] = e.wallId === beyond.id ? { ...e, wallId: host.id, offset: roundToPrecision(e.offset + beyondStart) } : e;
  }
  // What it covered comes back, unless something else has been put there since.
  for (const o of extension.covered?.openings ?? []) {
    if (!Object.values(openings).some((q) => q.wallId === host.id && over(q, o.offset, o.offset + o.width))) openings[o.id] = { ...o, wallId: host.id };
  }
  for (const e of extension.covered?.elements ?? []) {
    if (!Object.values(elements).some((q) => q.wallId === host.id && groupOf(q) === groupOf(e) && over(q, e.offset, e.offset + e.width))) elements[e.id] = { ...e, wallId: host.id };
  }

  const out = { x: -hostAxis.normal.x, y: -hostAxis.normal.y };
  const furniture: Record<Id, Furniture> = {};
  for (const item of Object.values(level.furniture)) {
    const r = parts.rect;
    const p = item.position;
    if (p.x > r.minX && p.x < r.maxX && p.y > r.minY && p.y < r.maxY) {
      lifted.furniture.push({ item, s: axialParam(hostAxis, p) - hostAxis.length, d: (p.x - hostAxis.end.x) * out.x + (p.y - hostAxis.end.y) * out.y });
    } else furniture[item.id] = item;
  }

  const others = shiftCovered(level, without(level.extensions ?? {}, [id]), beyond.id, host.id, beyondStart);
  const gone = [parts.sideAId, parts.frontWallId, parts.sideBId, parts.innerWallId, beyond.id];
  const walls = without(level.walls, gone);
  walls[host.id] = { ...host, endVertexId: beyond.endVertexId };
  let next: Level = {
    ...level,
    walls,
    openings,
    furniture,
    rooms: without(level.rooms, [extension.roomId]),
    envelope: { ...level.envelope, wallIds: level.envelope.wallIds.filter((w) => !gone.includes(w)) },
    rearWallId: level.rearWallId && gone.includes(level.rearWallId) ? host.id : level.rearWallId,
  };
  next = withElements(next, elements);
  next = withExtensions(next, others);
  return { level: normalizeOutline(removeOrphanVertices(next)), lifted };
}

/** What other extensions on a wall cover is measured along it too, so it moves with the wall's start. */
function shiftCovered(level: Level, extensions: Record<Id, Extension>, from: Id, to: Id, by: number): Record<Id, Extension> {
  const next = { ...extensions };
  for (const x of extensionParts(level)) {
    const own = next[x.extension.id];
    if (!own?.covered || x.hostWallId !== from) continue;
    const move = <T extends { offset: number; wallId: Id }>(o: T): T => ({ ...o, wallId: to, offset: roundToPrecision(o.offset + by) });
    next[own.id] = { ...own, covered: { openings: own.covered.openings.map(move), elements: own.covered.elements.map(move) } };
  }
  return next;
}

/** An inside wall meeting a house wall from behind: where along it, and how far a side not opposite it stays away. */
interface Join {
  s: number;
  need: number;
}

function joinsOn(level: Level, host: WallAxis): Join[] {
  const joins: Join[] = [];
  for (const w of Object.values(level.walls)) {
    if (w.role !== "internal") continue;
    for (const id of [w.startVertexId, w.endVertexId]) {
      const p = level.vertices[id];
      if (p && pointOnAxis(host, p)) joins.push({ s: axialParam(host, p), need: (host.wall.thickness + w.thickness) / 2 });
    }
  }
  return joins;
}

/** The stretch of a house wall an extension's sides can stand in, on its centreline. */
const stretchOf = (host: WallAxis): [number, number] => [extensionSetback(host.wall.thickness), host.length - extensionSetback(host.wall.thickness)];

/** What the house wall of a floor above allows the storey below it, measured along another wall on the same line. */
export interface StoreyAbove {
  host: WallAxis;
  joins: Join[];
  stretch: [number, number];
}

export function storeyAbove(level: Level, host: WallAxis, along: WallAxis): StoreyAbove {
  const shift = axialParam(along, host.start);
  const [lo, hi] = stretchOf(host);
  return { host, joins: joinsOn(level, host).map((j) => ({ ...j, s: j.s + shift })), stretch: [lo + shift, hi + shift] };
}

/** How an extension, or a storey of one, goes down. */
export interface Placing {
  /** Whether a floor of the house stands on this one. */
  under: boolean;
  /** Room names already in the house. */
  names: ReadonlySet<string>;
  /** Its floors above, which its sides have to suit as well. */
  above?: readonly StoreyAbove[];
  /** Whether a storey of its own stands on it, so its walls are as high as the floor's. */
  carries?: boolean;
  /** For an upper storey: the sides it stands over, on the centreline of the house wall, and the stairs its way in keeps clear of. */
  over?: { from: Point2; to: Point2; stairs: readonly Rect[] };
}

/**
 * Where the sides meet the house wall, moved clear of inside walls that meet
 * it from behind: a side stands exactly opposite one, or well clear of it.
 */
function clearEnds(joins: readonly Join[], [lo, hi]: readonly [number, number], from: number, to: number, moved: LiftedExtension["moved"]): [number, number] {
  if (!joins.length) return [from, to];
  const clear = (v: number) => v >= lo - EPS && v <= hi + EPS && joins.every((j) => Math.abs(j.s - v) <= EPS || Math.abs(j.s - v) >= j.need - EPS);
  const near = (v: number) => [v, ...joins.flatMap((j) => [j.s, j.s - j.need, j.s + j.need])];
  if (!moved) {
    // Slide the whole thing the least way that clears both sides.
    const shifts = [...near(from).map((v) => v - from), ...near(to).map((v) => v - to)].filter((d) => Math.abs(d) <= 0.6 && clear(from + d) && clear(to + d));
    if (shifts.length) {
      const d = shifts.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
      return [roundToPrecision(from + d), roundToPrecision(to + d)];
    }
  }
  const settle = (v: number) => roundToPrecision(near(v).filter(clear).reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), Infinity));
  const [a, b] = [settle(from), settle(to)];
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : [from, to];
}

const metres = (v: number) => `${Number(v.toFixed(2))} m`;

/** What a side's doors and windows become when it changes length: windows stretch with the wall, doors keep their width where they can. */
function refit(list: readonly Opening[], was: number, now: number, height: number, t: number): Opening[] {
  const lo = t / 2;
  const hi = now - t / 2;
  if (!list.length || hi - lo < LIMITS.minOpeningWidth) return [];
  const k = was > EPS ? now / was : 1;
  const same = Math.abs(k - 1) < 1e-6;
  let out = [...list].sort((a, b) => a.offset - b.offset).map((o) => {
    const width = same ? o.width : o.kind === "window" ? o.width * k : Math.min(o.width, hi - lo);
    const centre = (o.offset + o.width / 2) * k;
    return { ...o, width: Math.max(width, LIMITS.minOpeningWidth), offset: centre - width / 2 };
  });
  const fits = () => out.every((o, i) => o.offset >= lo - EPS && o.offset + o.width <= hi + EPS && (i === 0 || out[i - 1].offset + out[i - 1].width <= o.offset + EPS));
  if (!fits()) {
    // Too tight: share the wall out, each keeping its proportion of it.
    const total = out.reduce((s, o) => s + o.width, 0);
    const gap = Math.min(0.15, (hi - lo) / (4 * (out.length + 1)));
    const scale = Math.min(1, (hi - lo - gap * (out.length + 1)) / total);
    const spare = (hi - lo - total * scale) / (out.length + 1);
    let at = lo + spare;
    out = out.map((o) => {
      const placed = { ...o, width: o.width * scale, offset: at };
      at += o.width * scale + spare;
      return placed;
    });
  }
  return out
    .filter((o) => o.width >= LIMITS.minOpeningWidth - EPS)
    .map((o) => {
      const offset = roundToPrecision(o.offset);
      const base = { ...o, offset, width: roundToPrecision(o.offset + o.width) - offset };
      base.width = roundToPrecision(base.width);
      // Kept under the top of the wall, with a little left over them.
      const room = height - 0.1;
      if (base.kind === "door") return { ...base, height: Math.min(base.height, room) };
      const h = Math.min(base.height, room);
      return { ...base, height: roundToPrecision(h), sillHeight: roundToPrecision(Math.min(base.sillHeight, room - h)) };
    });
}

/** The doors and windows a new extension starts with: wide glazing and a door to the garden, and a tall window in each side. */
function freshOpenings(front: number, side: number, height: number, t: number, ids: IdSource): Record<Face, Omit<Opening, "wallId">[]> {
  const out = perFace<Omit<Opening, "wallId">[]>(() => []);
  const tall = roundToPrecision(Math.min(2.1, height - 0.2));
  const usable = front - t - 0.4;
  const door = (offset: number, width: number = DOOR_PRESET.width) => ({ id: ids.next("door"), kind: "door" as const, offset: roundToPrecision(offset), width, height: tall, hinge: "start" as const, swingSide: "left" as const });
  const glazing = (offset: number, width: number) => ({ id: ids.next("window"), kind: "window" as const, offset: roundToPrecision(offset), width: roundToPrecision(width), height: tall, sillHeight: 0 });
  if (usable >= 2.4) {
    const wide = Math.min(usable - DOOR_PRESET.width - 0.2, 3.6);
    const start = (front - wide - 0.2 - DOOR_PRESET.width) / 2;
    out.front.push(glazing(start, wide), door(start + wide + 0.2));
  } else if (usable >= 0.7) {
    const width = Math.min(DOOR_PRESET.width, usable);
    out.front.push(door((front - width) / 2, roundToPrecision(width)));
  }
  if (side >= 2.4) for (const f of ["sideA", "sideB"] as const) out[f].push(glazing(side / 2 - 0.4, 0.8));
  return out;
}

/** The windows an upper storey starts with: like the house's own on that floor, one or a pair at the front and one in each side. */
function freshWindows(level: Level, front: number, side: number, height: number, t: number, ids: IdSource): Record<Face, Omit<Opening, "wallId">[]> {
  const out = perFace<Omit<Opening, "wallId">[]>(() => []);
  const usual = new Map<string, { count: number; window: Window }>();
  for (const o of Object.values(level.openings)) {
    if (o.kind !== "window" || o.width < 0.75 || o.sillHeight < 0.3 || o.sillHeight > 1.2 || level.walls[o.wallId]?.role !== "external") continue;
    const key = [o.height, o.sillHeight, o.style, o.shape, !!o.shutters].join();
    const seen = usual.get(key);
    usual.set(key, { count: (seen?.count ?? 0) + 1, window: seen?.window ?? o });
  }
  const like = [...usual.values()].reduce<{ count: number; window: Window } | null>((a, b) => (!a || b.count > a.count ? b : a), null)?.window;
  const top = height - 0.15;
  const sillHeight = roundToPrecision(Math.min(like?.sillHeight ?? WINDOW_PRESET.sillHeight, top - 0.6));
  const tall = roundToPrecision(Math.min(like?.height ?? WINDOW_PRESET.height, top - sillHeight));
  const row = (length: number, wide: number, pair: boolean) => {
    const room = length - t - 0.4;
    const n = pair && room >= 2 * wide + 0.9 ? 2 : 1;
    const width = roundToPrecision(Math.min(wide, room));
    if (width < 0.5) return [];
    return Array.from({ length: n }, (_, i) => ({
      id: ids.next("window"),
      kind: "window" as const,
      offset: roundToPrecision((length * (2 * i + 1)) / (2 * n) - width / 2),
      width,
      height: tall,
      sillHeight,
      ...(like?.style ? { style: like.style } : {}),
      ...(like?.shape ? { shape: like.shape } : {}),
      ...(like?.shutters ? { shutters: true } : {}),
    }));
  };
  out.front = row(front, Math.min(like?.width ?? WINDOW_PRESET.width, 1.8), true);
  if (side >= 2.4) for (const f of ["sideA", "sideB"] as const) out[f] = row(side, 0.9, false);
  return out;
}

/** What an upper storey's room is for, from the room it opens off: a bedroom off the landing, a dressing room off a bedroom. */
function nameUpstairs(level: Level, id: Id, names: ReadonlySet<string>): Level {
  const extension = level.extensions![id];
  const door = Object.values(level.openings).find((o) => o.wallId === extension.innerWallId && o.kind === "door");
  const from = door && roomBehind(level, extension.innerWallId, door.offset + door.width / 2)?.type;
  const type: Room["type"] = from === "bedroom" || from === "primary_bedroom" ? "dressing" : "bedroom";
  return { ...level, rooms: { ...level.rooms, [extension.roomId]: { ...level.rooms[extension.roomId], type, name: upstairsName(type, names) } } };
}

/** "Bedroom 3", "Dressing room": the next of its kind in the house. */
export function upstairsName(type: "bedroom" | "dressing" | "ensuite", names: ReadonlySet<string>): string {
  const taken = new Set([...names].map((n) => n.toLowerCase()));
  const base = { bedroom: "Bedroom", dressing: "Dressing room", ensuite: "Ensuite" }[type];
  const beds = [...taken].some((n) => /bedroom/.test(n));
  for (let n = type === "bedroom" && beds ? 2 : 1; ; n++) {
    const name = n === 1 && type !== "bedroom" ? base : `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function normaliseSectionRoof(input: SectionRoof): SectionRoof {
  if (!input || !(SECTION_ROOF_FORMS as readonly string[]).includes(input.form)) fail("invalid-value", "An extension's roof is flat, lean-to, gabled or hipped.");
  const { form } = input;
  const roof: SectionRoof = { form };
  if (form !== "flat" && input.pitch !== undefined) {
    const { min, max } = SECTION_PITCH[form];
    roof.pitch = Math.round(Math.min(max, Math.max(min, requireFinite(input.pitch, "Roof pitch"))));
  }
  if (input.finish && SECTION_ROOF_FINISHES[form].includes(input.finish)) roof.finish = input.finish;
  return roof;
}

/** Puts an extension down against its host wall. */
export function placeExtension(level: Level, x: LiftedExtension, ids: IdSource, { under, names, above = [], carries = false, over: standsOver }: Placing): Level {
  const host = level.walls[x.hostWallId];
  if (!host) fail("not-found", "That wall no longer exists.", [x.hostWallId]);
  const env = analyzeEnvelope(level);
  if (!env.ok || !level.envelope.wallIds.includes(host.id)) fail("invalid-value", "An extension goes against an outside wall.", [host.id]);
  if (extensionOfWall(level, host.id)) fail("invalid-value", "An extension goes against the house itself, not another extension.", [host.id]);
  const t = host.thickness;
  const limits = EXTENSION_LIMITS;
  let width = requireLength(x.width, "Extension width", limits.width.min, limits.width.max);
  const depth = requireLength(x.depth, "Extension depth", limits.depth.min, limits.depth.max);
  const height = carries ? level.defaultWallHeight : requireLength(x.height, "Extension height", limits.height.min, limits.height.max);
  const roof = normaliseSectionRoof(x.roof);
  const axis = wallAxis(level, host)!;
  const stretch = above.reduce<[number, number]>(([a, b], f) => [Math.max(a, f.stretch[0]), Math.min(b, f.stretch[1])], stretchOf(axis));
  const [lo, hi] = stretch;
  const longest = roundToPrecision(Math.max(0, hi - lo + t));
  if (width > longest + EPS) fail("invalid-value", longest < limits.width.min ? "That wall is too short for an extension." : `That wall has room for an extension up to ${metres(longest)} wide.`, [host.id]);
  const across = width - t;
  let from = Math.min(Math.max(requireFinite(x.offset, "Extension position") + t / 2, lo), hi - across);
  let to = from + across;
  if (standsOver) [from, to] = [roundToPrecision(axialParam(axis, standsOver.from)), roundToPrecision(axialParam(axis, standsOver.to))];
  else [from, to] = clearEnds([...joinsOn(level, axis), ...above.flatMap((f) => f.joins)], stretch, roundToPrecision(from), roundToPrecision(to), x.moved);
  width = to - from + t;
  if (width < limits.width.min - 0.05) fail("invalid-value", "There isn't room for that between the walls inside.", [host.id]);

  const out = { x: -axis.normal.x, y: -axis.normal.y };
  const at = (s: number, d: number): Point2 => roundPoint({ x: pointAtParam(axis, s).x + out.x * d, y: pointAtParam(axis, s).y + out.y * d });

  // Doors, windows, porches and chimneys behind it are put away until it moves.
  const covered = { openings: [] as Opening[], elements: [] as ExteriorElement[] };
  const openings: Record<Id, Opening> = {};
  const wallIds = x.ids ?? { front: ids.next("wall"), sideA: ids.next("wall"), sideB: ids.next("wall"), inner: ids.next("wall"), beyond: ids.next("wall") };
  const split = <T extends { wallId: Id; offset: number; width: number }>(o: T): T | null => {
    if (o.wallId !== host.id) return o;
    if (over(o, from - t / 2, to + t / 2)) return null;
    return o.offset >= to ? { ...o, wallId: wallIds.beyond, offset: roundToPrecision(o.offset - to) } : o;
  };
  for (const o of Object.values(level.openings)) {
    const kept = split(o);
    if (kept) openings[o.id] = kept;
    else covered.openings.push(o);
  }
  const elements: Record<Id, ExteriorElement> = {};
  for (const e of Object.values(level.elements ?? {})) {
    const kept = split(e);
    if (kept) elements[e.id] = kept;
    else covered.elements.push(e);
  }

  const vertices = { ...level.vertices };
  const vertexAt = (p: Point2): Id => {
    const existing = Object.entries(vertices).find(([, q]) => pointsEqual(q, p))?.[0];
    if (existing) return existing;
    const id = ids.next("v");
    vertices[id] = p;
    return id;
  };
  const [vA, vA2, vB2, vB] = [at(from, 0), at(from, depth), at(to, depth), at(to, 0)].map(vertexAt);
  const face = (f: Face): Finish => x.finishes[f] ?? finishOf(host);
  const outside = (id: Id, startVertexId: Id, endVertexId: Id, f: Face): Wall => ({ id, startVertexId, endVertexId, role: "external", thickness: t, height, ...face(f) });
  const houseHeight = host.height;
  const beyondFinish = x.finishes.beyond;
  const beyond: Wall = { ...host, id: wallIds.beyond, startVertexId: vB, endVertexId: host.endVertexId };
  if (beyondFinish) {
    delete beyond.finish;
    delete beyond.finishColour;
    Object.assign(beyond, beyondFinish);
  }
  const walls: Record<Id, Wall> = {
    ...level.walls,
    [host.id]: { ...host, endVertexId: vA },
    [wallIds.sideA]: outside(wallIds.sideA, vA, vA2, "sideA"),
    [wallIds.front]: outside(wallIds.front, vA2, vB2, "front"),
    [wallIds.sideB]: outside(wallIds.sideB, vB2, vB, "sideB"),
    [wallIds.beyond]: beyond,
    // The house wall behind it reaches up to whichever is taller, unless a floor stands on it.
    [wallIds.inner]: { id: wallIds.inner, startVertexId: vA, endVertexId: vB, role: "internal", thickness: t, height: under ? houseHeight : Math.max(houseHeight, height) },
  };
  const index = level.envelope.wallIds.indexOf(host.id);
  const ring = [...level.envelope.wallIds];
  ring.splice(index + 1, 0, wallIds.sideA, wallIds.front, wallIds.sideB, wallIds.beyond);

  // What's on its own walls, fitted to their new lengths.
  const lengths: Record<Face, number> = { sideA: depth, front: to - from, sideB: depth, inner: to - from };
  const wallOf: Record<Face, Id> = { sideA: wallIds.sideA, front: wallIds.front, sideB: wallIds.sideB, inner: wallIds.inner };
  const fresh = x.laidOut ? null : standsOver ? freshWindows(level, lengths.front, lengths.sideA, height, t, ids) : freshOpenings(lengths.front, lengths.sideA, height, t, ids);
  for (const f of ["sideA", "front", "sideB"] as const) {
    const was = x.laidOut ? (f === "front" ? x.laidOut.width : x.laidOut.depth) : lengths[f];
    const list = x.laidOut ? x.openings[f] : (fresh![f] as Opening[]);
    for (const o of refit(list, was, lengths[f], height, t)) openings[o.id] = { ...o, wallId: wallOf[f] };
    for (const e of x.elements[f]) {
      if (e.width > lengths[f]) continue;
      const centre = ((e.offset + e.width / 2) * lengths[f]) / Math.max(was, EPS);
      elements[e.id] = { ...e, wallId: wallOf[f], offset: roundToPrecision(Math.min(Math.max(centre - e.width / 2, 0), lengths[f] - e.width)) };
    }
  }

  // Its room and furniture.
  const roomId = x.room?.id ?? ids.next("room");
  const seed = at((from + to) / 2, depth / 2);
  let name = "Extension";
  for (let n = 2; names.has(name); n++) name = `Extension ${n}`;
  const room: Room = x.room ? { ...x.room, seed } : { id: roomId, name, type: "other", floorMaterial: "timber", seed };
  const furniture = { ...level.furniture };
  const turned = x.dir ? (Math.round((Math.atan2(axis.dir.y, axis.dir.x) - Math.atan2(x.dir.y, x.dir.x)) / (Math.PI / 2)) * 90 + 720) % 360 : 0;
  for (const { item, s, d } of x.furniture) {
    // Kept as far from the far walls as it was, or a piece's reach, as the room gets smaller.
    const reach = Math.max(item.width, item.depth) / 2 + t / 2;
    const keep = (v: number, was: number, size: number) => Math.max(Math.min(v, size - Math.min(reach, was - v)), Math.min(v, size / 2));
    furniture[item.id] = { ...item, position: at(from + keep(s, x.laidOut?.width ?? to - from, to - from), keep(d, x.laidOut?.depth ?? depth, depth)), rotation: ((item.rotation + turned) % 360) as Furniture["rotation"] };
  }

  const extension: Extension = { id: x.id, ...(x.base ? { base: x.base } : {}), frontWallId: wallIds.front, innerWallId: wallIds.inner, roomId, roof, ...(covered.openings.length || covered.elements.length ? { covered } : {}) };
  let next: Level = {
    ...level,
    vertices,
    walls,
    openings,
    furniture,
    rooms: { ...level.rooms, [roomId]: room },
    envelope: { ...level.envelope, wallIds: ring },
    rearWallId: x.rear ? wallIds.front : level.rearWallId,
  };
  next = withExtensions(withElements(next, elements), { ...shiftCovered(level, level.extensions ?? {}, host.id, wallIds.beyond, -to), [x.id]: extension });
  next = removeOrphanVertices(normalizeOutline(next));
  next = joinInside(next, wallIds.inner, x.laidOut ? x.openings.inner : null, lengths.inner, ids, standsOver?.stairs);
  return standsOver && !x.room ? nameUpstairs(next, x.id, names) : next;
}

/** The room on the house's side of the wall behind an extension, at a place along it. */
export function roomBehind(level: Level, innerWallId: Id, along: number): Room | null {
  const geometry = deriveLevelGeometry(level);
  const axis = geometry.axes.get(innerWallId);
  if (!axis) return null;
  const p = pointAtParam(axis, along);
  const reach = axis.wall.thickness / 2 + 0.05;
  const face = findFaceIndexContaining(geometry.faces, { x: p.x + axis.normal.x * reach, y: p.y + axis.normal.y * reach });
  for (const [id, index] of roomFaceIndices(level)) if (index === face && face >= 0) return level.rooms[id];
  return null;
}

/** How good a room is to come through to an upper storey from: the landing first, a bathroom last. */
const WAY_IN: Partial<Record<Room["type"], number>> = { hall: 0, bedroom: 2, primary_bedroom: 2, office: 2, dressing: 3, storage: 4, utility: 4, bathroom: 5, ensuite: 5, wc: 5 };
/** Space kept in front of a door to step through it, clear of stairs, m. */
const STEP_IN = 0.8;

/** The stretches of the wall behind an upper storey where a door can go, best first. */
function waysIn(level: Level, innerId: Id, clear: ReadonlyArray<[number, number]>, stairs: readonly Rect[]): Array<[number, number]> {
  const axis = wallAxis(level, level.walls[innerId])!;
  const reach = axis.wall.thickness / 2 + STEP_IN;
  const blocked = stairs.flatMap((r): Array<[number, number]> => {
    const corners = [{ x: r.minX, y: r.minY }, { x: r.maxX, y: r.maxY }];
    const s = corners.map((p) => axialParam(axis, p));
    const d = corners.map((p) => (p.x - axis.start.x) * axis.normal.x + (p.y - axis.start.y) * axis.normal.y);
    return Math.min(...d) < reach - EPS && Math.max(...d) > 0 ? [[Math.min(...s), Math.max(...s)]] : [];
  });
  const free = blocked.reduce<Array<[number, number]>>((all, [a, b]) => all.flatMap(([lo, hi]): Array<[number, number]> => (b <= lo || a >= hi ? [[lo, hi]] : ([[lo, a], [b, hi]] as Array<[number, number]>).filter(([p, q]) => q > p))), [...clear]);
  const rank = ([a, b]: [number, number]) => (b - a < DOOR_PRESET.width - EPS ? 10 : 0) + (WAY_IN[roomBehind(level, innerId, (a + b) / 2)?.type ?? "other"] ?? 1);
  return free.map((span) => ({ span, rank: rank(span) })).sort((p, q) => p.rank - q.rank || q.span[1] - q.span[0] - (p.span[1] - p.span[0])).map(({ span }) => span);
}

/**
 * The way through from the house: the doors it had, kept clear of the walls
 * inside, or one new door in the widest clear stretch. Upstairs (`stairs`
 * given) it's off the landing where the landing reaches.
 */
function joinInside(level: Level, innerId: Id, had: readonly Opening[] | null, length: number, ids: IdSource, stairs?: readonly Rect[]): Level {
  const clear = openingHostIntervals(deriveLevelGeometry(level), innerId);
  const widest = stairs ? (waysIn(level, innerId, clear, stairs)[0] ?? null) : clear.reduce<[number, number] | null>((best, c) => (!best || c[1] - c[0] > best[1] - best[0] + EPS ? c : best), null);
  const openings = { ...level.openings };
  const list: Opening[] = had ? [...had] : [{ id: ids.next("door"), wallId: innerId, kind: "door", offset: -1, width: DOOR_PRESET.width, height: DOOR_PRESET.height, hinge: "start", swingSide: "left" }];
  const placed: Opening[] = [];
  for (const o of list) {
    let offset = o.offset;
    let width = o.width;
    const ok = offset >= 0 && offset + width <= length + EPS && clear.some(([a, b]) => offset >= a - EPS && offset + width <= b + EPS);
    if (!ok) {
      if (!widest) continue;
      width = Math.min(width, widest[1] - widest[0]);
      if (width < 0.6) continue;
      offset = (widest[0] + widest[1] - width) / 2;
    }
    const height = Math.min(o.height, level.walls[innerId].height - 0.05);
    const next = { ...o, wallId: innerId, offset: roundToPrecision(offset), width: roundToPrecision(width), height } as Opening;
    if (placed.some((p) => over(p, next.offset, next.offset + next.width))) continue;
    placed.push(next);
    openings[next.id] = next;
  }
  return { ...level, openings };
}

/** A new extension, or the ground floor of one, as it's given: sizes default to a usual garden room. */
export function newExtension(level: Level, input: NewExtension, id: Id): LiftedExtension {
  const height = input.height ?? Math.max(EXTENSION_LIMITS.height.min, Math.min(EXTENSION_LIMITS.height.max, level.defaultWallHeight));
  const facing: Finish | undefined = input.finish ? { finish: input.finish, ...(input.finishColour ? { finishColour: input.finishColour } : {}) } : undefined;
  return {
    id,
    ids: null,
    hostWallId: input.wallId,
    offset: input.offset,
    width: input.width ?? EXTENSION_LIMITS.width.default,
    depth: input.depth ?? EXTENSION_LIMITS.depth.default,
    height,
    roof: input.roof ?? { form: "flat" },
    room: null,
    openings: perFace(() => []),
    elements: perFace(() => []),
    finishes: facing ? { sideA: facing, front: facing, sideB: facing } : {},
    furniture: [],
    laidOut: null,
    dir: null,
    anchor: null,
    rear: false,
  };
}

/** A second one like it: the same size, roof, facings and glazing, under ids of its own. */
export function copyOfExtension(source: LiftedExtension, id: Id, ids: IdSource): LiftedExtension {
  const again = (list: Opening[]) => list.map((o) => ({ ...o, id: ids.next(o.kind) }));
  return {
    ...source,
    id,
    ids: null,
    finishes: { sideA: source.finishes.sideA, front: source.finishes.front, sideB: source.finishes.sideB },
    room: null,
    openings: { sideA: again(source.openings.sideA), front: again(source.openings.front), sideB: again(source.openings.sideB), inner: again(source.openings.inner) },
    elements: perFace(() => []),
    furniture: [],
    anchor: null,
    rear: false,
  };
}

/** Lets go of the named doors, windows and features put away behind extensions; the same level when none of them are. */
export function forgetCovered(level: Level, ids: ReadonlySet<Id>): Level {
  const extensions = { ...level.extensions };
  let changed = false;
  for (const x of Object.values(extensions)) {
    const kept = { openings: x.covered?.openings.filter((o) => !ids.has(o.id)) ?? [], elements: x.covered?.elements.filter((e) => !ids.has(e.id)) ?? [] };
    if (!x.covered || kept.openings.length + kept.elements.length === x.covered.openings.length + x.covered.elements.length) continue;
    changed = true;
    extensions[x.id] = { ...x, covered: kept };
    if (!kept.openings.length && !kept.elements.length) delete extensions[x.id].covered;
  }
  return changed ? withExtensions(level, extensions) : level;
}

/** The wall a lifted extension goes back on after the house changed: where it stood, or the nearest that takes it. */
export function wallFor(level: Level, x: LiftedExtension): { wallId: Id; offset: number } | null {
  const env = analyzeEnvelope(level);
  if (!env.ok) return fail("envelope-invalid", env.message, env.wallIds);
  const own = extensionWallIds(level);
  const t = level.walls[x.hostWallId]?.thickness ?? env.info.externalThickness;
  const width = x.width - t;
  let best: { wallId: Id; offset: number; away: number } | null = null;
  for (const e of env.info.edges) {
    if (own.has(e.wallId)) continue;
    const axis = wallAxis(level, level.walls[e.wallId])!;
    if (Math.abs(axis.dir.x - x.dir!.x) > 1e-6 || Math.abs(axis.dir.y - x.dir!.y) > 1e-6) continue;
    const from = axialParam(axis, x.anchor!);
    const gap = extensionSetback(t);
    // How far it would have to slide to fit here, then how far the wall itself has moved.
    if (axis.length < width + 2 * gap - EPS) continue;
    const slide = Math.max(0, gap - from, from + width - (axis.length - gap));
    const across = Math.abs((x.anchor!.x - axis.start.x) * axis.normal.x + (x.anchor!.y - axis.start.y) * axis.normal.y);
    const away = slide * 10 + across - (e.wallId === x.hostWallId ? 0.5 : 0);
    if (!best || away < best.away - EPS) best = { wallId: e.wallId, offset: from - t / 2, away };
  }
  return best;
}

/** Commands that reshape the house's walls, made with the extensions lifted off and put back after. */
export const LIFTS_EXTENSIONS: ReadonlySet<PlanCommand["type"]> = new Set(["moveOutlineEdge", "resizeFootprint", "addWall", "moveWall", "moveWallEndpoint", "recessWall", "openWall", "updateWall", "deleteWall", "addLevel", "removeLevel", "updateLevel"]);

/**
 * A wall command as it reads with the extensions off: a drag of an
 * extension's own wall resizes the extension, and one on the far piece of a
 * wall it splits means the whole wall.
 */
export function withoutExtensions(doc: PlanDocument, index: number, command: PlanCommand, bare: Level): PlanCommand {
  const level = doc.levels[index];
  if (command.type === "resizeFootprint") {
    // The size asked for takes in the extensions, as the size shown does.
    const [now, own] = [analyzeEnvelope(level), analyzeEnvelope(bare)];
    if (!now.ok || !own.ok) return command;
    return {
      ...command,
      ...(command.width !== undefined ? { width: roundToPrecision(command.width - (now.info.width - own.info.width)) } : {}),
      ...(command.depth !== undefined ? { depth: roundToPrecision(command.depth - (now.info.depth - own.info.depth)) } : {}),
    };
  }
  if (command.type === "addWall") {
    const inside = (p: Point2 | undefined) => !!p && extensionParts(level).find((x) => p.x > x.rect.minX + EPS && p.x < x.rect.maxX - EPS && p.y > x.rect.minY + EPS && p.y < x.rect.maxY - EPS);
    if (inside(command.start) || inside(command.end)) fail("invalid-value", "An extension is one room; walls can't be put inside it yet.");
    return command;
  }
  if (!("wallId" in command) || typeof command.wallId !== "string") return command;
  const wall = level.walls[command.wallId];
  if (!wall) return command;
  const x = extensionOfWall(level, wall.id);
  if (x) {
    if (wall.id === x.innerWallId) fail("envelope-locked", "This wall joins the extension to the house. Move the extension, or change the doors in it.", [wall.id]);
    // Places and sizes are the ground floor's, whichever storey's wall is pulled.
    const storeys = extensionStoreys(doc, x.extension.id);
    const { offset, width, depth, extension } = storeys[0];
    const change = (changes: ExtensionChanges): PlanCommand => ({ type: "updateExtension", extensionId: extension.id, changes });
    if (command.type === "moveOutlineEdge") {
      const length = wallAxis(level, wall)!.length;
      if ((command.from ?? 0) > EPS || (command.to ?? length) < length - EPS) fail("invalid-value", "An extension keeps to a rectangle. Drag the whole wall.", [wall.id]);
      if (wall.id === x.frontWallId) return change({ depth: depth + command.outward });
      return wall.id === x.sideAId ? change({ offset: offset - command.outward, width: width + command.outward }) : change({ width: width + command.outward });
    }
    if (command.type === "updateWall" && command.height !== undefined && command.thickness === undefined) {
      if (index < storeys.length - 1) fail("level-stack", "The extension's next storey stands on these walls, so they're as high as the floor.", [wall.id]);
      return change({ height: command.height });
    }
    if (command.type === "updateWall") fail("envelope-locked", "An extension's walls are as thick as the house's.", [wall.id]);
    fail("envelope-locked", `${describeEntity(level, wall.id)} is part of the extension. Resize or remove the extension instead.`, [wall.id]);
  }
  if (command.type === "moveOutlineEdge" && (command.from !== undefined || command.to !== undefined) && wall.role === "external") {
    const axis = wallAxis(level, wall)!;
    const whole = bare.walls[wall.id] ? wallAxis(bare, bare.walls[wall.id]) : null;
    const host = whole ?? hostIn(bare, axis);
    if (!host) return command;
    const shift = axialParam(host, axis.start);
    return { ...command, wallId: host.wallId, from: roundToPrecision((command.from ?? 0) + shift), to: roundToPrecision((command.to ?? axis.length) + shift) };
  }
  if (!bare.walls[wall.id]) {
    const host = hostIn(bare, wallAxis(level, wall)!);
    if (host) return { ...command, wallId: host.wallId } as PlanCommand;
  }
  return command;
}

/** The outside wall of the bare house that a piece of wall lies on. */
function hostIn(bare: Level, piece: WallAxis): WallAxis | null {
  const mid = pointAtParam(piece, piece.length / 2);
  for (const id of bare.envelope.wallIds) {
    const axis = wallAxis(bare, bare.walls[id]);
    if (axis && axis.orientation === piece.orientation && pointOnAxis(axis, mid)) return axis;
  }
  return null;
}

/** Gives a wing a roof of its own, or with null puts it back under the house's. */
export function setWingRoof(level: Level, wallId: Id, roof: SectionRoof | null): Level {
  const wingRoofs = { ...level.wingRoofs };
  if (roof === null) {
    if (!wingRoofs[wallId]) return level;
    delete wingRoofs[wallId];
  } else {
    if (!wingsOf(level).some((w) => w.wallId === wallId)) fail("not-found", "Only a wing of the house can have a roof of its own.", [wallId]);
    const next = normaliseSectionRoof(roof);
    if (JSON.stringify(next) === JSON.stringify(wingRoofs[wallId])) return level;
    wingRoofs[wallId] = next;
  }
  return withWingRoofs(level, wingRoofs);
}

function withWingRoofs(level: Level, wingRoofs: Record<Id, SectionRoof>): Level {
  const next = { ...level };
  if (Object.keys(wingRoofs).length) next.wingRoofs = wingRoofs;
  else delete next.wingRoofs;
  return next;
}

/** Drops wing roofs whose wall is gone. */
export function pruneWingRoofs(level: Level): Level {
  const all = Object.entries(level.wingRoofs ?? {});
  const kept = all.filter(([id]) => level.envelope.wallIds.includes(id));
  return kept.length === all.length ? level : withWingRoofs(level, Object.fromEntries(kept));
}

/** Every extension on a floor is three outside walls standing out from the house, round a room, with the house wall behind it. */
export function validateExtensions(level: Level): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const parts = new Map<Id, ExtensionParts>(extensionParts(level).map((x) => [x.extension.id, x]));
  for (const [key, extension] of Object.entries(level.extensions ?? {})) {
    if (extension.id !== key) issues.push({ code: "invalid-structure", message: `Entity key ${key} does not match its id ${extension.id}.`, entityIds: [key] });
    const x = parts.get(extension.id);
    const inner = level.walls[extension.innerWallId];
    const joins = x && inner?.role === "internal" && inner.startVertexId === level.walls[x.sideAId].startVertexId && inner.endVertexId === level.walls[x.sideBId].endVertexId;
    if (!joins || !level.rooms[extension.roomId]) issues.push({ code: "invalid-structure", message: "An extension's walls no longer stand out from the house.", entityIds: [key] });
  }
  return issues;
}
