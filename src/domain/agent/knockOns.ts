import type { z } from "zod";
import type { PlanCommand } from "../commands";
import { roomBounds, roomConnections, roomAtPoint } from "../design/analysis";
import { GLAZED_DOOR } from "../exterior/catalog";
import { furnitureChanges, furnitureText, roomsNow, settle, type FurnitureChange, type SettleOptions } from "../furniture/settle";
import { levelStairs } from "../geometry/stairs";
import { floorsOf, isBasement, storeyName } from "../plan/levels";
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
const ESSENTIAL: Partial<Record<FurnitureKind, string>> = { toilet: "toilet", basin: "basin", kitchen_run: "kitchen units", bed_king: "bed", bed_double: "bed", bed_single: "bed" };
const BEDS: ReadonlySet<FurnitureKind> = new Set(["bed_king", "bed_double", "bed_single"]);

/** The narrowest each kind of room works at, m. */
const NARROWEST: Partial<Record<RoomType, number>> = { living: 2.4, kitchen: 1.8, kitchen_dining: 2.4, dining: 2.1, bedroom: 1.9, primary_bedroom: 2.4, bathroom: 1.4, ensuite: 1.1, wc: 0.8, hall: 0.8, office: 1.6 };
/** Rooms it's usual to reach through a bedroom. */
const PRIVATE_ACCESS: ReadonlySet<RoomType> = new Set(["ensuite", "storage", "dressing", "pantry", "wine_cellar"]);
const nobodyPasses = (t: RoomType) => t === "bedroom" || t === "primary_bedroom" || PRIVATE_ROOMS.has(t);

