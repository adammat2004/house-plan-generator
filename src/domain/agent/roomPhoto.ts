import { z } from "zod";
import { applyCommand, type PlanCommand, type RoomChanges } from "../commands";
import { roomAtPoint, roomWalls, type Side, SIDE_NORMAL } from "../design/analysis";
import { COLOURED_PART, FURNITURE_CATALOG, hasWorktop, mountOf } from "../furniture/catalog";
import { mountedSpot } from "../furniture/mounted";
import { furnitureRect, rectOverlapArea, rotationFacing, clearanceRect } from "../furniture/geometry";
import { furnitureInRoom, rectInRoom, roomContext, type Placement, type RoomContext, occupy } from "../furniture/layout";
import { deriveLevelGeometry } from "../geometry/derive";
import { roundToPrecision } from "../geometry/numeric";
import { levelKeepOut } from "../geometry/stairs";
import type { Rect } from "../geometry/vector";
import { FURNITURE_COLOUR_SWATCH, takesFloorTone, WORKTOP_SWATCH } from "../interior/furnitureColours";
import { FITTING_CHOICES, fittingPickSchema, fittingsFrom, wholeFittings } from "../interior/fittings";
import { PAINT_SWATCH } from "../interior/paint";
import { levelOf } from "../plan/levels";
import { isGeneratedRoomName, ROOM_TYPE_LABEL, suggestRoomName } from "../plan/rooms";
import { FLOOR_MATERIALS, FLOOR_TONES, FURNITURE_COLOURS, FURNITURE_KINDS, INTERIOR_STYLES, PAINT_COLOURS, WORKTOP_MATERIALS } from "../plan/schema";
import type { Furniture, FurnitureKind, FurnitureRotation, Id, Level, PlanDocument, Point2, RoomType } from "../plan/types";
import { placeOpening } from "./tools";

/**
 * A photo of a room, read into what the plan can hold, and built in a room
 * of the house: its furniture where the photo has it, in its colours, and
 * its walls, floor and style. Claude fills the reading in with the
 * assistant's build_room_from_photo tool. Places are fractions of the photo's
 * room, never plan coordinates; this module turns the photo to suit the
 * room (which wall is the photo's back wall), then puts each piece in the
 * nearest place it can really stand.
 */

export const PHOTO_WALLS = ["back", "left", "right", "front"] as const;
export type PhotoWall = (typeof PHOTO_WALLS)[number];

const PHOTO_ROOM_TYPES = ["living", "kitchen", "kitchen_dining", "dining", "bedroom", "bathroom", "wc", "utility", "hall", "office", "other"] as const;
const WINDOW_SIZES = { small: { height: 0.8, sillHeight: 1.2 }, standard: { height: 1.2, sillHeight: 0.9 }, tall: { height: 1.5, sillHeight: 0.6 }, full_height: { height: 2.1, sillHeight: 0 } } as const;

