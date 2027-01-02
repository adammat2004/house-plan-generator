import { z } from "zod";
import type { PlanCommand } from "../commands/types";
import { roomBounds, roomConnections, roomRegion } from "../design/analysis";
import { COLOURED_PART, FURNITURE_CATALOG, hasWorktop, ROOM_FURNITURE } from "../furniture/catalog";
import { designById, designsFor, sizeIn } from "../furniture/designs";
import { canFurnish, furnishRoom, toFurniture } from "../furniture/furnish";
import { furnitureInRoom, occupy, roomContext } from "../furniture/layout";
import { dressing } from "../furniture/mounted";
import { spotFor } from "../furniture/spot";
import { designChanges } from "../furniture/swap";
import { levelKeepOut } from "../geometry/stairs";
import { floorIndex, floorsOf, levelOf, storeyName } from "../plan/levels";
import { FLOOR_MATERIALS, FLOOR_TONES, FURNITURE_COLOURS, FURNITURE_KINDS, INTERIOR_STYLES, PAINT_COLOURS, WORKTOP_MATERIALS } from "../plan/schema";
import type { Furniture, FurnitureKind, Id, Level, PlanDocument, Room, RoomFittings, RoomType } from "../plan/types";
import { FITTING_CHOICES, fittingPickSchema, fittingsFrom, wholeFittings } from "./fittings";
import { takesFloorTone } from "./furnitureColours";

/**
 * One room's interior, as the AI designs it: what it should look like and
 * what should be in it, never where. It's worked out on the plan as it
 * stands when it goes in (`roomDesignCommands`), so a wall moved while the AI
 * was thinking changes where things go, not whether the design still works.
 */

const look = {
  kind: z.enum(FURNITURE_KINDS),
  design: z.string().nullable().describe("A design id listed for that kind, or null for the one the style has."),
  colour: z.enum(FURNITURE_COLOURS).nullable().describe("Null for the design's own colour."),
  worktop: z.enum(WORKTOP_MATERIALS).nullable().describe("Only for kitchen_run, kitchen_island, worktop and bar_counter."),
};

export const roomDesignSchema = z.object({
  style: z.enum(INTERIOR_STYLES),
  walls: z.enum(PAINT_COLOURS).describe("chalk is white, linen warm beige, stone light grey, sky pale blue, clay terracotta, forest dark green."),
  floor: z.object({
    material: z.enum(FLOOR_MATERIALS).describe("timber is herringbone; boards is straight wood boards."),
    tone: z.enum(FLOOR_TONES).nullable().describe("Only for timber, boards and vinyl; null for ordinary oak."),
  }),
  fittings: z.array(fittingPickSchema).describe(`Only for kitchens, bathrooms and rooms with kitchen units: the fitted parts that should be other than what the style has; empty for any other room. metal is the taps and handles, wallUnits what hangs over the worktop, tiles and tileHeight a bathroom's walls. ${FITTING_CHOICES}.`),
  looks: z.array(z.object(look)).describe("How the pieces the room gets anyway should look. Only those worth changing."),
  extras: z.array(z.object({ ...look, count: z.number().describe("1 to 4.") })).describe("Pieces to add to the usual ones, most important first; at most six."),
  leaveOut: z.array(z.enum(FURNITURE_KINDS)).describe("Usual pieces the room is better without."),
  note: z.string().describe("One short sentence for the person about the room's look, in plain words."),
});

export type RoomDesign = z.infer<typeof roomDesignSchema>;

/** What the AI is told about a room. Nothing here says where the house is. */
export const roomFactsSchema = z.object({
  id: z.string().max(200),
  name: z.string().max(200),
  type: z.string().max(40),
  floor: z.string().max(60),
  areaM2: z.number(),
  widthM: z.number(),
  depthM: z.number(),
  windows: z.array(z.string().max(20)).max(60),
  opensTo: z.array(z.string().max(200)).max(60),
  /** The pieces it gets unless the design says otherwise. */
  usual: z.array(z.string().max(40)).max(120),
  /** The designs each likely kind comes in. */
  designs: z.record(z.string().max(40), z.array(z.string().max(160)).max(40)),
});

export type RoomFacts = z.infer<typeof roomFactsSchema>;

/** A bathroom or a utility isn't asked about first: the rooms people sit in set the look. */
const LEADS: readonly RoomType[] = ["living", "kitchen_dining", "kitchen", "dining", "primary_bedroom"];
/** Rooms nobody asks to have designed unless they name them. */
const PLAIN = new Set<RoomType>(["garage", "storage", "pantry", "other", "unspecified"]);

const designable = (room: Room) => !room.locked && (canFurnish(room.type) || room.type === "hall");

