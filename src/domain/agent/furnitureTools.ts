import { z } from "zod";
import type { PlanCommand } from "../commands";
import { COLOURED_PART, FURNITURE_CATALOG, FURNITURE_LIMITS, hasWorktop } from "../furniture/catalog";
import { toFurniture } from "../furniture/furnish";
import { backDirection } from "../furniture/geometry";
import { best, freeSpots, furnitureInRoom, occupy, roomContext, wallSpots, type Placement, type RoomContext } from "../furniture/layout";
import { rearSideOf } from "../exterior/facing";
import type { EnvelopeSide } from "../geometry/envelope";
import { OPPOSITE_SIDE } from "../geometry/outline";
import { levelKeepOut } from "../geometry/stairs";
import { levelOf } from "../plan/levels";
import { FURNITURE_COLOURS, FURNITURE_KINDS, WORKTOP_MATERIALS } from "../plan/schema";
import type { Furniture, FurnitureKind, FurnitureRotation, Id, Level, PlanDocument, Room } from "../plan/types";
import { runAll } from "./exteriorTools";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's tools for single pieces of furniture. The model says what
 * and in which room, and at most which side; the tool finds the spot, by the
 * same rules as furnishing a room: on the floor, clear of doors, windows,
 * stairs and other pieces, with room to use it.
 */

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}
const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const roomIdSchema = z.string().min(1).describe("A room id exactly as it appears in the plan summary.");
const kindSchema = z.enum(FURNITURE_KINDS).describe("sofa_3 is a three-seat sofa and sofa_2 a two-seat one; dining sets come with their chairs.");
const sideSchema = z.enum(["north", "south", "east", "west"]).optional().describe("The side of the room to put it at, only when the user says where. North is the top of the plan.");
const facingSchema = z.enum(["north", "south", "east", "west"]).optional().describe("Which way the front of a sofa, armchair or TV unit should look, only when the user says. 'Facing the garden' is the side away from the summary's streetSide.");

const labelOf = (kind: FurnitureKind) => FURNITURE_CATALOG[kind].label.replace(/^(?!TV)./, (c) => c.toLowerCase());
const counted = (kind: FurnitureKind, n: number) => (n === 1 ? `${/^[aeiou]/.test(labelOf(kind)) ? "an" : "a"} ${labelOf(kind)}` : `${n} × ${labelOf(kind)}`);

/** What a piece goes by: the first of these in the room. */
const NEAR: Partial<Record<FurnitureKind, FurnitureKind[]>> = {
  coffee_table: ["sofa_3", "sofa_2"],
  armchair: ["coffee_table", "sofa_3", "sofa_2"],
  bedside_table: ["bed_king", "bed_double", "bed_single"],
  fridge: ["kitchen_run"],
  worktop: ["kitchen_run", "washing_machine"],
  kitchen_island: ["kitchen_run"],
  sideboard: ["dining_set_6", "dining_set_4"],
};
/** What a piece looks across at. */
const FACING: Partial<Record<FurnitureKind, FurnitureKind[]>> = { sofa_3: ["tv_unit"], sofa_2: ["tv_unit", "sofa_3"], tv_unit: ["sofa_3", "sofa_2"] };
/** Pieces usually against a wall that also stand well in the middle of a large room. */
const STANDS_FREE: ReadonlySet<FurnitureKind> = new Set(["sofa_3", "sofa_2"]);
const OUT: Record<EnvelopeSide, { x: number; y: number }> = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, east: { x: 1, y: 0 }, west: { x: -1, y: 0 } };
/** The side a piece's front looks to. */
function frontOf(rotation: FurnitureRotation): EnvelopeSide {
  const back = backDirection(rotation);
  return back.y > 0.5 ? "south" : back.y < -0.5 ? "north" : back.x > 0.5 ? "west" : "east";
}
/** Pieces with a front worth telling the user about. */
const HAS_FRONT: ReadonlySet<FurnitureKind> = new Set(["sofa_3", "sofa_2", "armchair", "tv_unit"]);
/** "facing east, the garden side". */
function facingText(level: Level, item: Furniture): string {
  if (!HAS_FRONT.has(item.kind)) return "";
  const front = frontOf(item.rotation);
  const rear = rearSideOf(level);
  return `, facing ${front}${front === rear ? ", the garden side" : front === OPPOSITE_SIDE[rear] ? ", the street side" : ""}`;
}
const TURNS: FurnitureRotation[] = [0, 90, 180, 270];

interface Wish {
  side?: EnvelopeSide;
  /** The way its front looks. */
  facing?: EnvelopeSide;
  width?: number;
  /** Pieces to keep well clear of. */
  awayFrom?: Furniture[];
}

