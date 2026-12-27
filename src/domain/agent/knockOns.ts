import type { z } from "zod";
import { roomBounds, roomConnections, roomAtPoint } from "../design/analysis";
import { GLAZED_DOOR } from "../exterior/catalog";
import { furnitureChanges, furnitureText, settle, type FurnitureChange, type SettleOptions } from "../furniture/settle";
import { levelStairs } from "../geometry/stairs";
import type { FurnitureKind, Id, Level, PlanDocument, RoomType } from "../plan/types";
import { darkRooms } from "./garage";
import type { AgentTool } from "./types";
import { PRIVATE_ROOMS, PRIVATE_WINDOW, windowRooms } from "./windowRooms";

/**
 * What a change to the layout leads to. A wall, a door or a room's use is
 * never the whole of a change: units lose the wall they stood on, a room
 * loses its only door or window. Every tool that changes the layout is
 * wrapped here, so its furniture is put right in the same step, and what
 * furniture can't put right goes back to the model to deal with or to say.
 */

/** Pieces a room is no use without: a change that leaves no space for one is refused. */
const ESSENTIAL: Partial<Record<FurnitureKind, string>> = { toilet: "toilet", kitchen_run: "kitchen units", bed_king: "bed", bed_double: "bed", bed_single: "bed" };
const BEDS: ReadonlySet<FurnitureKind> = new Set(["bed_king", "bed_double", "bed_single"]);

/** The narrowest each kind of room works at, m. */
const NARROWEST: Partial<Record<RoomType, number>> = { living: 2.4, kitchen: 1.8, kitchen_dining: 2.4, dining: 2.1, bedroom: 1.9, primary_bedroom: 2.4, bathroom: 1.4, ensuite: 1.1, wc: 0.8, hall: 0.8, office: 1.6 };
/** Rooms it's usual to reach through a bedroom. */
const PRIVATE_ACCESS: ReadonlySet<RoomType> = new Set(["ensuite", "storage"]);
const nobodyPasses = (t: RoomType) => t === "bedroom" || t === "primary_bedroom" || PRIVATE_ROOMS.has(t);

/** Rooms that can be walked to from the ways onto a floor, not passing through those `closed`. */
function reached(document: PlanDocument, level: Level, closed: (id: Id) => boolean): Set<Id> {
  const doors = new Map(Object.keys(level.rooms).map((id) => [id, roomConnections(level, id).filter((c) => c.kind === "door" && !c.garage)]));
  const queue = [...doors].filter(([, list]) => list.some((c) => c.target.kind !== "room")).map(([id]) => id);
  for (const { plan, role } of levelStairs(document, level.id)) {
    for (const r of role === "start" ? [] : [plan.arrival]) {
      const id = roomAtPoint(level, { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 });
      if (id) queue.push(id);
    }
  }
  const seen = new Set(queue);
  for (let id = queue.shift(); id; id = queue.shift()) {
    if (closed(id)) continue;
    for (const c of doors.get(id) ?? []) {
      if (c.target.kind !== "room" || seen.has(c.target.roomId)) continue;
      seen.add(c.target.roomId);
      queue.push(c.target.roomId);
    }
  }
  return seen;
}

/** Rooms cut off indoors from the main part of a floor: the way to them is out of the house and back in. */
function cutOff(level: Level): Set<Id> {
  const groups: Id[][] = [];
  const seen = new Set<Id>();
  for (const start of Object.keys(level.rooms)) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const id of group) {
      for (const c of roomConnections(level, id)) {
        if (c.kind !== "door" || c.target.kind !== "room" || seen.has(c.target.roomId)) continue;
        seen.add(c.target.roomId);
        group.push(c.target.roomId);
      }
    }
    groups.push(group);
  }
  const main = groups.reduce((a, b) => (b.length > a.length ? b : a), []);
  return new Set(groups.filter((g) => g !== main).flat());
}

/** Whether a room has glass doors to the outside, which light it as a window does. */
const glazedOut = (level: Level, roomId: Id) => roomConnections(level, roomId).some((c) => c.kind === "door" && c.target.kind !== "room" && !c.garage && (level.openings[c.openingId]?.width ?? 0) > GLAZED_DOOR);