/** The rooms a whole-house design covers, in the order they're done: the one that sets the look first. */
export function roomsToDesign(document: PlanDocument, roomIds?: readonly Id[]): Array<{ level: Level; room: Room }> {
  const wanted = roomIds && new Set(roomIds);
  const all = floorsOf(document).flatMap((level) => Object.values(level.rooms).map((room) => ({ level, room })));
  const rank = (type: RoomType) => (LEADS.includes(type) ? LEADS.indexOf(type) : LEADS.length);
  const area = (r: { level: Level; room: Room }) => roomRegion(r.level, r.room.id)?.clearArea ?? 0;
  return all
    .filter(({ room }) => designable(room) && (wanted ? wanted.has(room.id) : !PLAIN.has(room.type)))
    .map((r) => ({ ...r, size: area(r) }))
    .filter((r) => r.size > 0)
    .sort((a, b) => rank(a.room.type) - rank(b.room.type) || b.size - a.size)
    .map(({ level, room }) => ({ level, room }));
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function roomFacts(document: PlanDocument, roomId: Id): RoomFacts | null {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  const region = level && roomRegion(level, roomId);
  const b = level && roomBounds(level, roomId);
  if (!level || !room || !region || !b) return null;
  const usual = canFurnish(room.type) ? (furnishRoom(level, roomId, "facts", { keepOut: levelKeepOut(document, level.id), dress: room.interiorStyle ?? "modern" })?.items ?? []).map((f) => f.kind) : furnitureInRoom(level, roomId).map((f) => f.kind);
  const kinds = [...new Set([...usual, ...(ROOM_FURNITURE[room.type] ?? [])])];
  const designs: RoomFacts["designs"] = {};
  for (const kind of kinds) {
    const all = designsFor(kind);
    if (all.length) designs[kind] = all.map((d) => `${d.id}: ${d.label} (${d.styles.join(", ")})`);
  }
  const links = roomConnections(level, roomId);
  return {
    id: room.id,
    name: room.name,
    type: room.type,
    floor: storeyName(floorIndex(document, level.id) ?? 0),
    areaM2: round1(region.clearArea),
    widthM: round1(b.maxX - b.minX),
    depthM: round1(b.maxY - b.minY),
    windows: links.filter((c) => c.kind === "window").map((c) => `${c.side} ${round1(c.width)} m`),
    opensTo: links.filter((c) => c.kind !== "window").map((c) => (c.target.kind === "room" ? c.target.name : c.target.kind)),
    usual,
    designs,
  };
}

/** A room's finishes and furniture, which is all a room design changes. */
export interface RoomInterior {
  type: RoomType;
  wallColour: Room["wallColour"] | null;
  floorMaterial: Room["floorMaterial"] | null;
  floorTone: Room["floorTone"] | null;
  interiorStyle: Room["interiorStyle"] | null;
  fittings: RoomFittings | null;
  furniture: Furniture[];
}

export function roomInterior(document: PlanDocument, roomId: Id): RoomInterior | null {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  if (!level || !room) return null;
  return {
    type: room.type,
    wallColour: room.wallColour ?? null,
    floorMaterial: room.floorMaterial ?? null,
    floorTone: room.floorTone ?? null,
    interiorStyle: room.interiorStyle ?? null,
    fittings: room.fittings ?? null,
    furniture: furnitureInRoom(level, roomId).sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}

/** Written the same way for the same interior, so two can be compared, also after a reload. */
export const interiorKey = (interior: RoomInterior | null): string =>
  interior
    ? JSON.stringify([
        interior.type,
        interior.wallColour,
        interior.floorMaterial,
        interior.floorTone,
        interior.interiorStyle,
        interior.furniture.map((f) => [f.id, f.kind, f.position.x, f.position.y, f.rotation, f.width, f.depth, f.height, f.design ?? null, f.colour ?? null, f.top ?? null, f.elevation ?? null]),
        ...(interior.fittings ? [interior.fittings] : []),
      ])
    : "";

/** The commands that put an interior in a room, in place of the one it has. Null when the room is gone. */
export function interiorCommands(document: PlanDocument, roomId: Id, interior: Omit<RoomInterior, "type">): PlanCommand[] | null {
  const level = levelOf(document, roomId);
  if (!level?.rooms[roomId]) return null;
  const { wallColour, floorMaterial, floorTone, interiorStyle, fittings, furniture } = interior;
  return [
    { type: "updateRoom", roomId, changes: { wallColour: wallColour ?? null, floorMaterial: floorMaterial ?? null, floorTone: floorTone ?? null, interiorStyle: interiorStyle ?? null, fittings: wholeFittings(fittings) } },
    { type: "replaceFurniture", levelId: level.id, remove: furnitureInRoom(level, roomId).map((f) => f.id), add: furniture },
  ];
}

export type RoomDesignResult = { ok: true; commands: PlanCommand[]; /** Pieces asked for that there was no space for. */ noSpace: FurnitureKind[] } | { ok: false; message: string };

const MAX_EXTRAS = 6;

/** The commands that design a room, laid out on the plan as it is now. They replace what's in it. */
export function roomDesignCommands(document: PlanDocument, roomId: Id, design: RoomDesign, idPrefix: string): RoomDesignResult {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  if (!level || !room) return { ok: false, message: "That room isn't in the house any more." };
  if (room.locked) return { ok: false, message: `${room.name} is pinned.` };
  const keepOut = levelKeepOut(document, level.id);
  const existing = furnitureInRoom(level, roomId);
  const leaveOut = new Set(design.leaveOut);
  // A hall has no usual furniture of its own, so what someone put there stays.
  const laid = canFurnish(room.type) ? (furnishRoom(level, roomId, `${idPrefix}a`, { keepOut })?.items ?? null) : existing;
  const ctx = roomContext(level, roomId, new Set(existing.map((f) => f.id)), keepOut);
  if (!laid || !ctx) return { ok: false, message: `${room.name} isn't a closed room on the plan.` };

  const looks = new Map(design.looks.map((l) => [l.kind, l]));
  const standing: Furniture[] = [];
  const put = (items: Furniture[]) => {
    for (const item of items) {
      if (leaveOut.has(item.kind)) continue;
      const asked = looks.get(item.kind);
      const dressed = asked ? withLook(item, asked) : item;
      occupy(ctx, dressed);
      standing.push(dressed);
    }
  };
  put(laid);
  // Rugs, lamps and pictures go by what's there once the unwanted pieces are out, so no lamp stands on a missing table.
  if (canFurnish(room.type)) put(dressing(ctx, standing, room.type, design.style).map((p, i) => toFurniture(p, `${idPrefix}d${i + 1}`)));
  const noSpace: FurnitureKind[] = [];
  let n = 0;
  for (const extra of design.extras.slice(0, MAX_EXTRAS)) {
    const picked = designFor(extra.kind, extra.design);
    for (let i = 0; i < Math.min(4, Math.max(1, Math.round(extra.count) || 1)); i++) {
      const spot = spotFor(ctx, standing, extra.kind, picked && extra.kind !== "rug" ? { size: sizeIn(extra.kind, picked) } : {});
      if (!spot) {
        if (!i) noSpace.push(extra.kind);
        break;
      }
      occupy(ctx, spot);
      standing.push(withLook(toFurniture(spot, `${idPrefix}x${++n}`), extra, true));
    }
  }
  const tone = takesFloorTone(design.floor.material) ? design.floor.tone : null;
  return {
    ok: true,
    noSpace,
    commands: interiorCommands(document, roomId, { wallColour: design.walls, floorMaterial: design.floor.material, floorTone: tone, interiorStyle: design.style, fittings: design.fittings?.length ? fittingsFrom(design.fittings) : null, furniture: standing })!,
  };
}

const designFor = (kind: FurnitureKind, id: string | null) => {
  const found = designById(id ?? undefined);
  return found && designsFor(kind).includes(found) ? found : null;
};

/** A piece in the design and colours asked for. What a kind doesn't take is left alone; a design that would take more floor keeps to the space the piece has. */
function withLook(item: Furniture, asked: { design: string | null; colour: RoomDesign["looks"][number]["colour"]; worktop: RoomDesign["looks"][number]["worktop"] }, placed = false): Furniture {
  const design = designFor(item.kind, asked.design);
  const next = { ...item };
  if (design && placed) next.design = design.id;
  else if (design) {
    const changes = designChanges(item, design);
    const grows = (changes.width ?? item.width) > item.width + 0.05 || (changes.depth ?? item.depth) > item.depth + 0.05;
    Object.assign(next, grows && FURNITURE_CATALOG[item.kind].mount === "floor" ? { height: changes.height ?? item.height } : changes, { design: design.id });
  }
  if (asked.colour && COLOURED_PART[item.kind]) next.colour = asked.colour;
  if (asked.worktop && hasWorktop(item.kind)) next.top = asked.worktop;
  return next;
}

/** A design in a line, for keeping the next rooms in step with it. */
export function designInShort(name: string, d: RoomDesign): string {
  const pieces = [...d.looks, ...d.extras].slice(0, 6).map((p) => `${p.kind}${p.design ? ` ${p.design}` : ""}${p.colour ? ` ${p.colour}` : ""}${p.worktop ? ` ${p.worktop} top` : ""}`);
  return `${name}: ${d.style}, ${d.walls} walls, ${d.floor.tone ? `${d.floor.tone} ` : ""}${d.floor.material} floor${d.fittings?.length ? `, ${d.fittings.map((f) => `${f.choice} ${f.part}`).join(", ")}` : ""}${pieces.length ? `; ${pieces.join(", ")}` : ""}`.slice(0, 600);
}