/** The best place for one piece, or null when it doesn't fit anywhere (on that side, facing that way). */
export function spotFor(ctx: RoomContext, standing: Furniture[], kind: FurnitureKind, { side, facing, width, awayFrom: avoid = [] }: Wish): Placement | null {
  const find = (kinds: FurnitureKind[] | undefined) => kinds?.map((k) => standing.find((f) => f.kind === k)).find(Boolean);
  const near = find(NEAR[kind]);
  const opposite = find(FACING[kind]);
  const b = ctx.bounds;
  const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const dist = (p: Placement, q: { x: number; y: number }) => Math.hypot(p.position.x - q.x, p.position.y - q.y);
  const against = (p: Placement) => {
    const back = backDirection(p.rotation);
    return !!side && back.x === OUT[side].x && back.y === OUT[side].y;
  };
  /** How far a piece is from the side asked for. */
  const awayFrom = (p: Placement) => (!side ? 0 : side === "north" ? b.maxY - p.position.y : side === "south" ? p.position.y - b.minY : side === "east" ? b.maxX - p.position.x : p.position.x - b.minX);
  const score = (p: Placement) => {
    const back = backDirection(p.rotation);
    let s = -awayFrom(p) * 2;
    if (avoid.length) s += Math.min(...avoid.map((f) => dist(p, f.position)));
    if (near) s -= dist(p, near.position);
    if (opposite) {
      const theirs = backDirection(opposite.rotation);
      const across = back.x !== 0 ? Math.abs(p.position.y - opposite.position.y) : Math.abs(p.position.x - opposite.position.x);
      // Facing it, and in front of it rather than behind.
      const ahead = (p.position.x - opposite.position.x) * theirs.x + (p.position.y - opposite.position.y) * theirs.y < 0;
      s += (back.x === -theirs.x && back.y === -theirs.y && ahead ? 4 : 0) - across - Math.max(0, dist(p, opposite.position) - 4) * 0.5;
    }
    return s;
  };
  const size = width ? { width } : {};
  const faces = (p: Placement) => !facing || frontOf(p.rotation) === facing;
  if (FURNITURE_CATALOG[kind].placement === "wall") {
    const spots = wallSpots(ctx, kind, size).filter((s) => (!side || against(s)) && faces(s));
    const spot = best(spots, (s) => score(s) - (s.edge.hasDoor ? 3 : 0) + (s.flush && !near && !opposite ? 0.5 : 0) - s.offCentre * (near || opposite ? 0 : 0.1));
    if (spot || side || !STANDS_FREE.has(kind)) return spot;
    return best(freeSpots(ctx, kind, TURNS, size, 0.2).filter(faces), score);
  }
  const half = { x: (b.maxX - b.minX) / 2, y: (b.maxY - b.minY) / 2 };
  const spots = freeSpots(ctx, kind, kind === "armchair" ? TURNS : [0, 90], size).filter((p) => (kind !== "armchair" || faces(p)) && (!side || awayFrom(p) <= (side === "north" || side === "south" ? half.y : half.x)));
  // Plants belong in corners, the rest toward the middle.
  return best(spots, (p) => score(p) + (near ? 0 : (kind === "plant" ? 0.3 : -0.3) * dist(p, middle)));
}

interface Found {
  level: Level;
  room: Room;
  items: Furniture[];
}
function roomWith(document: PlanDocument, roomId: Id): Found | null {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  return level && room ? { level, room, items: furnitureInRoom(level, roomId) } : null;
}
const missing = (roomId: Id) => fail("not-found", `There is no room with id "${roomId}". Use an id from the plan summary.`);
const holds = (items: Furniture[]) => (items.length ? `It holds: ${[...new Set(items.map((f) => labelOf(f.kind)))].join(", ")}.` : "It has no furniture.");