export const roomPhotoSchema = z.object({
  roomType: z.enum(PHOTO_ROOM_TYPES).describe("What the photo's room is. An open kitchen with a dining table is kitchen_dining."),
  widthM: z.number().describe("Your estimate of the room's width across the photo, left wall to right wall, in metres. Judge by known sizes: a door is 2 m high, base units 0.6 m each, a three-seat sofa 2.1 m."),
  depthM: z.number().describe("Your estimate of its depth, from about where the camera stands to the back wall, in metres."),
  style: z.enum(INTERIOR_STYLES),
  walls: z.enum(PAINT_COLOURS).describe("The nearest paint to most of the walls. chalk is white, linen warm beige, stone light grey, sky pale blue, clay terracotta, forest dark green."),
  floor: z.object({
    material: z.enum(FLOOR_MATERIALS).describe("timber is herringbone or parquet; boards is straight wood boards or laminate."),
    tone: z.enum(FLOOR_TONES).nullable().describe("Only for wood and vinyl: pale, grey or dark. Null for ordinary oak, or any other material."),
  }),
  fittings: z.array(fittingPickSchema).describe(`In a kitchen or a bathroom, the fitted parts you can see, each as the nearest choice; empty elsewhere. doors are the cupboard doors, metal the taps and handles, wallUnits what hangs over the worktop, tiles and tileHeight a bathroom's walls. ${FITTING_CHOICES}.`),
  windows: z
    .array(z.object({ wall: z.enum(PHOTO_WALLS), along: z.number(), widthM: z.number(), size: z.enum(["small", "standard", "tall", "full_height"]) }))
    .describe("Each window or glazed door you can see. along: where its middle is, as for furniture: x for one in the back or front wall, y for one in a side wall."),
  furniture: z
    .array(
      z.object({
        kind: z.enum(FURNITURE_KINDS),
        x: z.number().describe("Where the middle of the piece is across the room: 0 at the left wall, 1 at the right wall. Think of the floor seen from above, not of the picture."),
        y: z.number().describe("Where its middle is in depth: 0 nearest the camera, 1 at the back wall."),
        against: z.enum(PHOTO_WALLS).nullable().describe("The wall its back stands against; null when it stands free."),
        faces: z.enum(PHOTO_WALLS).nullable().describe("For a free-standing piece, the wall its front looks towards: a sofa turned to the camera faces front. For a table or island, the wall a long side faces. Null when against a wall."),
        widthM: z.number().nullable().describe("Its width along its front. Always give it for kitchen units, islands, worktops, wardrobes and shelving; null for a usual size."),
        colour: z.enum(FURNITURE_COLOURS).nullable().describe("The fabric of sofas, chairs and beds (the bedding); the doors of kitchen units and wardrobes; the wood of tables and storage; a fridge's front."),
        top: z.enum(WORKTOP_MATERIALS).nullable().describe("The worktop, for kitchen_run, kitchen_island and worktop only."),
      }),
    )
    .describe("Every piece you can see that the app has, biggest first, one entry each."),
  notMatched: z.array(z.string()).describe("What defines the room but has no field here (a corner sofa, a fireplace, wallpaper), as short plain phrases; at most six. Leave out curtains, splashbacks and extractor hoods, which the app adds itself, and doors, which stay as they are."),
});

export type RoomPhotoReading = z.infer<typeof roomPhotoSchema>;
type PhotoPiece = RoomPhotoReading["furniture"][number];

export type RoomPhotoResult =
  | { ok: false; message: string }
  | { ok: true; document: PlanDocument; matched: string[]; skipped: string[]; /** Ids of the pieces placed. */ placed: Id[] };

const MAX_PIECES = 30;
/** Pieces made to any length; the rest keep near their usual size, so their models still suit them. */
const ANY_LENGTH = new Set<FurnitureKind>(["kitchen_run", "kitchen_island", "worktop", "wardrobe", "shelving"]);
const KITCHEN = new Set<FurnitureKind>(["kitchen_run", "worktop", "fridge", "washing_machine", "kitchen_island"]);
const STEP = 0.05;
/** What leaving a piece out counts for when choosing which way round the photo goes. */
const MISSING = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: number | null | undefined, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const words = (s: string) => s.replace(/_/g, " ");

/** Which way round the photo goes in the room: the compass side its back wall is, and whether it's flipped left to right. */
interface Turned {
  back: Side;
  mirrored: boolean;
}

const RIGHT_OF: Record<Side, Side> = { north: "east", east: "south", south: "west", west: "north" };
const OPPOSITE: Record<Side, Side> = { north: "south", south: "north", east: "west", west: "east" };

function sideOfWall(wall: PhotoWall, t: Turned): Side {
  if (wall === "back") return t.back;
  if (wall === "front") return OPPOSITE[t.back];
  const right = t.mirrored ? OPPOSITE[RIGHT_OF[t.back]] : RIGHT_OF[t.back];
  return wall === "right" ? right : OPPOSITE[right];
}

