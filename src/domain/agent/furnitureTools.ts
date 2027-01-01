import { z } from "zod";
import type { PlanCommand } from "../commands";
import { COLOURED_PART, FURNITURE_CATALOG, FURNITURE_LIMITS, hasWorktop } from "../furniture/catalog";
import { designsFor, sizeIn, type FurnitureDesign } from "../furniture/designs";
import { designChanges, designFromWords } from "../furniture/swap";
import { toFurniture } from "../furniture/furnish";
import { furnitureInRoom, occupy, roomContext } from "../furniture/layout";
import { frontOf, spotFor } from "../furniture/spot";
import { rearSideOf } from "../exterior/facing";
import { OPPOSITE_SIDE } from "../geometry/outline";
import { levelKeepOut } from "../geometry/stairs";
import { levelOf } from "../plan/levels";
import { FURNITURE_COLOURS, FURNITURE_KINDS, WORKTOP_MATERIALS } from "../plan/schema";
import type { Furniture, FurnitureKind, Id, Level, PlanDocument, Room } from "../plan/types";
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
const kindSchema = z.enum(FURNITURE_KINDS).describe("sofa_3 is a three-seat sofa and sofa_2 a two-seat one; dining sets come with their chairs. Rugs, pictures, mirrors, lamps and ornaments go where they belong: under the coffee table, over the sofa, on a table.");
const sideSchema = z.enum(["north", "south", "east", "west"]).optional().describe("The side of the room to put it at, only when the user says where. North is the top of the plan.");
const facingSchema = z.enum(["north", "south", "east", "west"]).optional().describe("Which way the front of a sofa, armchair or TV unit should look, only when the user says. 'Facing the garden' is the side away from the summary's streetSide.");

const designSchema = z.string().min(2).max(60).describe("Which design, in a few words from what the user said: 'tan leather', 'black steel', 'velvet', 'four-poster', 'persian'. Leave it out to follow the room's style.");
const NO_DESIGN = (kind: FurnitureKind) => {
  const all = designsFor(kind);
  return fail("no-design", all.length ? `No ${labelOf(kind)} here is like that. The ones there are: ${all.map((d) => d.label).join("; ")}.` : `A ${labelOf(kind)} comes in one design only; its colour can change.`);
};

const labelOf = (kind: FurnitureKind) => FURNITURE_CATALOG[kind].label.replace(/^(?!TV)./, (c) => c.toLowerCase());
const counted = (kind: FurnitureKind, n: number) => (n === 1 ? `${/^[aeiou]/.test(labelOf(kind)) ? "an" : "a"} ${labelOf(kind)}` : `${n} × ${labelOf(kind)}`);

/** Pieces with a front worth telling the user about. */
const HAS_FRONT: ReadonlySet<FurnitureKind> = new Set(["sofa_3", "sofa_2", "corner_sofa", "armchair", "tv_unit", "fireplace", "cinema_seats", "cinema_screen", "lounger", "treadmill"]);
/** "facing east, the garden side". */
function facingText(level: Level, item: Furniture): string {
  if (!HAS_FRONT.has(item.kind)) return "";
  const front = frontOf(item.rotation);
  const rear = rearSideOf(level);
  return `, facing ${front}${front === rear ? ", the garden side" : front === OPPOSITE_SIDE[rear] ? ", the street side" : ""}`;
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
    design: designSchema.optional(),
    colour: z.enum(FURNITURE_COLOURS).optional(),
    worktop: z.enum(WORKTOP_MATERIALS).optional(),
  }),
  run({ document, idPrefix }, { roomId, kind, count = 1, side, facing, widthM, design: look, colour, worktop }) {
    const found = roomWith(document, roomId);
    if (!found) return missing(roomId);
    const { level, room, items } = found;
    if (colour && !COLOURED_PART[kind]) return fail("invalid", `A ${labelOf(kind)} doesn't take a colour.`);
    if (worktop && !hasWorktop(kind)) return fail("invalid", `A ${labelOf(kind)} has no worktop.`);
    const design = look ? designFromWords(kind, look) : null;
    if (look && !design) return NO_DESIGN(kind);
    const ctx = roomContext(level, roomId, new Set(), levelKeepOut(document, level.id));
    if (!ctx) return fail("not-found", "That room isn't on the plan.");
    const standing = [...items];
    const made: Furniture[] = [];
    while (made.length < count) {
      const spot = spotFor(ctx, standing, kind, { side, facing, width: widthM, ...(design && kind !== "rug" ? { size: sizeIn(kind, design) } : {}) });
      if (!spot) break;
      occupy(ctx, spot);
      const item: Furniture = { ...toFurniture(spot, `${idPrefix}f${made.length}`), ...(colour ? { colour } : {}), ...(worktop ? { top: worktop } : {}), ...(design ? { design: design.id } : {}) };
      made.push(item);
      standing.push(item);
    }
    if (!made.length) return fail("no-space", `There's no free spot for a ${labelOf(kind)}${side ? ` on the ${side} side` : ""}${facing ? ` facing ${facing}` : ""} in ${room.name} that keeps its doors and walkways clear. ${holds(items)}`);
    const result = runAll(document, made.map((item): PlanCommand => ({ type: "addFurniture", item, levelId: level.id })), idPrefix);
    if (!result.ok) return result;
    const short = made.length < count ? ` Only ${made.length} of ${count} fit.` : "";
    return { ok: true, kind: "change", document: result.document, summary: `Put ${counted(kind, made.length)}${design ? ` (${lower(design)})` : ""} in ${room.name}${side ? `, on the ${side} side` : ""}${made.length === 1 ? facingText(level, made[0]) : ""}.${short}`, roomIds: [roomId] };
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
    const spot = ctx && spotFor(ctx, target.items.filter((f) => f.id !== item.id), kind, { side, facing, size: { width: item.width, depth: item.depth, height: item.height } });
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

const lower = (d: FurnitureDesign) => d.label.charAt(0).toLowerCase() + d.label.slice(1);

const setFurnitureDesign = tool({
  name: "set_furniture_design",
  description: "Swap the design of furniture already in a room for another: 'make the sofa leather', 'a four-poster instead'. The piece stays where it is. Use design 'usual' to go back to the one the room's style has.",
  input: z.object({ roomId: roomIdSchema, kind: kindSchema, design: designSchema }),
  run({ document, idPrefix }, { roomId, kind, design: look }) {
    const found = roomWith(document, roomId);
    if (!found) return missing(roomId);
    const items = found.items.filter((f) => f.kind === kind);
    if (!items.length) return fail("no-furniture", `${found.room.name} has no ${labelOf(kind)}. ${holds(found.items)}`);
    const design = look === "usual" ? null : designFromWords(kind, look);
    if (!design && look !== "usual") return NO_DESIGN(kind);
    const result = runAll(document, items.map((f): PlanCommand => ({ type: "updateFurniture", furnitureId: f.id, changes: designChanges(f, design) })), idPrefix);
    if (!result.ok) return result;
    return { ok: true, kind: "change", document: result.document, summary: `Changed the ${labelOf(kind)} in ${found.room.name} to ${design ? `this design: ${lower(design)}` : "the one its style has"}.`, roomIds: [roomId] };
  },
});

export const furnitureTools: AgentTool[] = [addFurniture, moveFurniture, removeFurniture, setFurnitureDesign];