const addFurniture = tool({
  name: "add_furniture",
  description:
    "Put a piece of furniture (or several the same) in a room, keeping what's there. It finds a sensible free spot itself: a sofa facing the TV, a bedside table by the bed, clear of doors and walkways. Fails when there's no free spot; then a smaller piece, another side, or taking something out with remove_furniture may work.",
  input: z.object({
    roomId: roomIdSchema,
    kind: kindSchema,
    count: z.number().int().min(1).max(6).optional(),
    side: sideSchema,
    facing: facingSchema,
    widthM: z.number().min(FURNITURE_LIMITS.minSize).max(FURNITURE_LIMITS.maxSize).optional().describe("Only for a length the user gives, such as 3 m of kitchen units."),
    colour: z.enum(FURNITURE_COLOURS).optional(),
    worktop: z.enum(WORKTOP_MATERIALS).optional(),
  }),
  run({ document, idPrefix }, { roomId, kind, count = 1, side, facing, widthM, colour, worktop }) {
    const found = roomWith(document, roomId);
    if (!found) return missing(roomId);
    const { level, room, items } = found;
    if (colour && !COLOURED_PART[kind]) return fail("invalid", `A ${labelOf(kind)} doesn't take a colour.`);
    if (worktop && !hasWorktop(kind)) return fail("invalid", `A ${labelOf(kind)} has no worktop.`);
    const ctx = roomContext(level, roomId, new Set(), levelKeepOut(document, level.id));
    if (!ctx) return fail("not-found", "That room isn't on the plan.");
    const standing = [...items];
    const made: Furniture[] = [];
    while (made.length < count) {
      const spot = spotFor(ctx, standing, kind, { side, facing, width: widthM });
      if (!spot) break;
      occupy(ctx, spot);
      const item: Furniture = { ...toFurniture(spot, `${idPrefix}f${made.length}`), ...(colour ? { colour } : {}), ...(worktop ? { top: worktop } : {}) };
      made.push(item);
      standing.push(item);
    }
    if (!made.length) return fail("no-space", `There's no free spot for a ${labelOf(kind)}${side ? ` on the ${side} side` : ""}${facing ? ` facing ${facing}` : ""} in ${room.name} that keeps its doors and walkways clear. ${holds(items)}`);
    const result = runAll(document, made.map((item): PlanCommand => ({ type: "addFurniture", item, levelId: level.id })), idPrefix);
    if (!result.ok) return result;
    const short = made.length < count ? ` Only ${made.length} of ${count} fit.` : "";
    return { ok: true, kind: "change", document: result.document, summary: `Put ${counted(kind, made.length)} in ${room.name}${side ? `, on the ${side} side` : ""}${made.length === 1 ? facingText(level, made[0]) : ""}.${short}`, roomIds: [roomId] };
  },
});

const removeFurniture = tool({
  name: "remove_furniture",
  description: "Take furniture out of a room: every piece of the kinds given, or only so many of them.",
  input: z.object({ roomId: roomIdSchema, kinds: z.array(z.enum(FURNITURE_KINDS)).min(1), count: z.number().int().min(1).max(20).optional().describe("How many of each kind; all when left out.") }),
  run({ document, idPrefix }, { roomId, kinds, count }) {
    const found = roomWith(document, roomId);
    if (!found) return missing(roomId);
    const gone = [...new Set(kinds)].flatMap((kind) => found.items.filter((f) => f.kind === kind).slice(0, count));
    if (!gone.length) return fail("no-furniture", `${found.room.name} has none of those. ${holds(found.items)}`);
    const result = runAll(document, [{ type: "replaceFurniture", remove: gone.map((f) => f.id), add: [], levelId: found.level.id }], idPrefix);
    if (!result.ok) return result;
    const what = [...new Set(gone.map((f) => f.kind))].map((kind) => counted(kind, gone.filter((f) => f.kind === kind).length)).join(", ");
    return { ok: true, kind: "change", document: result.document, summary: `Took ${what} out of ${found.room.name}.`, roomIds: [roomId] };
  },
});

const moveFurniture = tool({
  name: "move_furniture",
  description: "Move a piece of furniture to another side of its room, or into another room. It keeps its size and colour, and the tool finds the spot.",
  input: z.object({ roomId: roomIdSchema, kind: kindSchema, side: sideSchema, facing: facingSchema, toRoomId: roomIdSchema.optional() }),
  run({ document, idPrefix }, { roomId, kind, side, facing, toRoomId }) {
    if (!side && !facing && !toRoomId) return fail("invalid", "Give the side to move it to, the way it should face, another room, or more than one of those.");
    const found = roomWith(document, roomId);
    if (!found) return missing(roomId);
    const item = found.items.find((f) => f.kind === kind);
    if (!item) return fail("no-furniture", `${found.room.name} has no ${labelOf(kind)}. ${holds(found.items)}`);
    const target = toRoomId ? roomWith(document, toRoomId) : found;
    if (!target) return missing(toRoomId!);
    const ctx = roomContext(target.level, target.room.id, new Set([item.id]), levelKeepOut(document, target.level.id));
    const spot = ctx && spotFor(ctx, target.items.filter((f) => f.id !== item.id), kind, { side, facing, width: item.width });
    if (!spot) return fail("no-space", `There's no free spot for it${side ? ` on the ${side} side` : ""}${facing ? ` facing ${facing}` : ""} in ${target.room.name}. ${holds(target.items)}`);
    const moved: Furniture = { ...item, id: `${idPrefix}moved`, position: spot.position, rotation: spot.rotation };
    const result = runAll(
      document,
      [
        { type: "deleteFurniture", furnitureId: item.id },
        { type: "addFurniture", item: moved, levelId: target.level.id },
      ],
      idPrefix,
    );
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Moved the ${labelOf(kind)} ${toRoomId ? `from ${found.room.name} to ${target.room.name}` : `in ${found.room.name}`}${side ? `, to the ${side} side` : ""}${facingText(target.level, moved)}.`, roomIds: [...new Set([roomId, target.room.id])] };
  },
});

export const furnitureTools: AgentTool[] = [addFurniture, moveFurniture, removeFurniture];