/** The room's size as the photo is turned: across it, and into it. */
function spans(b: Rect, t: Turned): { across: number; into: number } {
  const [w, d] = [b.maxX - b.minX, b.maxY - b.minY];
  return t.back === "north" || t.back === "south" ? { across: w, into: d } : { across: d, into: w };
}

/** The plan direction of a move in the photo's room, in metres right and towards the back. */
function direction(t: Turned, right: number, back: number): Point2 {
  const r = SIDE_NORMAL[sideOfWall("right", t)];
  const b = SIDE_NORMAL[t.back];
  return { x: r.x * right + b.x * back, y: r.y * right + b.y * back };
}

function pointIn(b: Rect, t: Turned, x: number, y: number): Point2 {
  const { across, into } = spans(b, t);
  const d = direction(t, (clamp(finite(x, 0.5), 0, 1) - 0.5) * across, (clamp(finite(y, 0.5), 0, 1) - 0.5) * into);
  return { x: (b.minX + b.maxX) / 2 + d.x, y: (b.minY + b.maxY) / 2 + d.y };
}

interface Sized {
  piece: PhotoPiece;
  index: number;
  widths: number[];
  depth: number;
}

/** The widths to try for a piece, best first. */
function sizes(piece: PhotoPiece, index: number, reading: RoomPhotoReading, b: Rect, t: Turned): Sized {
  const spec = FURNITURE_CATALOG[piece.kind];
  const asked = finite(piece.widthM, spec.width);
  if (!ANY_LENGTH.has(piece.kind)) {
    const near = clamp(asked, spec.width * 0.8, spec.width * 1.3);
    // A dining set's width is for its chairs, which the model misjudges; the usual one is right.
    const widths = piece.kind.startsWith("dining_set") ? [spec.width] : [near, spec.width, spec.width * 0.8];
    return { piece, index, widths: [...new Set(widths.map(roundToPrecision))], depth: spec.depth };
  }
  const across = piece.against === "left" || piece.against === "right";
  const photoWall = Math.max(1, finite(across ? reading.depthM : reading.widthM, 4));
  const room = spans(b, t);
  const wall = across ? room.into : room.across;
  // Units that fill the photo's wall fill this one, however long it is.
  const wanted = clamp(piece.against && asked >= photoWall * 0.85 ? wall : asked, 0.6, 7);
  const widths = [wanted];
  for (let w = Math.floor(wanted / 0.3) * 0.3; w >= Math.max(0.6, Math.min(wanted, spec.width) * 0.5) - 1e-6; w -= 0.3) widths.push(w);
  return { piece, index, widths: [...new Set(widths.map(roundToPrecision))], depth: spec.depth };
}

/** Room taken and given while laying the photo out. */
interface Laid extends Placement {
  piece: PhotoPiece;
  rect: Rect;
}

/** Whether a piece may stand here at all: on the floor, clear of doors, stairs and other pieces, and not over a window if it's tall. */
function stands(ctx: RoomContext, laid: readonly Laid[], p: Placement): boolean {
  const body = furnitureRect(p);
  if (!rectInRoom(ctx, body)) return false;
  if (ctx.bodies.some((r) => rectOverlapArea(body, r) > 1e-4) || laid.some((l) => rectOverlapArea(body, l.rect) > 1e-4)) return false;
  if (ctx.doorZones.some((r) => rectOverlapArea(body, r) > 1e-3)) return false;
  return !ctx.windows.some((w) => p.height > w.sill + 0.25 && rectOverlapArea(body, w.rect) > 1e-3);
}

