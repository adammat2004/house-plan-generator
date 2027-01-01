import { applyCommand } from "../commands/apply";
import { GARAGE_DOOR } from "../exterior/catalog";
import { rearSideOf } from "../exterior/facing";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { analyzeEnvelope, type EnvelopeSide } from "../geometry/envelope";
import { EPS, roundToPrecision } from "../geometry/numeric";
import { OPPOSITE_SIDE, outlineEdges } from "../geometry/outline";
import { outsideReach } from "../geometry/partition";
import type { Ring } from "../geometry/polygons";
import { axialParam, obliqueParam } from "../geometry/walls";
import type { Id, Level, Opening, PlanDocument, RoomType } from "../plan/types";
import { roomWalls } from "./analysis";
import { ROOM_RULES } from "./roomRules";
import type { LabeledRoom } from "./wingLayout";

/**
 * The house as it's seen from the road. Every planner lays rooms out from the
 * inside, so what faced the street was whatever was left over: a bathroom, a
 * utility room, a living room whose one window went on its longer side wall.
 * Three things put that right, whichever planner made the plan:
 *
 *   rooms of a layout ──► frontCost   which layouts are worth building
 *   an emitted floor  ──► dressFront  a window in every room on the street
 *   a finished floor  ──► streetFront how good its front is, for plan sense
 */

/** Rooms kept for the back or the sides when there's a choice: their windows are small and high, or there are none. */
const SERVICE: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc", "utility", "storage"]);

/** What a front made entirely of service rooms costs a layout, in the planners' layout scores. */
const SERVICE_FRONT_COST = 5;

/** The share of a layout's street front taken by service rooms, 0–1, from its rectangles. */
function serviceShare(rooms: readonly LabeledRoom[], ring: Ring, front: EnvelopeSide): number {
  const edges = outlineEdges(ring);
  let total = 0;
  let service = 0;
  for (const room of rooms) {
    const reach = room.rects.reduce((sum, q) => sum + outsideReach(q, front, edges), 0);
    total += reach;
    if (SERVICE.has(room.type)) service += reach;
  }
  return total > 0 ? service / total : 0;
}

/** What a layout's street front costs its score: nothing with living rooms, bedrooms and the hall along it. */
export const frontCost = (rooms: readonly LabeledRoom[], ring: Ring, rear: EnvelopeSide): number => SERVICE_FRONT_COST * serviceShare(rooms, ring, OPPOSITE_SIDE[rear]);

/** A clear stretch of street-side wall in one room, between the walls that meet it, as offsets along the wall. */
interface Stretch {
  wallId: Id;
  roomId: Id;
  type: RoomType;
  lo: number;
  hi: number;
}

/** Every stretch of the street side, room by room. */
function frontStretches(level: Level): Stretch[] {
  const env = analyzeEnvelope(level);
  if (!env.ok) return [];
  const front = OPPOSITE_SIDE[rearSideOf(level)];
  const geometry = deriveLevelGeometry(level);
  const out: Stretch[] = [];
  for (const room of Object.values(level.rooms)) {
    for (const w of roomWalls(level, room.id)) {
      if (!w.external || env.info.sideOfWall[w.wallId] !== front) continue;
      const axis = geometry.axes.get(w.wallId)!;
      const at = (v: number) => axis.orientation === "oblique" ? obliqueParam(axis, v) : axialParam(axis, axis.orientation === "horizontal" ? { x: v, y: axis.line } : { x: axis.line, y: v });
      const [from, to] = [at(w.from), at(w.to)].sort((a, b) => a - b);
      for (const [a, b] of openingHostIntervals(geometry, w.wallId)) {
        const [lo, hi] = [Math.max(a, from), Math.min(b, to)];
        if (hi - lo > EPS) out.push({ wallId: w.wallId, roomId: room.id, type: room.type, lo, hi });
      }
    }
  }
  return out;
}

const within = (level: Level, s: Stretch) =>
  Object.values(level.openings)
    .filter((o) => o.wallId === s.wallId && o.offset < s.hi - EPS && o.offset + o.width > s.lo + EPS)
    .sort((a, b) => a.offset - b.offset);

/** Heads line up across the front, at the height of the doors, m. */
const HEAD = 2.1;
/** Wall kept either side of a window, m. */
const PIER = 0.35;
/** The narrowest window worth adding to a front, m. */
const NARROWEST = 0.6;
/** A room wider than this along the street has a pair of windows rather than one, m. */
const PAIR_FROM = 5;

