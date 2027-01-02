import { z } from "zod";
import { designById } from "../furniture/designs";
import { COLOURED_PART, FURNITURE_CATALOG, hasWorktop } from "../furniture/catalog";
import { furnitureInRoom } from "../furniture/layout";
import { FURNITURE_COLOUR_SWATCH, takesFloorTone, WORKTOP_SWATCH } from "../interior/furnitureColours";
import { PAINT_SWATCH } from "../interior/paint";
import type { PlanCommand } from "../commands";
import { levelOf } from "../plan/levels";
import { FLOOR_MATERIALS, FLOOR_TONES, FURNITURE_COLOURS, FURNITURE_KINDS, INTERIOR_STYLES, PAINT_COLOURS, WORKTOP_MATERIALS } from "../plan/schema";
import type { Level } from "../plan/types";
import { runAll } from "./exteriorTools";
import { buildRoomFromPhoto, roomPhotoSchema } from "./roomPhoto";
import type { AgentTool, ToolOutcome } from "./types";

/**
 * The assistant's tools for the inside of a room: building one from a photo,
 * and changing its paint, floor, style and the colours of what's in it.
 */

function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}
const fail = (code: string, message: string): ToolOutcome => ({ ok: false, code, message });
const roomIdSchema = z.string().min(1).describe("A room id exactly as it appears in the plan summary.");
const words = (s: string) => s.replace(/_/g, " ");

const buildFromPhoto = tool({
  name: "build_room_from_photo",
  description:
    "Build the room in a photo the user attached (a kitchen, living room, bedroom, bathroom...) inside one room of the house, in one go: its furniture where the photo has it, in its colours, its wall paint, floor and style, and windows on outside walls that have none. It replaces the furniture in that room; the room's walls and doors stay. Look at the photo as a floor plan: work out where each piece stands on the floor, not where it appears in the picture. Left and right are the viewer's; the back wall is the one facing the camera. Kitchen units: kitchen_run is a length of base units with a sink or hob (wall units over it come by themselves), worktop is any further length of base units, so an L-shaped kitchen is one kitchen_run on one wall and a worktop or second kitchen_run on the other. A tall bank of units is a wardrobe in the units' colour. dining_set_4 and dining_set_6 include their chairs. An L-shaped sofa is a sofa_3 with a sofa_2 at right angles beside it. Rugs, curtains, pictures, ceiling lights, splashbacks and extractor hoods come by themselves, so never list them in notMatched, nor doors.",
  input: roomPhotoSchema.extend({ roomId: roomIdSchema.describe("The room to build it in: the one the user named or has picked, else the one with the same use, the largest if there are several.") }),
  run({ document, idPrefix }, { roomId, ...reading }) {
    const result = buildRoomFromPhoto(document, roomId, reading, idPrefix);
    if (!result.ok) return fail("cannot-build", result.message);
    const room = levelOf(result.document, roomId)!.rooms[roomId];
    return {
      ok: true,
      kind: "change",
      document: result.document,
      summary: `Built the photo's room in ${room.name}: ${result.matched.join(", ")}.`,
      roomIds: [roomId],
      data: result.skipped.length ? { notMatched: result.skipped } : undefined,
    };
  },
});

const setFinishes = tool({
  name: "set_room_finishes",
  description: "Change how the inside of a room looks: its wall paint, its floor and how light the wood is, and its interior style (which sets the furniture's usual colours). Give only what should change.",
  input: z.object({
    roomId: roomIdSchema,
    walls: z.enum(PAINT_COLOURS).optional().describe("chalk is white, linen warm beige, stone light grey, sky pale blue, clay terracotta, forest dark green."),
    floor: z.enum(FLOOR_MATERIALS).optional().describe("timber is herringbone; boards is straight wood boards."),
    floorTone: z.enum([...FLOOR_TONES, "natural"]).optional().describe("Only for timber, boards and vinyl; natural is ordinary oak."),
    style: z.enum(INTERIOR_STYLES).optional(),
  }),
  run({ document, idPrefix }, { roomId, walls, floor, floorTone, style }) {
    const room = levelOf(document, roomId)?.rooms[roomId];
    if (!room) return fail("not-found", `There is no room with id "${roomId}". Use an id from the plan summary.`);
    if (!walls && !floor && !floorTone && !style) return fail("invalid", "Say what to change.");
    const material = floor ?? room.floorMaterial;
    if (floorTone && floorTone !== "natural" && material && !takesFloorTone(material)) return fail("invalid", `A ${material} floor has no wood tone; only timber, boards and vinyl do.`);
    const changes = {
      ...(walls ? { wallColour: walls } : {}),
      ...(floor ? { floorMaterial: floor } : {}),
      ...(floorTone ? { floorTone: floorTone === "natural" ? null : floorTone } : floor && !takesFloorTone(floor) ? { floorTone: null } : {}),
      // A tone needs a floor that shows it.
      ...(floorTone && !material ? { floorMaterial: "boards" as const } : {}),
      ...(style ? { interiorStyle: style } : {}),
    };
    const result = runAll(document, [{ type: "updateRoom", roomId, changes }], idPrefix);
    if (!result.ok) return result;
    const parts = [walls ? `${PAINT_SWATCH[walls].words} walls` : "", floor || floorTone ? `a ${floorTone && floorTone !== "natural" ? `${floorTone} ` : ""}${floor === "timber" ? "herringbone wood" : floor === "boards" ? "wood board" : (floor ?? "wood")} floor` : "", style ? `a ${words(style)} style` : ""].filter(Boolean);
    return { ok: true, kind: "change", document: result.document, summary: `Gave ${room.name} ${parts.join(", ")}.`, roomIds: [roomId] };
  },
});