/** How much a place gets in the way of using this piece and the ones already there, as metres of misplacement. */
function crowding(ctx: RoomContext, laid: readonly Laid[], p: Placement): number {
  const body = furnitureRect(p);
  const front = clearanceRect(p, FURNITURE_CATALOG[p.kind].clearance);
  let cost = 0;
  for (const l of laid) {
    const theirs = clearanceRect(l, FURNITURE_CATALOG[l.kind].clearance);
    // Two lengths of units meet in a corner, which is how kitchens are built.
    const corner = KITCHEN.has(p.kind) && KITCHEN.has(l.kind) && p.kind !== "kitchen_island" && l.kind !== "kitchen_island";
    const weight = corner ? 0.1 : p.kind === "kitchen_island" || l.kind === "kitchen_island" ? 4 : 1.5;
    if (front) cost += weight * rectOverlapArea(front, l.rect);
    if (theirs) cost += weight * rectOverlapArea(theirs, body);
  }
  if (front && !rectInRoom(ctx, front)) cost += 0.5;
  return cost;
}

/** The nearest place to `target` with its back on the wall facing `side`. */
function onWall(ctx: RoomContext, laid: readonly Laid[], s: Sized, side: Side, target: number, nearEnd: "from" | "to" | null): { place: Placement; cost: number } | null {
  const { kind } = s.piece;
  const n = SIDE_NORMAL[side];
  const height = FURNITURE_CATALOG[kind].height;
  const rotation = rotationFacing(n);
  let best: { place: Placement; cost: number } | null = null;
  for (const width of s.widths) {
    for (const edge of ctx.edges) {
      if (edge.normal.x !== n.x || edge.normal.y !== n.y || edge.to - edge.from < width - 1e-6) continue;
      const [lo, hi] = [edge.from + width / 2, edge.to - width / 2];
      const across = edge.line - (edge.horizontal ? n.y : n.x) * (s.depth / 2);
      // Snug spots: the ends of the wall, and right beside what's there already.
      const snug = [lo, hi, ...laid.flatMap(({ rect: r }) => (edge.horizontal ? [r.minX - width / 2, r.maxX + width / 2] : [r.minY - width / 2, r.maxY + width / 2]))].filter((a) => a >= lo - 1e-6 && a <= hi + 1e-6);
      const want = nearEnd === "from" ? lo : nearEnd === "to" ? hi : clamp(target, lo, hi);
      const spots = [want, ...snug];
      for (let a = lo; a <= hi; a += STEP) spots.push(a);
      for (const a of spots) {
        const at = roundToPrecision(a);
        const off = Math.abs(at - want);
        // Losing length costs less than losing the piece.
        const shorter = (s.widths[0] - width) * 0.6;
        const tidy = KITCHEN.has(kind) && snug.some((x) => Math.abs(x - a) < 0.01) ? 0.5 : 0;
        const floor = off + shorter - tidy;
        if (best && floor >= best.cost) continue;
        const place: Placement = { kind, rotation, width, depth: s.depth, height, position: edge.horizontal ? { x: at, y: roundToPrecision(across) } : { x: roundToPrecision(across), y: at } };
        if (!stands(ctx, laid, place)) continue;
        const cost = floor + crowding(ctx, laid, place);
        if (!best || cost < best.cost) best = { place, cost };
      }
    }
  }
  return best;
}

/** The nearest place to `target` out on the floor. */
function onFloor(ctx: RoomContext, laid: readonly Laid[], s: Sized, rotation: FurnitureRotation, target: Point2): { place: Placement; cost: number } | null {
  const { kind } = s.piece;
  const height = FURNITURE_CATALOG[kind].height;
  let best: { place: Placement; cost: number } | null = null;
  const reach = 2.5;
  for (const width of s.widths) {
    const shorter = (s.widths[0] - width) * 0.6;
    for (let dx = -reach; dx <= reach; dx += 0.1) {
      for (let dy = -reach; dy <= reach; dy += 0.1) {
        const floor = Math.hypot(dx, dy) + shorter;
        if (best && floor >= best.cost) continue;
        const place: Placement = { kind, rotation, width, depth: s.depth, height, position: { x: roundToPrecision(target.x + dx), y: roundToPrecision(target.y + dy) } };
        if (!stands(ctx, laid, place)) continue;
        const cost = floor + crowding(ctx, laid, place);
        if (!best || cost < best.cost) best = { place, cost };
      }
    }
  }
  return best;
}