/** The window a room has on the street: how wide, and how far off the floor. Null for rooms with none. */
function frontWindow(type: RoomType): { width: number; sill: number } | null {
  if (type === "hall") return { width: 1.2, sill: 0.9 };
  if (type === "bathroom" || type === "ensuite" || type === "wc" || type === "utility") return { width: 0.9, sill: 1.2 };
  if (!ROOM_RULES[type].habitable) return null;
  return ROOM_RULES[type].window === "large" ? { width: 2.4, sill: 0.6 } : { width: 1.8, sill: 0.9 };
}

/**
 * The floor with its street front finished: a window in every room there that
 * takes one, two in a wide room, all with their heads in line. Windows the
 * planner put there are replaced; doors, and every other side, stay as they
 * were. A garage there gets its door. What won't go in is left out.
 */
export function dressFront(document: PlanDocument, idPrefix: string): PlanDocument {
  let doc = document;
  let count = 0;
  for (const s of frontStretches(document.levels[0])) {
    const level = doc.levels[0];
    const there = within(level, s);
    if (s.type === "garage") {
      const width = s.hi - s.lo >= GARAGE_DOOR.double + 0.4 ? GARAGE_DOOR.double : GARAGE_DOOR.single;
      if (there.length || s.hi - s.lo < width + 0.2) continue;
      const door = applyCommand(doc, { type: "addOpening", opening: { id: `${idPrefix}-front${++count}`, wallId: s.wallId, kind: "door", offset: roundToPrecision((s.lo + s.hi - width) / 2), width, height: GARAGE_DOOR.height, hinge: "start", swingSide: "left", garage: true } });
      if (door.ok) doc = door.document;
      continue;
    }
    const size = frontWindow(s.type);
    if (!size) continue;
    const doors = there.filter((o) => o.kind === "door");
    // The clear wall either side of the doors; the widest piece takes the windows.
    let gaps: Array<[number, number]> = [[s.lo, s.hi]];
    for (const d of doors) gaps = gaps.flatMap(([a, b]): Array<[number, number]> => (d.offset >= b || d.offset + d.width <= a ? [[a, b]] : [[a, d.offset], [d.offset + d.width, b]]));
    const [lo, hi] = gaps.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] + EPS ? b : a));
    const panes = hi - lo >= PAIR_FROM && ROOM_RULES[s.type].habitable ? 2 : 1;
    const bay = (hi - lo) / panes;
    // A pair is a little narrower than one window would be, so the wall between them reads as wall.
    const width = roundToPrecision(Math.min(panes === 2 ? Math.min(size.width, 1.8) : size.width, bay - 2 * PIER));
    if (width < NARROWEST - EPS) continue;
    let next = doc;
    let failed = false;
    const run = (command: Parameters<typeof applyCommand>[1]) => {
      const result = applyCommand(next, command);
      if (result.ok) next = result.document;
      else failed = true;
    };
    for (const o of there) if (o.kind === "window") run({ type: "deleteOpening", openingId: o.id });
    for (let i = 0; i < panes; i++) {
      const opening: Opening = {
        id: `${idPrefix}-front${++count}`,
        wallId: s.wallId,
        kind: "window",
        offset: roundToPrecision(lo + bay * (i + 0.5) - width / 2),
        width,
        height: roundToPrecision(HEAD - size.sill),
        sillHeight: size.sill,
      };
      run({ type: "addOpening", opening });
    }
    if (!failed) doc = next;
  }
  return doc;
}

export interface StreetFront {
  /** Windows on the street side. */
  windows: number;
  /** Glass in windows of rooms people live in and of the hall, over the length of the front, m per m. */
  glazing: number;
  /** Share of the front's length taken by bathrooms, utility rooms and stores. */
  service: number;
}

/** How a floor looks from the street. Null when it has no garden side marked, so which side is the street isn't known. */
export function streetFront(level: Level): StreetFront | null {
  if (!level.rearWallId) return null;
  let length = 0;
  let service = 0;
  let glass = 0;
  let windows = 0;
  for (const s of frontStretches(level)) {
    // A garage's door is its front; it's neither lived in nor a service room.
    if (s.type === "garage") continue;
    length += s.hi - s.lo;
    if (SERVICE.has(s.type)) service += s.hi - s.lo;
    for (const o of within(level, s)) {
      if (o.kind !== "window") continue;
      windows++;
      if (!SERVICE.has(s.type)) glass += o.width;
    }
  }
  return length > 0 ? { windows, glazing: glass / length, service: service / length } : null;
}

/** The glass a front needs to look lived in, m of window per m of wall. */
const ENOUGH_GLASS = 0.3;

/** What a floor's street front costs its plan sense: up to 8 for too little glass, up to 12 for service rooms along it. */
export function streetFrontCost(front: StreetFront | null | undefined): number {
  if (!front) return 0;
  return 8 * Math.max(0, 1 - front.glazing / ENOUGH_GLASS) + 12 * front.service;
}
