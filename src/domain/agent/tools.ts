import { z } from "zod";
import { applyCommand, validateDocument, type PlanCommand } from "../commands";
import { compareRoom, neighbourAcross, roomAtPoint, roomBounds, roomConnections, roomRegion, roomResizeCommand, roomWalls, type RoomWall } from "../design/analysis";
import { addFilledFloor, filledText, fillTopFloor, isBareFloor, type FilledFloor } from "../design/fillFloor";
import { addFilledBasement, BASEMENT_ROOM_NAME, BASEMENT_ROOMS, basementText } from "../design/basement";
import { movedStairsText, moveStairsToHall } from "../design/moveStairs";
import { ROOM_GOAL_LABEL, ROOM_GOALS, SUPPORTED_ROOM_GOALS, type RoomGoal } from "../design/intent";
import { planRoomChange } from "../design/roomPlanner";
import { canFurnish, furnishRoom } from "../furniture/furnish";
import { furnitureIssues } from "../furniture/issues";
import { deriveLevelGeometry, openingHostIntervals } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import { levelKeepOut } from "../geometry/stairs";
import { axialParam, pointAtParam } from "../geometry/walls";
import { DEFAULT_HOUSE, DOOR_PRESET, WINDOW_PRESET } from "../plan/defaults";
import { floorsOf, isBasement, levelById, levelIndex, levelOf, levelView, spliceLevel, storeyName } from "../plan/levels";
import { isGeneratedRoomName, suggestRoomName } from "../plan/rooms";
import { WINDOW_SHAPES } from "../exterior/catalog";
import { ROOM_TYPES } from "../plan/schema";
import type { Id, Level, Opening, PlanDocument, Point2, Room, RoomType } from "../plan/types";
import type { HouseBrief } from "../brief/schema";
import { briefForChange, picksOfHouse } from "./houseRooms";
import { isFrontDoor } from "./frontDoor";
import { layoutFaults, withKnockOns } from "./knockOns";
import { roomsBeside, sectionBetween } from "./sharedWall";
import type { AgentTool, ToolContext, ToolOutcome } from "./types";
import { PRIVATE_ROOMS, PRIVATE_WINDOW } from "./windowRooms";

/**
 * The built-in tools: room edits, doors and windows, and floors. Each one
 * goes through the domain's own commands and planners (see types.ts), and
 * says in plain words what it did or why it couldn't.
 */

const PARTITION = DEFAULT_HOUSE.internalThickness;
const SIDES = ["north", "south", "east", "west"] as const;
type Side = (typeof SIDES)[number];

const sideSchema = z.enum(SIDES).describe("A side of the room as drawn on the plan: north is the top, south the bottom, east the right, west the left.");
const roomIdSchema = z.string().min(1).describe("A room id exactly as it appears in the plan summary.");

const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const lower = (s: string) => s.toLowerCase();
const m = (v: number) => v.toFixed(1);

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}

function roomOf(document: PlanDocument, roomId: Id): { level: Level; room: Room } | ToolOutcome {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  if (!level || !room) return fail("not-found", `There is no room with id "${roomId}". Use an id from the plan summary.`);
  return { level, room };
}
const isFailure = (r: { level: Level; room: Room } | ToolOutcome): r is ToolOutcome => "ok" in r;

/** Runs commands in order on a copy; the first failure stops and reports. */
function runAll(document: PlanDocument, commands: PlanCommand[], prefix: string): { ok: true; document: PlanDocument } | ToolOutcome {
  let current = document;
  for (const [i, command] of commands.entries()) {
    const result = applyCommand(current, command.idPrefix ? command : { ...command, idPrefix: `${prefix}c${i}-` });
    if (!result.ok) return fail(result.issues[0]?.code ?? "invalid", result.issues.map((issue) => issue.message).join(" "));
    current = result.document;
  }
  return { ok: true, document: current };
}
const failed = (r: { ok: true; document: PlanDocument } | ToolOutcome): r is ToolOutcome => !r.ok;

const levelOfRoom = (document: PlanDocument, roomId: Id): Level => levelOf(document, roomId)!;

function dimensions(level: Level, roomId: Id): string {
  const b = roomBounds(level, roomId);
  return b ? `${m(b.maxX - b.minX)} × ${m(b.maxY - b.minY)} m` : "unknown size";
}

/** Offsets along a wall where something of `width` fits between corners and existing openings, widest first. */
function freeStretches(level: Level, wallId: Id, lo: number, hi: number, width: number): Array<[number, number]> {
  const geometry = deriveLevelGeometry(level);
  const taken = Object.values(level.openings)
    .filter((o) => o.wallId === wallId)
    .map((o) => [o.offset - 0.05, o.offset + o.width + 0.05] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of openingHostIntervals(geometry, wallId)) {
    let cursor = Math.max(a, lo);
    const end = Math.min(b, hi);
    for (const [t0, t1] of taken) {
      if (t1 <= cursor || t0 >= end) continue;
      if (t0 - cursor >= width + 0.1) out.push([cursor, t0]);
      cursor = Math.max(cursor, t1);
    }
    if (end - cursor >= width + 0.1) out.push([cursor, end]);
  }
  return out.sort((x, y) => y[1] - y[0] - (x[1] - x[0]));
}

/** Where an opening of `width` goes on part of a wall, centred in the widest free stretch; swings toward `toward`. */
export function placeOpening(level: Level, wallId: Id, from: number, to: number, width: number, toward: Point2 | null) {
  const axis = deriveLevelGeometry(level).axes.get(wallId);
  if (!axis) return null;
  const at = (c: number): Point2 => (axis.orientation === "horizontal" ? { x: c, y: axis.line } : { x: axis.line, y: c });
  const [a, b] = [axialParam(axis, at(from)), axialParam(axis, at(to))].sort((p, q) => p - q);
  const stretch = freeStretches(level, wallId, a, b, width)[0];
  if (!stretch) return null;
  const offset = roundToPrecision((stretch[0] + stretch[1]) / 2 - width / 2);
  const centre = pointAtParam(axis, offset + width / 2);
  const swingSide = toward && (toward.x - centre.x) * axis.normal.x + (toward.y - centre.y) * axis.normal.y > 0 ? ("left" as const) : ("right" as const);
  return { offset, swingSide, stretch };
}

/**
 * Where a door goes on part of a wall so it opens into the least furniture:
 * the middle of the widest stretch when that's clear, else further along or
 * opening the other way.
 */