const setFurnitureColour = tool({
  name: "set_furniture_colour",
  description:
    "Colour the furniture in a room: the doors of kitchen units and wardrobes, the fabric of sofas, armchairs and beds, the wood of tables and storage, a fridge's front, and the worktop on kitchen units and islands. For 'green cabinets' colour kitchen_run, kitchen_island and worktop together. Use usual to go back to the style's own colour.",
  input: z.object({
    roomId: roomIdSchema,
    kinds: z.array(z.enum(FURNITURE_KINDS)).min(1),
    colour: z.enum([...FURNITURE_COLOURS, "usual"]).optional(),
    worktop: z.enum([...WORKTOP_MATERIALS, "usual"]).optional(),
  }),
  run({ document, idPrefix }, { roomId, kinds, colour, worktop }) {
    const level = levelOf(document, roomId);
    const room = level?.rooms[roomId];
    if (!level || !room) return fail("not-found", `There is no room with id "${roomId}". Use an id from the plan summary.`);
    if (!colour && !worktop) return fail("invalid", "Give a colour, a worktop or both.");
    const items = furnitureInRoom(level, roomId).filter((f) => kinds.includes(f.kind) && ((colour && COLOURED_PART[f.kind]) || (worktop && hasWorktop(f.kind))));
    if (!items.length) return fail("no-furniture", `${room.name} has none of those pieces that take a colour. It has: ${[...new Set(furnitureInRoom(level, roomId).map((f) => f.kind))].join(", ") || "no furniture"}.`);
    const commands = items.map(
      (f): PlanCommand => ({
        type: "updateFurniture",
        furnitureId: f.id,
        changes: { ...(colour ? { colour: colour === "usual" ? null : colour } : {}), ...(worktop && hasWorktop(f.kind) ? { top: worktop === "usual" ? null : worktop } : {}) },
      }),
    );
    const result = runAll(document, commands, idPrefix);
    if (!result.ok) return result;
    const what = [...new Set(items.map((f) => FURNITURE_CATALOG[f.kind].label.toLowerCase()))].join(", ");
    const how = [colour ? (colour === "usual" ? "its usual colour" : FURNITURE_COLOUR_SWATCH[colour].label.toLowerCase()) : "", worktop ? (worktop === "usual" ? "the usual worktop" : `a ${WORKTOP_SWATCH[worktop].label.toLowerCase()} worktop`) : ""].filter(Boolean).join(" and ");
    return { ok: true, kind: "change", document: result.document, summary: `In ${room.name}, gave the ${what} ${how}.`, roomIds: [roomId] };
  },
});

/** What the model sees of a room's inside: finishes chosen for it, and what stands in it. */
export function insideSummary(level: Level, roomId: string) {
  const room = level.rooms[roomId];
  const pieces = new Map<string, number>();
  for (const f of furnitureInRoom(level, roomId)) {
    const text = `${f.kind}${f.design ? ` (${designById(f.design)?.label ?? f.design})` : ""}${f.colour ? `, ${f.colour}` : ""}${f.top ? `, ${f.top} top` : ""}`;
    pieces.set(text, (pieces.get(text) ?? 0) + 1);
  }
  const inside = {
    ...(room.wallColour ? { walls: room.wallColour } : {}),
    ...(room.floorMaterial ? { floor: room.floorMaterial } : {}),
    ...(room.floorTone ? { floorTone: room.floorTone } : {}),
    ...(room.interiorStyle ? { style: room.interiorStyle } : {}),
    ...(pieces.size ? { furniture: [...pieces].map(([p, n]) => (n > 1 ? `${n} x ${p}` : p)) } : {}),
  };
  return Object.keys(inside).length ? { inside } : {};
}

export const roomTools: AgentTool[] = [buildFromPhoto, setFinishes, setFurnitureColour];