interface Layout {
  laid: Laid[];
  missing: PhotoPiece[];
  cost: number;
}

/** Lays the photo's furniture out one way round. */
function layOut(ctx: RoomContext, reading: RoomPhotoReading, t: Turned): Layout {
  const b = ctx.bounds;
  const photo = { w: clamp(finite(reading.widthM, 4), 1.5, 15), d: clamp(finite(reading.depthM, 4), 1.5, 15) };
  const laid: Laid[] = [];
  const missing: PhotoPiece[] = [];
  let cost = 0;
  const area = (p: PhotoPiece) => Math.max(finite(p.widthM, 0), FURNITURE_CATALOG[p.kind].width) * FURNITURE_CATALOG[p.kind].depth;
  // What stands against a wall goes first, biggest first; what's out on the floor is then placed by it.
  const order = reading.furniture
    .filter((p) => mountOf(p.kind) === "floor")
    .slice(0, MAX_PIECES)
    .map((piece, index) => sizes(piece, index, reading, b, t))
    .sort((p, q) => Number(!p.piece.against) - Number(!q.piece.against) || area(q.piece) - area(p.piece) || p.index - q.index);
  for (const s of order) {
    const { piece } = s;
    const big = area(piece) > 0.7 ? 1 : 0.5;
    let spot: { place: Placement; cost: number } | null = null;
    if (piece.against) {
      const side = sideOfWall(piece.against, t);
      const target = pointIn(b, t, piece.x, piece.y);
      const horizontal = side === "north" || side === "south";
      const alongPhoto = piece.against === "back" || piece.against === "front" ? { at: clamp(finite(piece.x, 0.5), 0, 1), length: photo.w, end: sideOfWall("right", t) } : { at: clamp(finite(piece.y, 0.5), 0, 1), length: photo.d, end: t.back };
      const half = finite(piece.widthM, FURNITURE_CATALOG[piece.kind].width) / 2;
      const [gapStart, gapEnd] = [alongPhoto.at * alongPhoto.length - half, (1 - alongPhoto.at) * alongPhoto.length - half];
      // In a corner in the photo, so in the corner here. The photo's near end is where the picture stops, not a corner.
      const corner = Math.min(gapStart, gapEnd) > 0.25 ? null : gapEnd <= gapStart ? "end" : piece.against === "left" || piece.against === "right" ? null : "start";
      const endIsTo = alongPhoto.end === "north" || alongPhoto.end === "east";
      spot = onWall(ctx, laid, s, side, horizontal ? target.x : target.y, corner ? ((corner === "end") === endIsTo ? "to" : "from") : null);
      if (!spot) {
        // No room on its own wall: the nearest other wall is better than leaving it out.
        for (const other of [RIGHT_OF[side], OPPOSITE[RIGHT_OF[side]], OPPOSITE[side]]) {
          const h = other === "north" || other === "south";
          const found = onWall(ctx, laid, s, other, h ? target.x : target.y, null);
          if (found && (!spot || found.cost + 2 < spot.cost)) spot = { place: found.place, cost: found.cost + 2 };
        }
      }
    } else {
      const facing = SIDE_NORMAL[sideOfWall(piece.faces ?? "front", t)];
      // Kept as far from the nearest piece as in the photo, so a coffee table stays by its sofa in a bigger room.
      const metres = (p: PhotoPiece) => ({ x: clamp(finite(p.x, 0.5), 0, 1) * photo.w, y: clamp(finite(p.y, 0.5), 0, 1) * photo.d });
      const own = metres(piece);
      const beside = laid
        .map((l) => ({ l, d: { x: own.x - metres(l.piece).x, y: own.y - metres(l.piece).y } }))
        .sort((p, q) => Math.hypot(p.d.x, p.d.y) - Math.hypot(q.d.x, q.d.y))[0];
      let target = pointIn(b, t, piece.x, piece.y);
      if (beside && Math.hypot(beside.d.x, beside.d.y) < 2.6) {
        const d = direction(t, beside.d.x, beside.d.y);
        target = { x: beside.l.position.x + d.x, y: beside.l.position.y + d.y };
      }
      const rotation = rotationFacing({ x: -facing.x, y: -facing.y });
      spot = onFloor(ctx, laid, s, rotation, target);
      if (!spot) {
        const turned = onFloor(ctx, laid, s, ((rotation + 90) % 360) as FurnitureRotation, target);
        if (turned) spot = { place: turned.place, cost: turned.cost + 0.7 };
      }
    }
    if (!spot) {
      missing.push(piece);
      cost += MISSING * big;
      continue;
    }
    laid.push({ ...spot.place, piece, rect: furnitureRect(spot.place) });
    cost += Math.max(0, spot.cost) * big;
  }
  return { laid, missing, cost };
}