function placeDoor(document: PlanDocument, level: Level, id: Id, wallId: Id, from: number, to: number, width: number, toward: Point2 | null, open = false): Opening | null {
  const first = placeOpening(level, wallId, from, to, width, toward);
  if (!first) return null;
  const axis = deriveLevelGeometry(level).axes.get(wallId)!;
  const at = (c: number): Point2 => (axis.orientation === "horizontal" ? { x: c, y: axis.line } : { x: axis.line, y: c });
  const [a, b] = [axialParam(axis, at(from)), axialParam(axis, at(to))].sort((p, q) => p - q);
  const offsets = freeStretches(level, wallId, a, b, width).flatMap(([lo, hi]) => {
    const steps = Math.max(1, Math.floor((hi - lo - width - 0.1) / 0.3));
    return Array.from({ length: steps + 1 }, (_, i) => roundToPrecision(lo + 0.05 + ((hi - lo - width - 0.1) * i) / steps));
  });
  offsets.sort((p, q) => Math.abs(p - first.offset) - Math.abs(q - first.offset));
  const keepOut = levelKeepOut(document, level.id);
  const standing = furnitureIssues(level, keepOut);
  let best: { door: Opening; inTheWay: number } | null = null;
  for (const offset of [first.offset, ...offsets]) {
    for (const swingSide of [first.swingSide, first.swingSide === "left" ? "right" : "left"] as const) {
      const door: Opening = { id, wallId, kind: "door", offset, width, height: DOOR_PRESET.height, hinge: "start", swingSide, ...(open ? { open } : {}) };
      const displaced = [...furnitureIssues({ ...level, openings: { ...level.openings, [id]: door } }, keepOut).keys()].filter((f) => !standing.has(f));
      const inTheWay = displaced.reduce((sum, f) => sum + 1 + level.furniture[f].width * level.furniture[f].depth, 0);
      if (!best || inTheWay < best.inTheWay) best = { door, inTheWay };
      if (!inTheWay) return door;
    }
  }
  return best!.door;
}

type Giving = "nothing" | "windows" | "doors";

/**
 * Where a window goes on a wall when what's there may give way: the openings
 * it takes the place of, and the door put back at the end of it. A front door
 * or a garage door never gives way, and nor does a door with nowhere to go.
 */
function placeInstead(level: Level, wall: RoomWall, width: number, giving: Giving): { offset: number; removed: Opening[]; moved?: Opening } | null {
  const axis = deriveLevelGeometry(level).axes.get(wall.wallId);
  if (!axis) return null;
  const at = (c: number): Point2 => (axis.orientation === "horizontal" ? { x: c, y: axis.line } : { x: axis.line, y: c });
  const [lo, hi] = [axialParam(axis, at(wall.from)), axialParam(axis, at(wall.to))].sort((p, q) => p - q);
  const here = Object.values(level.openings).filter((o) => o.wallId === wall.wallId && o.offset + o.width > lo && o.offset < hi);
  const windows = giving === "nothing" ? [] : here.filter((o) => o.kind === "window");
  const doors = giving === "doors" ? here.filter((o) => o.kind === "door" && !o.garage && !isFrontDoor(level, o)) : [];
  // Two doors to keep along with the glass is more than this works out.
  if (giving === "doors" && doors.length !== 1) return null;
  const without = (gone: Opening[], more: Opening[] = []): Level => ({ ...level, openings: Object.fromEntries([...Object.values(level.openings).filter((o) => !gone.includes(o)), ...more].map((o) => [o.id, o])) });
  const clear = (offset: number) => windows.filter((o) => o.offset < offset + width + 0.05 && o.offset + o.width > offset - 0.05);
  const [door] = doors;
  if (!door) {
    const spot = placeOpening(without(windows), wall.wallId, wall.from, wall.to, width, null);
    return spot && { offset: spot.offset, removed: clear(spot.offset) };
  }
  const ends = [lo, hi - door.width].map((o) => o + (o === lo ? 0.1 : -0.1)).sort((p, q) => Math.abs(p - door.offset) - Math.abs(q - door.offset));
  for (const end of ends) {
    const moved: Opening = { ...door, offset: roundToPrecision(end) };
    const bare = without([...windows, door]);
    if (!freeStretches(bare, wall.wallId, moved.offset - 0.06, moved.offset + door.width + 0.06, door.width).length) continue;
    const spot = placeOpening(without([...windows, door], [moved]), wall.wallId, wall.from, wall.to, width, null);
    if (!spot) continue;
    const inDoor = windows.filter((o) => o.offset < moved.offset + door.width + 0.05 && o.offset + o.width > moved.offset - 0.05);
    return { offset: spot.offset, removed: [...new Set([door, ...clear(spot.offset), ...inDoor])], moved };
  }
  return null;
}

/** The stretch of `wall` that has room `otherId` on its far side. */
function sharedStretch(level: Level, wall: RoomWall, otherId: Id): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let c = wall.from + 0.05; c < wall.to; c += 0.1) {
    if (neighbourAcross(level, wall, c) === otherId) {
      lo = Math.min(lo, c);
      hi = Math.max(hi, c);
    }
  }
  return hi > lo ? [lo, hi] : null;
}

const SUPPORTED_GOALS = ROOM_GOALS.filter((g) => SUPPORTED_ROOM_GOALS.has(g)) as unknown as [RoomGoal, ...RoomGoal[]];