/** What's wrong with how a house works, each under a key that stays the same while the fault does. */
export function layoutFaults(document: PlanDocument): Map<string, string> {
  const out = new Map<string, string>();
  const types = new Set<RoomType>();
  for (const level of document.levels) {
    const rooms = Object.values(level.rooms);
    const all = reached(document, level, () => false);
    const properly = reached(document, level, (id) => nobodyPasses(level.rooms[id].type));
    const dark = darkRooms(level);
    const outside = cutOff(level);
    for (const room of rooms) {
      types.add(room.type);
      if (rooms.length > 1 && all.size && !all.has(room.id)) out.set(`${room.id}:way-in`, `${room.name} has no door to the rest of the house.`);
      else if (outside.has(room.id) && room.type !== "garage") out.set(`${room.id}:indoors`, `${room.name} can only be reached by going outside: no door joins it to the main part of the house.`);
      else if (properly.size && !properly.has(room.id) && !PRIVATE_ACCESS.has(room.type) && all.has(room.id)) out.set(`${room.id}:through`, `${room.name} can only be reached through a bedroom or bathroom.`);
      if (dark.has(room.id) && !glazedOut(level, room.id)) out.set(`${room.id}:dark`, `${room.name} has no window.`);
      if (room.type === "ensuite") {
        const off = roomConnections(level, room.id).flatMap((c) => (c.kind === "door" && c.target.kind === "room" ? [level.rooms[c.target.roomId]] : []));
        if (off.length && !off.some((r) => r.type === "bedroom" || r.type === "primary_bedroom")) out.set(`${room.id}:ensuite`, `${room.name} opens off ${off[0].name}, not a bedroom.`);
      }
      const b = roomBounds(level, room.id);
      const narrow = b ? Math.min(b.maxX - b.minX, b.maxY - b.minY) : Infinity;
      if (narrow < (NARROWEST[room.type] ?? 0) - 0.01) out.set(`${room.id}:narrow`, `${room.name} is only ${narrow.toFixed(1)} m wide.`);
    }
    for (const [windowId, roomId] of windowRooms(level)) {
      const w = level.openings[windowId];
      if (w.kind === "window" && PRIVATE_ROOMS.has(level.rooms[roomId].type) && w.width > PRIVATE_WINDOW.max && w.sillHeight < PRIVATE_WINDOW.sillHeight - 0.2) out.set(`${roomId}:${windowId}`, `${level.rooms[roomId].name} has a ${w.width.toFixed(1)} m window anyone can see in through (window id ${windowId}).`);
    }
  }
  if (!types.has("kitchen") && !types.has("kitchen_dining")) out.set("kitchen", "The house has no kitchen now.");
  if (!["bathroom", "ensuite", "wc"].some((t) => types.has(t as RoomType))) out.set("bathroom", "The house has no bathroom now.");
  return out;
}

/** The rooms a change leaves without something they can't do without. */
function lostEssentials(changes: readonly FurnitureChange[], after: PlanDocument): string[] {
  return changes.flatMap((c) => {
    const level = after.levels.find((l) => l.rooms[c.roomId]);
    if (!level) return [];
    const has = (test: (k: FurnitureKind) => boolean) => Object.values(level.furniture).some((f) => test(f.kind) && roomAtPoint(level, f.position) === c.roomId);
    const kind = c.removed.find((k) => ESSENTIAL[k] && !has((other) => (BEDS.has(k) ? BEDS.has(other) : other === k)));
    return kind ? [`${c.room} would have no space for its ${ESSENTIAL[kind]}`] : [];
  });
}

export interface KnockOnRules<T> extends Omit<SettleOptions, "furnitureFrom"> {
  /** For rooms trading places: whose furniture each one gets. */
  furnitureFrom?: (input: T) => ReadonlyMap<Id, Id>;
  /** The user asked for what's lost, as when a bathroom is joined into another room. */
  allowLoss?: boolean;
}

/** A layout tool that finishes the job: furniture put right, and what's still wrong with the house handed back. */
export function withKnockOns<S extends z.ZodType>(tool: AgentTool<S>, rules: KnockOnRules<z.infer<S>> = {}): AgentTool<S> {
  return {
    ...tool,
    run(context, input) {
      const outcome = tool.run(context, input);
      if (!outcome.ok || outcome.kind !== "change" || outcome.document === context.document) return outcome;
      const document = settle(context.document, outcome.document, `${context.idPrefix}k`, rules.furnitureFrom ? { furnitureFrom: rules.furnitureFrom(input) } : {});
      const changes = furnitureChanges(context.document, document);
      const lost = rules.allowLoss ? [] : lostEssentials(changes, document);
      if (lost.length) return { ok: false, code: "no-space-left", message: `Not done: ${lost.join(", and ")}. Try a smaller change, another side or corner, or ask the user whether to go ahead without it.` };
      const before = layoutFaults(context.document);
      const wrong = [...layoutFaults(document)].filter(([key]) => !before.has(key)).map(([, text]) => text);
      const moved = furnitureText(changes);
      return {
        ...outcome,
        document,
        summary: moved ? `${outcome.summary} ${moved}` : outcome.summary,
        ...(wrong.length ? { data: { ...outcome.data, leftToPutRight: wrong } } : {}),
      };
    },
  };
}