/** How badly the room's own windows and shape disagree with the photo, one way round. */
function misfit(level: Level, roomId: Id, b: Rect, reading: RoomPhotoReading, t: Turned): number {
  const walls = roomWalls(level, roomId);
  const lit = (side: Side) => walls.some((w) => w.side === side && w.external && windowsOn(level, w.wallId, w.from, w.to).length > 0);
  let cost = 0;
  for (const wall of PHOTO_WALLS) {
    const side = sideOfWall(wall, t);
    const wanted = reading.windows.some((w) => w.wall === wall);
    if (wanted && !lit(side)) cost += walls.some((w) => w.side === side && w.external) ? 1 : 2.5;
    // The wall behind the camera isn't in the photo, so nothing is known of it.
    if (!wanted && wall !== "front" && lit(side)) cost += 0.7;
  }
  const { across, into } = spans(b, t);
  const ratio = clamp(finite(reading.widthM, 4), 1.5, 15) / clamp(finite(reading.depthM, 4), 1.5, 15);
  return cost + Math.abs(Math.log(across / into / ratio)) * 1.2 + (t.mirrored ? 2 : 0);
}

function windowsOn(level: Level, wallId: Id, from: number, to: number) {
  const axis = deriveLevelGeometry(level).axes.get(wallId);
  if (!axis) return [];
  const line = axis.orientation === "horizontal" ? axis.dir.x : axis.dir.y;
  const start = line > 0 ? axis.min : axis.max;
  return Object.values(level.openings).filter((o) => o.wallId === wallId && o.kind === "window" && start + line * (o.offset + o.width / 2) > from && start + line * (o.offset + o.width / 2) < to);
}

/** Room types near enough that the photo doesn't change what the room is for. */
const SAME_USE: Partial<Record<RoomType, readonly RoomType[]>> = {
  kitchen: ["kitchen", "kitchen_dining"],
  bedroom: ["bedroom", "primary_bedroom"],
  bathroom: ["bathroom", "ensuite"],
};

/**
 * Builds the photo's room in a room of the plan. It replaces what stands
 * there, so building the same photo twice is the same as once. The room's
 * walls and doors stay; windows are only ever added, on outside walls.
 * What can't be made is skipped with a reason and the rest still goes in.
 */