/** Rooms that can be walked to from the ways onto a floor, not passing through those `closed`. */
function reached(document: PlanDocument, level: Level, closed: (id: Id) => boolean): Set<Id> {
  const doors = new Map(Object.keys(level.rooms).map((id) => [id, roomConnections(level, id).filter((c) => c.kind === "door" && !c.garage)]));
  const queue = [...doors].filter(([, list]) => list.some((c) => c.target.kind !== "room")).map(([id]) => id);
  for (const { plan, role } of levelStairs(document, level.id)) {
    for (const r of role === "start" ? (isBasement(document, level.id) ? [plan.departure] : []) : [plan.arrival]) {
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

/** What's wrong with the ways in and out of a house, each under its key: doors that open onto a drop, porches and balconies with no door, no front door, no way upstairs. */
function doorFaults(document: PlanDocument): Map<string, string> {
  const out = new Map<string, string>();
  for (const [index, level] of document.levels.entries()) {
    const doors = Object.values(level.openings).filter((o) => o.kind === "door" && level.walls[o.wallId]?.role === "external");
    const elements = Object.values(level.elements ?? {});
    const meets = (e: { wallId: Id; offset: number; width: number }, o: { wallId: Id; offset: number; width: number }) => e.wallId === o.wallId && e.offset < o.offset + o.width && o.offset < e.offset + e.width;
    for (const e of elements) {
      if (e.kind === "porch" && !doors.some((d) => meets(e, d))) out.set(`${e.id}:door`, "The porch has no door under it.");
      if (e.kind === "balcony" && !doors.some((d) => meets(e, d))) out.set(`${e.id}:door`, "The balcony has no door onto it.");
    }
    if (index === 0) {
      if (Object.keys(level.rooms).length > 1 && !doors.some((d) => d.kind === "door" && !d.garage)) out.set("front-door", "The house has no door to the outside.");
      continue;
    }
    for (const d of doors) if (!elements.some((e) => e.kind === "balcony" && meets(e, d))) out.set(`${d.id}:drop`, `A door on the ${storeyName(index).toLowerCase()} opens onto a drop, with no balcony outside it.`);
    if (!levelStairs(document, level.id).some((s) => s.role !== "start")) out.set(`${level.id}:stairs`, `No stairs go up to the ${storeyName(index).toLowerCase()}.`);
  }
  return out;
}

/** What's wrong with how a house works, each under a key that stays the same while the fault does. */
export function layoutFaults(document: PlanDocument): Map<string, string> {
  const out = doorFaults(document);
  const types = new Set<RoomType>();
  for (const level of floorsOf(document)) {
    const below = isBasement(document, level.id);
    const rooms = Object.values(level.rooms);
    const all = reached(document, level, () => false);
    const properly = reached(document, level, (id) => nobodyPasses(level.rooms[id].type));
    const dark = below ? new Set<Id>() : darkRooms(level);
    const outside = below ? new Set<Id>() : cutOff(level);
    for (const room of rooms) {
      types.add(room.type);
      // A garage does without a door into the house: its own is the way in.
      if (rooms.length > 1 && all.size && !all.has(room.id) && room.type !== "garage") out.set(`${room.id}:way-in`, `${room.name} has no door to the rest of the house.`);
      else if (all.has(room.id) && outside.has(room.id) && room.type !== "garage") out.set(`${room.id}:indoors`, `${room.name} can only be reached by going outside: no door joins it to the main part of the house.`);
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
    const level = floorsOf(after).find((l) => l.rooms[c.roomId]);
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

/** The most faults worth interrupting someone's own edit for. */
const TOLD = 2;

/** Rooms that became part of others, when an edit joined more than the two either side of a wall: easy to miss, as one long wall can divide several. */
function joinedText(before: PlanDocument, after: PlanDocument): string {
  const out: string[] = [];
  for (const old of floorsOf(before)) {
    const level = floorsOf(after).find((l) => l.id === old.id);
    if (!level || level.rooms === old.rooms) continue;
    const into = new Map<Id, string[]>();
    for (const [from, to] of roomsNow(old, level)) if (!level.rooms[from]) into.set(to, [...(into.get(to) ?? []), old.rooms[from].name]);
    for (const [to, names] of into) if (names.length > 1) out.push(`${names.slice(0, -1).join(", ")} and ${names.at(-1)} are now part of ${level.rooms[to].name}.`);
  }
  return out.join(" ");
}

/**
 * An edit made by hand, with the furniture it displaced put right, and what
 * to tell the person about it: what moved, and what the edit left wrong with
 * the house. Nothing is refused: they can see the plan, and may be part-way
 * through. Rooms the edit made, or that have no use yet, aren't judged.
 */
export function tidyByHand(before: PlanDocument, after: PlanDocument, idPrefix: string): { document: PlanDocument; note: string } {
  const document = settle(before, after, idPrefix, { byHand: true });
  const moved = furnitureText(furnitureChanges(after, document));
  const known = layoutFaults(before);
  const settled = new Set(floorsOf(before).flatMap((l) => Object.values(l.rooms).filter((r) => r.type !== "unspecified").map((r) => r.id)));
  const rooms = new Set(floorsOf(document).flatMap((l) => Object.keys(l.rooms)));
  const wrong = [...layoutFaults(document)].filter(([key]) => {
    const about = key.slice(0, key.lastIndexOf(":"));
    return !known.has(key) && (!rooms.has(about) || settled.has(about));
  });
  const told = wrong.slice(0, TOLD).map(([, text]) => text);
  return { document, note: [joinedText(before, after), moved, ...told, ...(wrong.length > TOLD ? [`${wrong.length - TOLD} more to check.`] : [])].filter(Boolean).join(" ") };
}

/** Edits that can leave furniture standing badly, or a room without a door or window. */
const LAYOUT_EDITS: ReadonlySet<PlanCommand["type"]> = new Set<PlanCommand["type"]>([
  "resizeFootprint", "moveOutlineEdge", "addWall", "moveWall", "moveWallEndpoint", "recessWall", "openWall", "updateWall", "deleteWall",
  "addOpening", "updateOpening", "deleteOpening", "addExtension", "updateExtension", "deleteExtension", "deleteStairs",
]);
export const changesLayout = (command: PlanCommand): boolean => LAYOUT_EDITS.has(command.type) || (command.type === "updateRoom" && command.changes.type !== undefined);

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
