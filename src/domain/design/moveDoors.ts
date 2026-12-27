import { applyCommand } from "../commands/apply";
import { rectOverlapArea } from "../furniture/geometry";
import { deriveLevelGeometry } from "../geometry/derive";
import type { Rect } from "../geometry/vector";
import { pointAtParam } from "../geometry/walls";
import { DOOR_PRESET } from "../plan/defaults";
import type { Id, Level, PlanDocument } from "../plan/types";
import { roomConnections, roomWalls } from "./analysis";
import { fitOpening } from "./layoutEmitter";

/** Moves doors off a hall out of the way of new stairs, so that every room is still reached. */

export interface HungDoor {
  document: PlanDocument;
  /** The floor kept clear for it, in the hall and in the room. */
  hallZone: Rect;
  roomZone: Rect;
}

/** A door from the hall into a room, on the longest wall they share with space for one clear of `avoid`. */
export function hangDoor(doc: PlanDocument, floor: number, hallId: Id, roomId: Id, id: Id, avoid: readonly Rect[] = []): HungDoor | null {
  const level = doc.levels[floor];
  const geometry = deriveLevelGeometry(level);
  const theirs = roomWalls(level, roomId);
  const shared = roomWalls(level, hallId)
    .flatMap((wall) => {
      const other = !wall.external && theirs.find((w) => w.wallId === wall.wallId && w.side !== wall.side);
      return other ? [{ wall, lo: Math.max(wall.from, other.from), hi: Math.min(wall.to, other.to) }] : [];
    })
    .sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
  for (const { wall, lo, hi } of shared) {
    const axis = geometry.axes.get(wall.wallId)!;
    const horizontal = axis.orientation === "horizontal";
    const out = wall.side === "north" || wall.side === "east" ? 1 : -1;
    const mid = (lo + hi) / 2;
    const inside = horizontal ? { x: mid, y: axis.line + out } : { x: axis.line + out, y: mid };
    const opening = fitOpening(level, { horizontal, line: axis.line, lo, hi, inside }, "door", DOOR_PRESET.width, 0.2, "none", id, undefined, avoid);
    if (!opening || opening.width < 0.75) continue;
    const result = applyCommand(doc, { type: "addOpening", opening });
    if (!result.ok) continue;
    const [a, b] = [pointAtParam(axis, opening.offset), pointAtParam(axis, opening.offset + opening.width)];
    const zone = (side: number): Rect => {
      const [near, far] = [axis.line, axis.line + side * (axis.wall.thickness / 2 + opening.width)].sort((x, y) => x - y);
      return horizontal ? { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: near, maxY: far } : { minX: near, maxX: far, minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
    };
    const hallZone = zone(-out);
    if (avoid.some((r) => rectOverlapArea(r, hallZone) > 0.005)) continue;
    return { document: result.document, hallZone, roomZone: zone(out) };
  }
  return null;
}

/** The rooms someone in the hall can walk to. */
export function reached(level: Level, from: Id): Set<Id> {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length)
    for (const c of roomConnections(level, queue.pop()!)) {
      if (c.kind !== "door" || c.target.kind !== "room" || seen.has(c.target.roomId)) continue;
      seen.add(c.target.roomId);
      queue.push(c.target.roomId);
    }
  return seen;
}

export interface MovedDoors {
  document: PlanDocument;
  hallZones: Rect[];
  rooms: Array<{ roomId: Id; rects: Rect[] }>;
}

/** Doors off a hall hung again elsewhere along it, clear of `avoid`; null if one has nowhere to go. */
export function moveDoors(doc: PlanDocument, floor: number, hallId: Id, doorIds: readonly Id[], avoid: readonly Rect[], prefix: string): MovedDoors | null {
  const before = doc.levels[floor];
  const leads = new Map(roomConnections(before, hallId).flatMap((c) => (c.kind === "door" && c.target.kind === "room" ? [[c.openingId, c.target.roomId] as const] : [])));
  const moved: MovedDoors = { document: doc, hallZones: [], rooms: [] };
  for (const openingId of doorIds) {
    const result = applyCommand(moved.document, { type: "deleteOpening", openingId });
    if (!result.ok) return null;
    moved.document = result.document;
  }
  for (const [i, openingId] of doorIds.entries()) {
    const roomId = leads.get(openingId);
    if (!roomId || before.rooms[roomId]?.locked) return null;
    const hung = hangDoor(moved.document, floor, hallId, roomId, `${prefix}door${i}`, avoid);
    if (!hung) return null;
    moved.document = hung.document;
    moved.hallZones.push(hung.hallZone);
    moved.rooms.push({ roomId, rects: [hung.roomZone] });
  }
  return moved;
}