export function buildRoomFromPhoto(document: PlanDocument, roomId: Id, reading: RoomPhotoReading, idPrefix: string): RoomPhotoResult {
  const level = levelOf(document, roomId);
  const room = level?.rooms[roomId];
  if (!level || !room) return { ok: false, message: `There is no room with id "${roomId}". Use an id from the plan summary.` };
  if (room.locked) return { ok: false, message: `${room.name} is pinned. Unpin it to build the photo there.` };
  const matched: string[] = [];
  const skipped: string[] = [];
  let doc = document;
  let step = 0;
  const run = (command: PlanCommand): string | null => {
    const result = applyCommand(doc, { ...command, idPrefix: `${idPrefix}s${step++}-` });
    if (!result.ok) return result.issues[0]?.message ?? "it couldn't be changed";
    doc = result.document;
    return null;
  };
  const here = () => levelOf(doc, roomId)!;
  const context = () => roomContext(here(), roomId, new Set(furnitureInRoom(here(), roomId).map((f) => f.id)), levelKeepOut(doc, level.id));

  const first = context();
  if (!first) return { ok: false, message: `${room.name} isn't a closed room on the plan.` };

  // Which way round: every way is laid out, and the one that keeps most of the photo wins.
  const ways = (["north", "east", "south", "west"] as const).flatMap((back) => [false, true].map((mirrored): Turned => ({ back, mirrored })));
  const turned = ways.map((t) => ({ t, cost: misfit(level, roomId, first.bounds, reading, t) + layOut(first, reading, t).cost })).sort((p, q) => p.cost - q.cost)[0].t;

  // Use, paint, floor and style.
  const use = reading.roomType as RoomType;
  const changesUse = use !== "other" && !(SAME_USE[use] ?? [use]).includes(room.type) && !(use === "kitchen" && room.type === "kitchen_dining");
  const tone = takesFloorTone(reading.floor.material) ? reading.floor.tone : null;
  const changes: RoomChanges = { wallColour: reading.walls, floorMaterial: reading.floor.material, floorTone: tone, interiorStyle: reading.style, fittings: wholeFittings(fittingsFrom(reading.fittings)) };
  if (changesUse) {
    changes.type = use;
    if (isGeneratedRoomName(room.name, room.type) || room.name === ROOM_TYPE_LABEL[room.type]) changes.name = suggestRoomName(level, roomId, use);
  }
  const refused = run({ type: "updateRoom", roomId, changes });
  if (refused) return { ok: false, message: refused };
  if (changesUse) matched.push(`the room is now ${/^[aeiou]/i.test(ROOM_TYPE_LABEL[use]) ? "an" : "a"} ${ROOM_TYPE_LABEL[use].toLowerCase()}`);
  matched.push(`${PAINT_SWATCH[reading.walls].words} walls`, `${tone ? `${tone} ` : ""}${FLOOR_WORDS[reading.floor.material]}`);

  // Windows the photo has where this room has none.
  let made = 0;
  for (const wall of PHOTO_WALLS) {
    const wanted = reading.windows.filter((w) => w.wall === wall).slice(0, 4);
    if (!wanted.length) continue;
    const side = sideOfWall(wall, turned);
    const outside = roomWalls(here(), roomId).filter((w) => w.side === side && w.external);
    const where = wall === "front" ? "behind the camera" : wall === "back" ? "on the far wall" : `on the ${wall}`;
    if (!outside.length) {
      skipped.push(`the window ${where} (that isn't an outside wall here)`);
      continue;
    }
    if (outside.some((w) => windowsOn(here(), w.wallId, w.from, w.to).length)) continue;
    const before = made;
    for (const w of wanted) {
      const host = [...outside].sort((p, q) => q.to - q.from - (p.to - p.from))[0];
      const sideways = wall === "left" || wall === "right";
      const at = pointIn(first.bounds, turned, sideways ? 0.5 : w.along, sideways ? w.along : 0.5);
      const c = side === "north" || side === "south" ? at.x : at.y;
      for (const width of [clamp(finite(w.widthM, 1.2), 0.5, 3), 1.2, 0.8]) {
        const near = [Math.max(host.from, c - width / 2 - 0.25), Math.min(host.to, c + width / 2 + 0.25)] as const;
        const spot = (near[1] - near[0] > width ? placeOpening(here(), host.wallId, near[0], near[1], width, null) : null) ?? placeOpening(here(), host.wallId, host.from, host.to, width, null);
        if (!spot) continue;
        const { height, sillHeight } = WINDOW_SIZES[w.size];
        const id = `${idPrefix}win${made}`;
        if (run({ type: "addOpening", opening: { id, wallId: host.wallId, kind: "window", offset: spot.offset, width: roundToPrecision(width), height, sillHeight } })) continue;
        made++;
        break;
      }
    }
    if (made === before) skipped.push(`the window ${where} (no room for it in that wall)`);
  }
  if (made) matched.push(made === 1 ? "a window where the photo has one" : `${made} windows where the photo has them`);

  // The furniture, now the windows are in.
  const { laid, missing } = layOut(context() ?? first, reading, turned);
  const add = laid.map(
    (p, i): Furniture => ({
      id: `${idPrefix}f${i + 1}`,
      kind: p.kind,
      position: p.position,
      rotation: p.rotation,
      width: p.width,
      depth: p.depth,
      height: p.height,
      ...(p.piece.colour && COLOURED_PART[p.kind] ? { colour: p.piece.colour } : {}),
      ...(p.piece.top && hasWorktop(p.kind) ? { top: p.piece.top } : {}),
    }),
  );
  const inside = add.filter((f) => roomAtPoint(here(), f.position) === roomId);
  // Rugs, lamps, pictures and the like then go with what's there, whatever way round it ended up.
  const dressed = context();
  if (dressed) {
    for (const f of inside) occupy(dressed, f);
    for (const piece of reading.furniture.slice(0, MAX_PIECES).filter((p) => mountOf(p.kind) !== "floor")) {
      const spot = mountedSpot(dressed, inside, piece.kind);
      if (!spot) {
        missing.push(piece);
        continue;
      }
      occupy(dressed, spot);
      inside.push({ ...spot, id: `${idPrefix}m${inside.length}` });
    }
  }
  const remove = furnitureInRoom(here(), roomId).map((f) => f.id);
  const failed = run({ type: "replaceFurniture", levelId: level.id, remove, add: inside });
  if (failed) return { ok: false, message: failed };
  matched.push(...pieceWords(inside));
  if (turned.mirrored && laid.some((p) => p.piece.against === "left" || p.piece.against === "right" || Math.abs(p.piece.x - 0.5) > 0.15)) skipped.push("left and right as in the photo (it fits this room better the other way round)");
  for (const [kind, n] of counted(missing.map((p) => p.kind))) skipped.push(`${n > 1 ? `${n} × ` : "the "}${FURNITURE_CATALOG[kind].label.toLowerCase()} (no space for ${n > 1 ? "them" : "it"} in this room)`);
  for (const note of reading.notMatched.slice(0, 6)) if (note.trim()) skipped.push(note.trim());
  return { ok: true, document: doc, matched, skipped, placed: inside.map((f) => f.id) };
}

const FLOOR_WORDS: Record<(typeof FLOOR_MATERIALS)[number], string> = {
  timber: "herringbone wood floor",
  boards: "wood board floor",
  tile: "tiled floor",
  stone: "stone floor",
  carpet: "carpet",
  concrete: "polished concrete floor",
  vinyl: "vinyl floor",
};

function counted<T>(items: T[]): Map<T, number> {
  const out = new Map<T, number>();
  for (const i of items) out.set(i, (out.get(i) ?? 0) + 1);
  return out;
}

/** "navy kitchen units with marble worktops", "2 grey armchairs". */
function pieceWords(items: Furniture[]): string[] {
  const phrase = (f: Furniture) => {
    const label = f.kind === "tv_unit" ? "TV unit" : FURNITURE_CATALOG[f.kind].label.toLowerCase();
    return `${f.colour ? `${FURNITURE_COLOUR_SWATCH[f.colour].label.toLowerCase()} ` : ""}${label}${f.top ? ` with ${words(WORKTOP_SWATCH[f.top].label).toLowerCase()} on top` : ""}`;
  };
  return [...counted(items.map(phrase))].map(([p, n]) => (n > 1 ? `${n} × ${p}` : p));
}