const renameRoom = tool({
  name: "rename_room",
  description: "Rename a room. Does not change what the room is used for; use set_room_type for that.",
  input: z.object({ roomId: roomIdSchema, name: z.string().trim().min(1).max(80) }),
  run({ document, idPrefix }, { roomId, name }) {
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    const result = runAll(document, [{ type: "updateRoom", roomId, changes: { name } }], idPrefix);
    if (failed(result)) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Renamed "${found.room.name}" to "${name}".`, roomIds: [roomId] };
  },
});

/** A room's use with its article: "an office". */
const aType = (type: RoomType) => `${/^[aeiou]/.test(type) ? "an" : "a"} ${type.replace(/_/g, " ")}`;

const setRoomType = tool({
  name: "set_room_type",
  description: "Change what a room is used for (for example a study becomes a bedroom). Keeps its walls, doors and windows. A plain name such as \"Bedroom 2\" changes to suit the new use; one the user chose stays unless you pass another.",
  input: z.object({ roomId: roomIdSchema, type: z.enum(ROOM_TYPES), name: z.string().trim().min(1).max(80).optional() }),
  run({ document, idPrefix }, { roomId, type, name }) {
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    if (type === found.room.type && !name) return fail("no-change", `${found.room.name} is already ${aType(type)}.`);
    // An office still called "Bedroom 2" reads as a mistake. Names are unique over the whole house.
    const everyRoom = { ...found.level, rooms: Object.assign({}, ...floorsOf(document).map((l) => l.rooms)) } as Level;
    const called = name ?? (type !== found.room.type && isGeneratedRoomName(found.room.name, found.room.type) ? suggestRoomName(everyRoom, roomId, type) : found.room.name);
    const result = runAll(document, [{ type: "updateRoom", roomId, changes: { type, name: called } }], idPrefix);
    if (failed(result)) return result;
    return { ok: true, kind: "change", document: result.document, summary: called === found.room.name ? `${called} is now ${aType(type)}.` : `${found.room.name} is now ${aType(type)}, called "${called}".`, roomIds: [roomId] };
  },
});

const swapRooms = tool({
  name: "swap_rooms",
  description:
    "Swap what two rooms are used for and what they are called, so each takes the other's purpose. The walls stay where they are, so the rooms keep their own sizes and positions: a large bedroom swapped with a small study leaves a small bedroom and a large study. Use it for requests like 'swap bedroom 2 and the study'.",
  input: z.object({ roomA: roomIdSchema, roomB: roomIdSchema }),
  run({ document, idPrefix }, { roomA, roomB }) {
    if (roomA === roomB) return fail("invalid", "Those are the same room.");
    const a = roomOf(document, roomA);
    if (isFailure(a)) return a;
    const b = roomOf(document, roomB);
    if (isFailure(b)) return b;
    const result = runAll(
      document,
      [
        { type: "updateRoom", roomId: roomA, changes: { name: b.room.name, type: b.room.type } },
        { type: "updateRoom", roomId: roomB, changes: { name: a.room.name, type: a.room.type } },
      ],
      idPrefix,
    );
    if (failed(result)) return result;
    return {
      ok: true,
      kind: "change",
      document: result.document,
      summary: `Swapped "${a.room.name}" (${dimensions(a.level, roomA)}) and "${b.room.name}" (${dimensions(b.level, roomB)}); each room kept its position and size.`,
      roomIds: [roomA, roomB],
    };
  },
});

/** The plan with one side of a room moved, or why that would break something. */
function resized(document: PlanDocument, roomId: Id, command: PlanCommand, size: number, prefix: string) {
  const was = levelOfRoom(document, roomId);
  const result = runAll(document, [{ ...command, openingsGiveWay: true } as PlanCommand], prefix);
  if (failed(result)) {
    const { code, message } = result as Extract<ToolOutcome, { ok: false }>;
    return code.startsWith("opening-") ? fail(code, `At ${size.toFixed(2)} m there'd be no wall left for a door or window beside the one that moves.`) : fail(code, message);
  }
  const now = levelById(result.document, was.id)!;
  if (Object.keys(was.rooms).some((id) => !now.rooms[id]) || Object.keys(now.rooms).length !== Object.keys(was.rooms).length) return fail("too-far", `${size.toFixed(2)} m would take the wall past the rooms next door, swallowing one or leaving a gap.`);
  return result;
}

/** Rooms, other than the one asked about, that a change made a different size, in words; shrinking ones first. */
function othersResized(before: Level, after: Level, roomId: Id): string {
  const area = (level: Level, id: Id) => roomRegion(level, id)?.clearArea ?? 0;
  const changed = Object.values(after.rooms)
    .filter((r) => r.id !== roomId && before.rooms[r.id] && Math.abs(area(after, r.id) - area(before, r.id)) > 0.2)
    .sort((a, b) => area(after, a.id) - area(before, a.id) - (area(after, b.id) - area(before, b.id)));
  const text = (list: Room[]) => list.map((r) => `${r.name} is now ${dimensions(after, r.id)} (was ${dimensions(before, r.id)})`).join("; ");
  const smaller = changed.filter((r) => area(after, r.id) < area(before, r.id));
  const larger = changed.filter((r) => !smaller.includes(r));
  return [smaller.length ? ` To make space: ${text(smaller)}.` : "", larger.length ? ` Also larger or moved with the wall: ${text(larger)}.` : ""].join("");
}

/** Outside doors a change slid along their wall. */
function doorsSlid(before: Level, after: Level): string {
  const at = (level: Level, id: Id) => {
    const o = level.openings[id];
    const axis = o && deriveLevelGeometry(level).axes.get(o.wallId);
    return axis ? pointAtParam(axis, o.offset + o.width / 2) : null;
  };
  const slid = Object.values(after.openings).filter((o) => {
    if (o.kind !== "door" || after.walls[o.wallId]?.role !== "external") return false;
    const [p, q] = [at(before, o.id), at(after, o.id)];
    return p && q && Math.hypot(p.x - q.x, p.y - q.y) > 0.05;
  });
  return slid.length ? ` ${slid.length === 1 ? "An outside door" : `${slid.length} outside doors`} slid along to make way.` : "";
}

const resizeRoom = tool({
  name: "resize_room",
  description:
    "Set a room's clear width (east-west) and/or depth (north-south) in metres by moving one of its internal walls; the rooms on the other side give or take the difference, and the result says which rooms shrank: tell the user. Fails when the side is an outside wall or no single wall runs along it. For vague requests ('bigger') prefer improve_room.",
  input: z.object({ roomId: roomIdSchema, widthM: z.number().min(0.8).max(20).optional(), depthM: z.number().min(0.8).max(20).optional() }),
  run({ document, idPrefix }, { roomId, widthM, depthM }) {
    if (widthM === undefined && depthM === undefined) return fail("invalid", "Give widthM, depthM or both.");
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    const before = dimensions(found.level, roomId);
    let current = document;
    for (const [dimension, size] of [["width", widthM], ["depth", depthM]] as const) {
      if (size === undefined) continue;
      const command = roomResizeCommand(levelOfRoom(current, roomId), roomId, dimension, size);
      if (command === null) continue;
      if (typeof command === "string") return fail("cannot-resize", command);
      const result = resized(current, roomId, command, size, `${idPrefix}${dimension}-`);
      if (failed(result)) {
        // Say how far it could go, so the next try isn't a guess.
        const b = roomBounds(levelOfRoom(current, roomId), roomId)!;
        const now = dimension === "width" ? b.maxX - b.minX : b.maxY - b.minY;
        const works = [0.75, 0.5, 0.25]
          .map((share) => roundToPrecision(now + (size - now) * share))
          .find((s) => {
            const less = roomResizeCommand(levelOfRoom(current, roomId), roomId, dimension, s);
            return less && typeof less !== "string" && resized(current, roomId, less, s, `${idPrefix}t`).ok;
          });
        const reason = result as Extract<ToolOutcome, { ok: false }>;
        return fail(reason.code, `${reason.message} ${works ? `${works.toFixed(2)} m would work.` : "Even a quarter of that change doesn't work here."}`);
      }
      current = result.document;
    }
    if (current === document) return fail("no-change", `${found.room.name} is already ${before}.`);
    const after = levelOfRoom(current, roomId);
    return { ok: true, kind: "change", document: current, summary: `${found.room.name} is now ${dimensions(after, roomId)} (was ${before}).${othersResized(found.level, after, roomId)}${doorsSlid(found.level, after)}`, roomIds: [roomId] };
  },
});

const improveRoom = tool({
  name: "improve_room",
  description: `Redesign one room towards a goal using the room planner, which also adjusts neighbouring rooms where needed. Goals: ${SUPPORTED_GOALS.map((g) => `${g} (${ROOM_GOAL_LABEL[g]})`).join(", ")}. Use make_larger / make_smaller for 'bigger' / 'smaller'; add_ensuite works on a bedroom. Fails with the planner's reason when the goal can't be met.`,
  input: z.object({ roomId: roomIdSchema, goal: z.enum(SUPPORTED_GOALS) }),
  run({ document, brief, idPrefix }, { roomId, goal }) {
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    const { level, room } = found;
    const upstairs = levelIndex(document, level.id) > 0;
    if (isBasement(document, level.id) && (goal === "increase_garden_connection" || goal === "more_natural_light")) return fail("unsupported", "A basement has no outside walls above ground for doors or windows.");
    if (upstairs && goal === "increase_garden_connection") return fail("unsupported", "Rooms upstairs can't open onto the garden.");
    const result = planRoomChange({ intent: { action: "redesign_room", roomId, goals: [goal] }, source: floorsOf(document).length === 1 ? document : levelView(document, level.id), brief, idPrefix });
    const candidates = result.candidates
      .map((c) => ({ ...c, document: floorsOf(document).length === 1 ? c.document : spliceLevel(document, level.id, c.document) }))
      .filter((c) => validateDocument(c.document).length === 0);
    const best = candidates[0];
    if (!best) {
      const reason = result.issues[0]?.message ?? (result.candidates.length ? "Those changes would run into the stairs or the floors around them." : `I couldn't find a way to do that for ${lower(room.name)}.`);
      return fail("no-option", goal === "make_larger" ? `${reason} ${couldJoin(document, roomId)}` : reason);
    }
    const changedIds = best.changedRoomIds?.length ? best.changedRoomIds : [roomId];
    const after = levelOf(best.document, roomId) ?? level;
    const lines = compareRoom(level, after, roomId).map((c) => c.text);
    return { ok: true, kind: "change", document: best.document, summary: `${best.title ?? ROOM_GOAL_LABEL[goal]}: ${best.summary}${lines.length ? ` (${lines.join("; ")})` : ""}`, roomIds: changedIds };
  },
});

const CORNERS = ["north_east", "north_west", "south_east", "south_west"] as const;

interface RoomInCorner {
  fromRoomId: Id;
  corner: (typeof CORNERS)[number];
  widthM: number;
  depthM: number;
  type: RoomType;
  name?: string;
}

/** The least a small room can be and still work, the short way and the long way, clear, m. */
const LEAST_ROOM: Partial<Record<RoomType, [number, number]>> = { wc: [0.85, 1.4], ensuite: [1.2, 2], bathroom: [1.5, 2], storage: [0.8, 0.8], utility: [1.4, 1.6] };

/** The sizes to try for a new room: as asked, turned the other way, then smaller by steps, where its use allows. */
function sizesFor(type: RoomType, a: number, b: number): Array<[number, number]> {
  const [short, long] = LEAST_ROOM[type] ?? [Infinity, Infinity];
  const out: Array<[number, number]> = [];
  for (const share of [1, 0.9, 0.8]) {
    for (const [w, d] of [[a, b], [b, a]]) {
      const size: [number, number] = [roundToPrecision(w * share), roundToPrecision(d * share)];
      if (share < 1 && (Math.min(...size) < short || Math.max(...size) < long)) continue;
      if (!out.some(([p, q]) => p === size[0] && q === size[1])) out.push(size);
    }
  }
  return out;
}

const addRoom = tool({
  name: "add_room",
  description:
    "Add a new small room by partitioning a corner off an existing rectangular room (a downstairs toilet from a hall, a study from a bedroom). Gives the new room a door from the room it came out of, which keeps the rest. Leave corner out unless the user says where, and it finds one clear of doors and windows. It may turn the room round or make it a little smaller to fit; the result gives its size. The new room has no window; add one with add_window if it has an outside wall. Fails when no corner works; then try another room.",
  input: z.object({
    fromRoomId: roomIdSchema.describe("The room to take the space from."),
    corner: z.enum(CORNERS).optional().describe("Which corner of that room, as drawn on the plan. Only when the user says."),
    widthM: z.number().min(0.8).max(6).describe("Clear width of the new room, east-west, in metres. A toilet is about 0.9 to 1.2."),
    depthM: z.number().min(0.8).max(6).describe("Clear depth of the new room, north-south, in metres. A toilet is about 1.5 to 2."),
    type: z.enum(ROOM_TYPES),
    name: z.string().trim().min(1).max(80).optional(),
  }),
  run(context, { corner, widthM, depthM, ...rest }) {
    const found = roomOf(context.document, rest.fromRoomId);
    if (isFailure(found)) return found;
    let first: ToolOutcome | null = null;
    for (const [w, d] of sizesFor(rest.type, widthM, depthM)) {
      // Of the corners that work at this size, the one that leaves the house best: each room still reached and lit.
      const made = (corner ? [corner] : CORNERS).map((c) => partitionOff(context, { ...rest, corner: c, widthM: w, depthM: d }));
      first ??= made.find((o) => !o.ok) ?? null;
      const works = made.flatMap((o) => (o.ok && o.kind === "change" ? [{ o, faults: layoutFaults(o.document).size }] : []));
      if (works.length) return works.reduce((best, x) => (x.faults < best.faults ? x : best)).o;
    }
    if (!corner) return fail("no-corner", `No corner of ${lower(found.room.name)} has space for it clear of doors and windows. Try another room, or a smaller size.`);
    const others = CORNERS.filter((c) => c !== corner && partitionOff(context, { ...rest, corner: c, widthM, depthM }).ok).map((c) => c.replace("_", "-"));
    if (!first || first.ok) return fail("no-corner", "That corner doesn't work.");
    return { ...first, message: `${first.message.replace(/ Try another corner( or size)?\.$/, "")} ${others.length ? `The ${others.join(" or ")} corner would work.` : "No other corner of that room works either; try another room or a smaller size."}` };
  },
});

/** Partitions one corner off a rectangular room, at exactly the size given. */
function partitionOff({ document, idPrefix }: ToolContext, { fromRoomId, corner, widthM: a, depthM: b, type, name }: RoomInCorner): ToolOutcome {
  const found = roomOf(document, fromRoomId);
  if (isFailure(found)) return found;
  const { level, room } = found;
  const region = roomRegion(level, fromRoomId);
  const rect = roomBounds(level, fromRoomId);
  if (!region || !rect) return fail("not-found", "That room isn't on the plan.");
  const width = rect.maxX - rect.minX;
  const depth = rect.maxY - rect.minY;
  if (region.clearArea < width * depth * 0.97) return fail("not-rectangular", `${room.name} isn't a plain rectangle, so I can't partition a corner off it.`);
  const [ns, ew] = corner.split("_") as [Side, Side];
  const cornerX = ew === "east" ? rect.maxX : rect.minX;
  const cornerY = ns === "north" ? rect.maxY : rect.minY;
  const sx = ew === "east" ? -1 : 1;
  const sy = ns === "north" ? -1 : 1;
  if (width - a - PARTITION < 1 && depth - b - PARTITION < 1) return fail("too-big", `${room.name} is ${m(width)} × ${m(depth)} m; a ${m(a)} × ${m(b)} m room would leave too little of it.`);
  if (region.clearArea - (a + PARTITION) * (b + PARTITION) < region.clearArea * 0.35) return fail("too-big", `A ${m(a)} × ${m(b)} m room would take too much of ${lower(room.name)} (${m(region.clearArea)} m²).`);
  const xv = roundToPrecision(cornerX + sx * (a + PARTITION / 2));
  const yh = roundToPrecision(cornerY + sy * (b + PARTITION / 2));
  const walls = roomWalls(level, fromRoomId);
  const across = walls.find((w) => w.side === ns && w.from <= Math.min(xv, cornerX) + 0.01 && w.to >= Math.max(xv, cornerX) - 0.01);
  const down = walls.find((w) => w.side === ew && w.from <= Math.min(yh, cornerY) + 0.01 && w.to >= Math.max(yh, cornerY) - 0.01);
  if (!across || !down) return fail("no-corner", `That corner of ${lower(room.name)} isn't bounded by one straight wall on each side. Try another corner.`);
  const axes = deriveLevelGeometry(level).axes;
  const inSpan = (wall: RoomWall, lo: number, hi: number) =>
    Object.values(level.openings).some((o) => {
      if (o.wallId !== wall.wallId) return false;
      const axis = axes.get(wall.wallId)!;
      const at = (c: number): Point2 => (axis.orientation === "horizontal" ? { x: c, y: axis.line } : { x: axis.line, y: c });
      const [p, q] = [axialParam(axis, at(lo)), axialParam(axis, at(hi))].sort((x, y) => x - y);
      return o.offset < q && o.offset + o.width > p;
    });
  if (inSpan(across, Math.min(xv, cornerX), Math.max(xv, cornerX)) || inSpan(down, Math.min(yh, cornerY), Math.max(yh, cornerY))) {
    return fail("opening-in-the-way", `A door or window of ${lower(room.name)} is in the way in that corner. Try another corner.`);
  }
  const yWall = axes.get(across.wallId)!.line;
  const xWall = axes.get(down.wallId)!.line;
  const tag = `${idPrefix}p`;
  const built = runAll(
    document,
    [
      { type: "addWall", start: { x: xv, y: yWall }, end: { x: xv, y: yh }, thickness: PARTITION, idPrefix: `${tag}a`, levelId: level.id },
      { type: "addWall", start: { x: xv, y: yh }, end: { x: xWall, y: yh }, thickness: PARTITION, idPrefix: `${tag}b`, levelId: level.id },
    ],
    idPrefix,
  );
  if (failed(built)) return built;
  const nextLevel = levelById(built.document, level.id)!;
  const newId = roomAtPoint(nextLevel, { x: cornerX + sx * (a / 2), y: cornerY + sy * (b / 2) });
  // A point in what's left of the room: past the new one the way there's more of it.
  const [pastX, pastY] = [width - a - PARTITION, depth - b - PARTITION];
  const hostId = roomAtPoint(nextLevel, pastX >= pastY ? { x: cornerX + sx * (width - pastX / 2), y: cornerY + sy * (b / 2) } : { x: cornerX + sx * (a / 2), y: cornerY + sy * (depth - pastY / 2) });
  if (!newId || !hostId || newId === hostId || Object.keys(nextLevel.rooms).length !== Object.keys(level.rooms).length + 1 || (hostId !== fromRoomId && newId !== fromRoomId)) return fail("no-room", `The partition wouldn't make one separate room of that corner of ${lower(room.name)}.`);
  const geometry = deriveLevelGeometry(nextLevel);
  const partitions = [...geometry.axes.values()].filter((axis) => axis.wallId.startsWith(`${tag}a`) || axis.wallId.startsWith(`${tag}b`));
  const hostSeed = nextLevel.rooms[hostId]?.seed ?? null;
  const everyRoom = { ...nextLevel, rooms: Object.assign({}, ...floorsOf(built.document).map((l) => l.rooms)) } as Level;
  const finalName = name ?? suggestRoomName(everyRoom, newId, type);
  // The door goes where it leaves space for what the room is for: a WC with its door in the middle has none for a toilet.
  const typed: Level = { ...nextLevel, rooms: { ...nextLevel.rooms, [newId]: { ...nextLevel.rooms[newId], type } } };
  const doors = [...partitions]
    .sort((p, q) => q.length - p.length)
    .flatMap((axis) => {
      const middle = placeOpening(nextLevel, axis.wallId, axis.min, axis.max, 0.8, hostSeed);
      if (!middle) return [];
      const [lo, hi] = middle.stretch;
      return [middle.offset, lo + 0.05, hi - 0.85].map((offset): Opening => ({ id: `${idPrefix}door`, wallId: axis.wallId, kind: "door", offset: roundToPrecision(offset), width: 0.8, height: DOOR_PRESET.height, hinge: "start", swingSide: middle.swingSide }));
    })
    .map((door) => {
      const missing = canFurnish(type) ? (furnishRoom({ ...typed, openings: { ...typed.openings, [door.id]: door } }, newId, `${idPrefix}try`)?.missing ?? []) : [];
      return { door, missing, short: missing.reduce((sum, kind) => sum + (kind === "toilet" ? 10 : 1), 0) };
    });
  if (!doors.length) return fail("no-door", "There's no room for a door into the new room in that corner. Try another corner or size.");
  const { door, missing } = doors.reduce((best, x) => (x.short < best.short ? x : best));
  if (missing.includes("toilet")) return fail("too-small", `A ${m(a)} × ${m(b)} m room in that corner has no space for a toilet once it has a door. Try another corner or a larger size.`);
  const commands: PlanCommand[] = [
    { type: "updateRoom", roomId: newId, changes: { type, name: finalName }, levelId: level.id },
    { type: "addOpening", opening: door },
  ];
  if (hostId !== fromRoomId) commands.push({ type: "updateRoom", roomId: hostId, changes: { name: room.name, type: room.type }, levelId: level.id });
  const finished = runAll(built.document, commands, idPrefix);
  if (failed(finished)) return finished;
  const after = levelById(finished.document, level.id)!;
  return {
    ok: true,
    kind: "change",
    document: finished.document,
    summary: `Added "${finalName}" (${dimensions(after, newId)}) in the ${ns}-${ew} corner of ${lower(room.name)}, with a door from it. ${room.name} is now ${dimensions(after, hostId)}.`,
    roomIds: [newId, hostId],
    data: { newRoomId: newId, remainingRoomId: hostId },
  };
}

const addWindow = tool({
  name: "add_window",
  description: "Add a window to an outside wall of a room, centred in the widest free stretch of that side. Fails if the side isn't an outside wall or has no free stretch. A bathroom, ensuite or WC gets a small, high window; for bigger windows on a side of the house use resize_windows. glassWall makes it a wall of glass from floor to ceiling, for a living space. With replace it takes the place of the windows and doors standing in its way; a door it displaces is put back at the end of the glass, and the front door and garage doors always stay.",
  input: z.object({
    roomId: roomIdSchema,
    side: sideSchema,
    widthM: z.number().min(0.4).max(8).optional().describe("Up to 3, or 8 for a glass wall."),
    glassWall: z.boolean().optional(),
    shape: z.enum(WINDOW_SHAPES).optional().describe("An arched or a round window; square when left out."),
    replace: z.boolean().optional().describe("True to take out the windows and doors in its way, as when the user wants the whole side in glass."),
    bathroomAskedFor: z.boolean().optional().describe("True only when the user asked for a large window in this bathroom by name."),
  }),
  run({ document, idPrefix }, { roomId, side, widthM, glassWall, shape, replace, bathroomAskedFor }) {
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    const { level, room } = found;
    const small = PRIVATE_ROOMS.has(room.type) && !bathroomAskedFor;
    if (small && widthM !== undefined && widthM > PRIVATE_WINDOW.max) return fail("private-room", `${room.name} is a ${room.type === "wc" ? "WC" : "bathroom"}, so its windows stay small (up to ${m(PRIVATE_WINDOW.max)} m). Put the large window in a living space, kitchen or bedroom.`);
    const outside = roomWalls(level, roomId).filter((w) => w.side === side && w.external);
    if (!outside.length) return fail("no-outside-wall", `The ${side} side of ${lower(room.name)} isn't an outside wall, so it can't have a window.`);
    if (glassWall && small) return fail("private-room", `${room.name} needs its privacy, so not a wall of glass. Put it in a living space.`);
    if (!glassWall && widthM !== undefined && widthM > 3) return fail("invalid", "A window is up to 3 m wide; for more, make it a glassWall.");
    const widest = Math.max(...outside.map((w) => w.to - w.from));
    // A glass wall fills what it's given, up to its usual width.
    const width = widthM ?? (small ? PRIVATE_WINDOW.width : glassWall ? Math.min(4.6, Math.max(1.8, Math.floor((widest - 0.4) * 10) / 10)) : shape === "round" ? 0.9 : WINDOW_PRESET.width);
    const { height, sillHeight } = glassWall ? { height: Math.min(2.3, level.defaultWallHeight - 0.05), sillHeight: 0.02 } : shape === "round" ? { height: width, sillHeight: Math.max(0.3, 2.1 - width) } : small ? PRIVATE_WINDOW : WINDOW_PRESET;
    const what = glassWall ? "wall of glass" : `${shape ? `${shape} ` : ""}window`;
    outside.sort((p, q) => q.to - q.from - (p.to - p.from));
    // As the wall stands first, then without the windows in the way, then with a door moved along too.
    for (const giving of replace ? (["nothing", "windows", "doors"] as const) : (["nothing"] as const)) {
      for (const wall of outside) {
        const place = placeInstead(level, wall, width, giving);
        if (!place) continue;
        const { removed, moved, offset } = place;
        const commands: PlanCommand[] = [
          ...removed.map((o): PlanCommand => ({ type: "deleteOpening", openingId: o.id })),
          { type: "addOpening", opening: { id: `${idPrefix}win`, wallId: wall.wallId, kind: "window", offset, width, height, sillHeight, ...(glassWall ? { style: "panes" as const } : {}), ...(shape && !glassWall ? { shape } : {}) } },
          ...(moved ? [{ type: "addOpening", opening: moved } as PlanCommand] : []),
        ];
        const result = runAll(document, commands, idPrefix);
        if (failed(result)) return result;
        const windows = removed.filter((o) => o.kind === "window").length;
        const gave = [...(windows ? [`took out ${windows === 1 ? "the window" : `${windows} windows`} in its way`] : []), ...(moved ? [`moved the ${m(moved.width)} m door to the end of it`] : [])];
        return { ok: true, kind: "change", document: result.document, summary: `Added a ${m(width)} m ${what} to the ${side} wall of ${lower(room.name)}${gave.length ? `, and ${gave.join(" and ")}` : ""}.`, roomIds: [roomId] };
      }
    }
    // Say what would go in, so the next try isn't a guess.
    const fits = (giving: Giving) => Array.from({ length: 77 }, (_, i) => (80 - i) / 10).find((w) => w < width && outside.some((wall) => placeInstead(level, wall, w, giving)));
    const asIs = fits("nothing");
    const most = fits("doors");
    const ways = [
      ...(asIs ? [`${m(asIs)} m is the widest that fits beside what's there.`] : []),
      ...(!replace && outside.some((wall) => placeInstead(level, wall, width, "doors")) ? ["With replace it fits, taking the place of the doors and windows in its way."] : most && most !== asIs ? [`${m(most)} m fits with replace, taking the place of the doors and windows in its way.`] : []),
    ];
    return fail("no-space", [`There's no free stretch on the ${side} wall of ${lower(room.name)} wide enough for a ${m(width)} m ${what}.`, ...ways].join(" "));
  },
});

/** The widest a single inside door leaf gets, m; anything wider is an opening. */
const WIDEST_LEAF = 1.05;
/** An opening between two living spaces, when no width is given, m. */
const OPENING_WIDTH = 1.8;

const addDoor = tool({
  name: "add_door",
  description: "Add a door from a room into a neighbouring room (toRoomId), or out of the house through one of its outside walls (side). Give exactly one of toRoomId or side. Between two rooms, anything wider than a door leaf (about 1 m), or `open`, makes an opening with no door in it, for connecting living spaces; say it's an opening, not a door. There are no double or sliding doors inside.",
  input: z.object({ roomId: roomIdSchema, toRoomId: roomIdSchema.optional(), side: sideSchema.optional(), widthM: z.number().min(0.6).max(4.5).optional().describe("Up to 2.4 between rooms; to the outside, over 1.3 is glass doors, and up to 4.5 for a run of them."), open: z.boolean().optional().describe("True for an opening with no door in it, between two rooms.") }),
  run({ document, idPrefix }, { roomId, toRoomId, side, widthM, open: asked }) {
    if ((toRoomId === undefined) === (side === undefined)) return fail("invalid", "Give exactly one of toRoomId or side.");
    const found = roomOf(document, roomId);
    if (isFailure(found)) return found;
    const { level, room } = found;
    if (side !== undefined && levelIndex(document, level.id) > 0) return fail("upstairs", `${room.name} is upstairs, so a door there would open onto a drop. add_balcony with its roomId makes a balcony with doors onto it.`);
    if (toRoomId !== undefined && widthM !== undefined && widthM > 2.4) return fail("invalid", "Between two rooms the widest is 2.4 m. merge_rooms makes them one.");
    if (side !== undefined && asked) return fail("invalid", "An opening to the outside needs a door in it.");
    const width = widthM ?? (asked ? OPENING_WIDTH : DOOR_PRESET.width);
    const open = toRoomId !== undefined && (!!asked || width > WIDEST_LEAF);
    let target: { wall: RoomWall; from: number; to: number } | null = null;
    let label = "outside";
    if (toRoomId !== undefined) {
      const other = roomOf(document, toRoomId);
      if (isFailure(other)) return other;
      if (levelOf(document, toRoomId)?.id !== level.id) return fail("different-floor", "Those rooms are on different floors; doors only join rooms on the same floor.");
      label = other.room.name;
      const closed = open && [room, other.room].find((r) => r.type === "bedroom" || r.type === "primary_bedroom" || PRIVATE_ROOMS.has(r.type));
      if (closed) return fail("private-room", `${closed.name} needs a door that shuts, so not an opening. A single door is up to ${m(WIDEST_LEAF)} m wide.`);
      for (const wall of roomWalls(level, roomId).filter((w) => !w.external)) {
        const stretch = sharedStretch(level, wall, toRoomId);
        if (stretch && (!target || stretch[1] - stretch[0] > target.to - target.from)) target = { wall, from: stretch[0], to: stretch[1] };
      }
      if (!target) return fail("not-adjacent", `${room.name} and ${other.room.name} don't share a wall, so there's nowhere for a door between them.`);
    } else {
      const walls = roomWalls(level, roomId).filter((w) => w.side === side && w.external);
      const wall = walls.sort((p, q) => q.to - q.from - (p.to - p.from))[0];
      if (!wall) return fail("no-outside-wall", `The ${side} side of ${lower(room.name)} isn't an outside wall.`);
      target = { wall, from: wall.from, to: wall.to };
    }
    const door = placeDoor(document, level, `${idPrefix}door`, target.wall.wallId, target.from, target.to, width, room.seed, open);
    if (!door) return fail("no-space", `There's no free stretch of wall wide enough for a ${m(width)} m ${open ? "opening" : "door"} there.`);
    const result = runAll(document, [{ type: "addOpening", opening: door }], idPrefix);
    if (failed(result)) return result;
    return { ok: true, kind: "change", document: result.document, summary: open ? `Made a ${m(width)} m opening, with no door in it, between ${lower(room.name)} and ${lower(label)}.` : `Added a ${m(width)} m door from ${lower(room.name)} to ${toRoomId ? lower(label) : "outside"}.`, roomIds: toRoomId ? [roomId, toRoomId] : [roomId] };
  },
});

const removeOpening = tool({
  name: "remove_opening",
  description: "Remove a door or window by its id (ids are listed under each room's openings in the plan summary).",
  input: z.object({ openingId: z.string().min(1) }),
  run({ document, idPrefix }, { openingId }) {
    const level = document.levels.find((l) => l.openings[openingId]);
    const opening = level?.openings[openingId];
    if (!level || !opening) return fail("not-found", `There is no door or window with id "${openingId}".`);
    // The rooms it opens between, not every room along its wall.
    const roomIds = Object.keys(level.rooms).filter((id) => roomConnections(level, id).some((c) => c.openingId === openingId));
    const names = roomIds.map((id) => lower(level.rooms[id].name));
    const where = names.length > 1 ? ` between ${names[0]} and ${names[1]}` : names.length ? ` from ${names[0]}` : "";
    const result = runAll(document, [{ type: "deleteOpening", openingId }], idPrefix);
    if (failed(result)) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Removed a ${opening.kind}${where}.`, roomIds };
  },
});

const OPEN_LIVING: ReadonlySet<RoomType> = new Set(["living", "dining", "kitchen", "kitchen_dining"]);
const COOKS: ReadonlySet<RoomType> = new Set(["kitchen", "kitchen_dining"]);

/** What two rooms knocked into one are called and used for: living spaces share the room, and anything else gives way to the living space or the larger room. */
function joinedUse(level: Level, a: Room, b: Room): { name: string; type: RoomType } {
  const living = [a, b].filter((r) => OPEN_LIVING.has(r.type));
  if (living.length === 1) return { name: living[0].name, type: living[0].type };
  if (!living.length) {
    const [larger] = [a, b].sort((p, q) => (roomRegion(level, q.id)?.clearArea ?? 0) - (roomRegion(level, p.id)?.clearArea ?? 0));
    return { name: larger.name, type: larger.type };
  }
  const parts = [...living]
    .sort((p, q) => Number(COOKS.has(q.type)) - Number(COOKS.has(p.type)))
    .flatMap((r) => r.name.split(" / "))
    .map((name) => name.replace(/(?<=.) room$/i, ""));
  const name = parts.filter((p, i) => parts.findIndex((q) => lower(q) === lower(p)) === i).join(" / ");
  const type = living.some((r) => COOKS.has(r.type)) ? (living.every((r) => r.type === "kitchen") ? "kitchen" : "kitchen_dining") : "living";
  return { name: name.slice(0, 80), type };
}

/** The rooms next to this one that it can really be joined with. */
function joinable(document: PlanDocument, roomId: Id): Room[] {
  const level = levelOfRoom(document, roomId);
  return roomsBeside(level, roomId)
    .map((id) => level.rooms[id])
    .filter((r) => r.type !== "hall" && !PRIVATE_ROOMS.has(r.type) && joinRooms(document, level, level.rooms[roomId], r, "try").ok);
}

const inWords = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]);

/** What to say after a room couldn't grow: the rooms it could be joined with instead, or that there are none. */
function couldJoin(document: PlanDocument, roomId: Id): string {
  const names = joinable(document, roomId).map((r) => lower(r.name));
  return names.length ? `It could be joined with ${inWords(names)} instead (merge_rooms), and with no other room.` : "It can't be joined with a room beside it either, so don't offer to knock through.";
}

/** The plan with the wall between two rooms gone. */
function joinRooms(document: PlanDocument, level: Level, a: Room, b: Room, idPrefix: string): { ok: true; document: PlanDocument; roomId: Id } | Extract<ToolOutcome, { ok: false }> {
  const no = (code: string, message: string) => ({ ok: false as const, code, message });
  const sections = sectionBetween(level, a.id, b.id);
  if (!sections.length) return no("not-adjacent", `${a.name} and ${b.name} aren't separated by an inside wall.`);
  const result = runAll(document, sections, idPrefix);
  if (!result.ok || !("document" in result)) return result as Extract<ToolOutcome, { ok: false }>;
  const after = levelById(result.document, level.id)!;
  if (Object.keys(after.rooms).length !== Object.keys(level.rooms).length - 1) return no("wall-shared", "Taking that wall out would open up more than those two rooms, as other walls end on it.");
  const survivor = Object.values(after.rooms).find((r) => r.id === a.id || r.id === b.id);
  return survivor ? { ok: true, document: result.document, roomId: survivor.id } : no("no-room", "Taking that wall out didn't leave one room.");
}

const mergeRooms = tool({
  name: "merge_rooms",
  description:
    "Knock down the wall between two neighbouring rooms so they become one open space, as when the user wants the plan they have more open. The joined room is named and used for both, and its furniture is arranged again: kitchen units that stood on the wall move to one that's still there. The result says what moved. Where the wall runs on past other rooms only the part between these two goes. Fails if they share no inside wall.",
  input: z.object({ roomA: roomIdSchema, roomB: roomIdSchema }),
  run({ document, idPrefix }, { roomA, roomB }) {
    const a = roomOf(document, roomA);
    if (isFailure(a)) return a;
    const b = roomOf(document, roomB);
    if (isFailure(b)) return b;
    if (a.level.id !== b.level.id || roomA === roomB) return fail("invalid", "Pick two different rooms on the same floor.");
    const result = joinRooms(document, a.level, a.room, b.room, idPrefix);
    if (!result.ok) return fail(result.code, `${result.message} ${a.room.name}: ${couldJoin(document, roomA).replace(/^It /, "it ")}`);
    const after = levelById(result.document, a.level.id)!;
    const survivor = after.rooms[result.roomId];
    const use = joinedUse(a.level, a.room, b.room);
    const joined = runAll(result.document, [{ type: "updateRoom", roomId: survivor.id, changes: use }], `${idPrefix}u`);
    if (failed(joined)) return joined;
    return { ok: true, kind: "change", document: joined.document, summary: `Took out the wall between ${lower(a.room.name)} and ${lower(b.room.name)}; they are now one room ("${use.name}", ${dimensions(after, survivor.id)}).`, roomIds: [survivor.id] };
  },
});

const addFloor = tool({
  name: "add_floor",
  description:
    "Add a new top floor over the floor below, laid out with bedrooms, bathrooms and a landing, furnished, with stairs up to it and windows lined up over those below. The rest of the house stays, but to make a proper place for new stairs a room beside the hall may give up a corner, a store or utility room may go, doors may move, and furniture in the way is moved or taken out. For a total for the whole house (\"make it five bedrooms over two floors\") use replan_house, not this. When the user asks for a floor and also gives a total, pass `bedrooms` as that total less the bedrooms the house already has. `empty` leaves it bare, with no rooms or stairs, only when the user asks for that. A house has at most three floors. The result says exactly which rooms were made and what changed below: pass both on.",
  input: z.object({
    name: z.string().trim().min(1).max(80).optional(),
    bedrooms: z.number().int().min(1).max(6).optional().describe("How many bedrooms the new floor should have. Leave out unless the user gave a number."),
    empty: z.boolean().optional(),
  }),
  run({ document, brief, idPrefix }, { name, bedrooms, empty }) {
    if (empty) {
      const result = runAll(document, [{ type: "addLevel", ...(name ? { name } : {}) }], idPrefix);
      if (failed(result)) return result;
      return { ok: true, kind: "change", document: result.document, summary: `Added an empty ${lower(name ?? storeyName(result.document.levels.length - 1))}. It has no stairs or rooms yet.`, roomIds: [] };
    }
    const added = addFilledFloor(document, idPrefix, { name, bedrooms });
    if (!added.ok) return fail(added.issues[0]?.code ?? "invalid", added.issues.map((issue) => issue.message).join(" "));
    return floorOutcome(added, "Added", brief, bedrooms);
  },
});

const fillFloor = tool({
  name: "fill_floor",
  description: "Lay out rooms, stairs and furniture on the top floor when it is still empty (one room and no inside walls). To add a new floor use add_floor instead, which already comes with rooms.",
  input: z.object({ bedrooms: z.number().int().min(1).max(6).optional().describe("How many bedrooms it should have. Leave out unless the user gave a number.") }),
  run({ document, brief, idPrefix }, { bedrooms }) {
    const top = document.levels[document.levels.length - 1];
    if (document.levels.length < 2) return fail("invalid", "The house has only a ground floor. add_floor adds one with rooms.");
    if (!isBareFloor(top)) return fail("invalid", `The ${lower(top.name)} already has rooms or furniture on it.`);
    const filled = fillTopFloor(document, idPrefix, { bedrooms });
    if (!filled.filled) return fail("does-not-fit", `There's no space for stairs up to the ${lower(top.name)} with rooms round them.`);
    return floorOutcome(filled, "Filled", brief, bedrooms);
  },
});

const moveStairsTool = tool({
  name: "move_stairs",
  description:
    "Move the stairs to the hall when they stand in a living room, kitchen or bedroom and the user wants them somewhere better. Space is made off the hall: a room beside it may give up a corner, or a store or utility room may go. The rooms upstairs stay if the stairs come up on the landing as it is, and are laid out again if not. It can't put them at an exact spot. The result says everything that changed: pass it on.",
  input: z.object({}),
  run({ document, brief, idPrefix }) {
    const moved = moveStairsToHall(document, idPrefix);
    if (!moved.ok) return fail("does-not-fit", moved.reason);
    const top = moved.document.levels[moved.document.levels.length - 1];
    return { ok: true, kind: "change", document: moved.document, brief: briefForChange(brief, picksOfHouse(moved.document).picks, { storeys: storeysOf(moved.document) }), summary: movedStairsText(moved, lower(top.name)), roomIds: moved.relaid ? Object.keys(top.rooms) : [] };
  },
});

const storeysOf = (document: PlanDocument) => Math.min(3, document.levels.length) as 1 | 2 | 3;

const addBasementTool = tool({
  name: "add_basement",
  description:
    "Dig a basement under the house with stairs down to it from the hall, laid out and furnished with the rooms asked for: an indoor swimming pool, a gym, a cinema, a games room with a bar, a spa, a wine cellar, a library, a playroom. The basement runs on under the garden when the rooms need more floor than the house covers, and spare floor gets another room or two. The rooms above stay, except that one beside the hall may give up a corner for new stairs. Leave `rooms` out for a usual set. A house has one basement; its rooms change with the room tools afterwards. The result says which rooms were made and what changed above: pass both on.",
  input: z.object({ rooms: z.array(z.enum(BASEMENT_ROOMS)).max(8).optional().describe("Rooms it should have. bathroom is a shower room; storage a plant room.") }),
  run({ document, brief, idPrefix }, { rooms }) {
    if (document.basement) return fail("invalid", "The house already has a basement. Change its rooms with the room tools, or take it off with remove_basement and add it again.");
    const added = addFilledBasement(document, idPrefix, rooms?.length ? { rooms } : {});
    if (!added.ok) return fail(added.issues[0]?.code ?? "invalid", added.issues.map((issue) => issue.message).join(" "));
    const missing = added.missing.length ? ` There was no space for ${added.missing.map((r) => lower(BASEMENT_ROOM_NAME[r])).join(", ")}.` : "";
    return { ok: true, kind: "change", document: added.document, brief: briefForChange(brief, picksOfHouse(added.document).picks, { storeys: storeysOf(added.document), basement: true }), summary: `Added a basement. ${basementText(added)}${missing}`, roomIds: Object.keys(added.document.basement?.rooms ?? {}) };
  },
});

const removeBasementTool = tool({
  name: "remove_basement",
  description: "Take the basement off the house, with every room in it. Stairs that only led down go too.",
  input: z.object({}),
  run({ document, brief, idPrefix }) {
    if (!document.basement) return fail("not-found", "The house has no basement.");
    const names = Object.values(document.basement.rooms).filter((r) => r.type !== "hall" && r.type !== "unspecified").map((r) => lower(r.name));
    const result = runAll(document, [{ type: "removeLevel", levelId: document.basement.id }], idPrefix);
    if (failed(result)) return result;
    return { ok: true, kind: "change", document: result.document, brief: briefForChange(brief, picksOfHouse(result.document).picks, { storeys: storeysOf(result.document), basement: false }), summary: `Took out the basement${names.length ? `, with its ${names.join(", ")}` : ""}.`, roomIds: [] };
  },
});

/** What a floor was given, with the bedroom count when someone asked for one. */
function floorOutcome(floor: FilledFloor, did: string, brief: HouseBrief, asked?: number): ToolOutcome {
  const level = levelById(floor.document, floor.levelId)!;
  const name = lower(level.name);
  if (!floor.filled) return { ok: true, kind: "change", document: floor.document, summary: `Added an empty ${name}: there's no space for stairs up to it with rooms round them, so it has no rooms or stairs yet.`, roomIds: [] };
  const bedroomsOf = (l: Level) => Object.values(l.rooms).filter((r) => r.type === "bedroom" || r.type === "primary_bedroom").length;
  const made = bedroomsOf(level);
  const total = floor.document.levels.reduce((sum, l) => sum + bedroomsOf(l), 0);
  const short = asked && made !== asked ? ` ${asked} bedroom${asked === 1 ? " was" : "s were"} asked for on it, but ${made} is what fits its shape.` : "";
  return { ok: true, kind: "change", document: floor.document, brief: briefForChange(brief, picksOfHouse(floor.document).picks, { storeys: storeysOf(floor.document) }), summary: `${did} the ${name}: ${filledText(floor)}${short} The house now has ${total} bedroom${total === 1 ? "" : "s"}.`, roomIds: Object.keys(level.rooms) };
}

const reportUnsupported = tool({
  name: "report_unsupported",
  description:
    "Record a part of the user's request that none of your other tools can do, so the user is told plainly. Call it once for each part you can't do (exact positions, a stair design, anything outside the tools), instead of pretending or guessing. Do not use it for a tool that failed in a way you can fix by retrying.",
  input: z.object({ request: z.string().min(1).max(200).describe("The part of the request, in the user's words."), reason: z.string().min(1).max(300).describe("Why it can't be done, in plain language.") }),
  run(_context, { request, reason }) {
    return { ok: true, kind: "unsupported", request, reason };
  },
});

/** Rooms that swap uses swap what's in them too. */
const tradePlaces = (input: unknown): ReadonlyMap<Id, Id> => {
  const { roomA, roomB } = input as { roomA: Id; roomB: Id };
  return new Map([
    [roomA, roomB],
    [roomB, roomA],
  ]);
};

export const builtinTools: AgentTool[] = [
  renameRoom,
  withKnockOns(setRoomType, { allowLoss: true }),
  withKnockOns(swapRooms, { furnitureFrom: tradePlaces }),
  ...[resizeRoom, improveRoom, addRoom, addWindow, addDoor, removeOpening].map((t) => withKnockOns(t)),
  withKnockOns(mergeRooms, { allowLoss: true }),
  addFloor, fillFloor, addBasementTool, removeBasementTool, moveStairsTool, reportUnsupported];

export type { ToolContext };
