import { z } from "zod";
import { FURNITURE_CATALOG } from "../furniture/catalog";
import { furnitureInRoom } from "../furniture/layout";
import { deriveLevelGeometry } from "../geometry/derive";
import { analyzeEnvelope } from "../geometry/envelope";
import { classifyOutline, FAMILY_WORD } from "../geometry/outline";
import { describeOutline } from "../geometry/outlineDescription";
import { ROOM_TYPE_LABEL } from "../plan/rooms";
import { FLOOR_MATERIALS, FURNITURE_KINDS, ROOM_TYPES, PAINT_COLOURS } from "../plan/schema";
import { PAINT_SWATCH } from "../interior/paint";
import { floorsListed, storeysWord } from "../plan/levels";
import type { Id, Level, PlanDocument } from "../plan/types";
import { effectiveRoofPitch, takesWallColour } from "../project/exterior";
import { DOOR_COLOURS, EXTERIOR_FINISHES, EXTERIOR_STYLES, FRAME_FINISHES, EAVES, GABLE_FACINGS, ROOF_PROFILES, TRIMS, WALL_COLOURS, INTERIOR_STYLES, ROOF_FINISHES, ROOF_FORMS, type Appearance, type InteriorStyle } from "../project/schema";
import { BALUSTRADES, ELEMENT_KINDS, ELEMENT_ROOFS, GARAGE_ROOFS, GROUND_KINDS, GROUND_STYLE_IDS, GROUND_SURFACES, PORCH_STYLES, SECTION_ROOF_FORMS, WINDOW_STYLES } from "../exterior/catalog";
import { groundsOf, groundStyle, groundSurface } from "../exterior/grounds";
import { extensionParts, houseOutline } from "../exterior/extensions";
import { roomConnections, roomRegion } from "./analysis";
import { exteriorFacts, HOUSE_SIDES, type HouseSide } from "./exteriorFacts";

/**
 * A request to turn a 3D render of a room (or the house) into a realistic
 * photo. Only structured facts about the view travel with the image, so the
 * server writes the prompt itself and the image route can't be used as a
 * general-purpose image generator.
 */

/** Base64 of a JPEG of at most about 1.2 MB. */
export const MAX_IMAGE_BYTES = 1_200_000;
const MAX_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

export const DEFAULT_INTERIOR_STYLE: InteriorStyle = "warm_minimal";

const roomViewSchema = z.object({
  kind: z.literal("room"),
  roomType: z.enum(ROOM_TYPES),
  area: z.number().min(0).max(1000),
  furniture: z.array(z.enum(FURNITURE_KINDS)).max(60),
  windows: z.number().int().min(0).max(30),
  gardenDoors: z.boolean(),
  floor: z.enum(FLOOR_MATERIALS).nullable(),
  /** Paint on the walls, when the room has its own. */
  wall: z.enum(PAINT_COLOURS).optional(),
  /** The room's own interior style, when it differs from the house's. */
  style: z.enum(INTERIOR_STYLES).optional(),
});

const storeysSchema = z.number().int().min(1).max(3);

const aerialViewSchema = z.object({
  kind: z.literal("aerial"),
  rooms: z.array(z.enum(ROOM_TYPES)).max(40),
  area: z.number().min(0).max(5000),
  /** Absent for a single storey. */
  storeys: storeysSchema.optional(),
});

export const EXTERIOR_ANGLES = ["front", "rear", "aerial"] as const;
export const EXTERIOR_LIGHTS = ["day", "dusk"] as const;
export type ExteriorAngle = (typeof EXTERIOR_ANGLES)[number];
export type ExteriorLight = (typeof EXTERIOR_LIGHTS)[number];

const exteriorViewSchema = z.object({
  kind: z.literal("exterior"),
  exterior: z.enum(EXTERIOR_FINISHES),
  frames: z.enum(FRAME_FINISHES),
  roof: z.enum(ROOF_FINISHES),
  /** Absent for a flat roof, as before pitched roofs. */
  roofForm: z.enum(ROOF_FORMS).optional(),
  storeys: storeysSchema,
  /** The outline's family when the house isn't a rectangle. */
  shape: z.enum(["L", "T", "U", "Z", "custom"]).optional(),
  /** The architectural style asked for; absent for none in particular. */
  style: z.enum(EXTERIOR_STYLES).optional(),
  /** Absent for the finish's own colour. */
  wallColour: z.enum(WALL_COLOURS).optional(),
  doorColour: z.enum(DOOR_COLOURS).optional(),
  /** Degrees; absent for a flat roof or the default pitch. */
  roofPitch: z.number().min(15).max(55).optional(),
  /** Which way a gabled roof's ends face; absent for the longer way. */
  gableFacing: z.enum(GABLE_FACINGS).optional(),
  roofProfile: z.enum(ROOF_PROFILES).optional(),
  eaves: z.enum(EAVES).optional(),
  trim: z.enum(TRIMS).optional(),
  /** Absent for the front, in daylight. */
  angle: z.enum(EXTERIOR_ANGLES).optional(),
  light: z.enum(EXTERIOR_LIGHTS).optional(),
  /** Sides or floors faced differently from the rest (the walls' own finishes); absent when none are. */
  facings: z
    .array(z.object({ where: z.enum(HOUSE_SIDES), floor: z.enum(["ground", "upper"]).optional(), part: z.boolean().optional(), finish: z.enum(EXTERIOR_FINISHES), colour: z.enum(WALL_COLOURS).optional() }))
    .max(8)
    .optional(),
  /** The windows' style when it isn't plain casements. */
  windowStyle: z.enum(WINDOW_STYLES).optional(),
  shutters: z.boolean().optional(),
  /** Bay windows and garage doors, by the side they're on. */
  features: z.array(z.object({ kind: z.enum(["bay", "garage"]), where: z.enum(HOUSE_SIDES), floor: z.enum(["ground", "upper"]) })).max(8).optional(),
  /** Porches, chimneys, dormers and balconies, by the side they're on. */
  elements: z
    .array(z.object({ kind: z.enum(ELEMENT_KINDS), where: z.enum(HOUSE_SIDES), roof: z.enum(ELEMENT_ROOFS).optional(), finish: z.enum(EXTERIOR_FINISHES).optional(), balustrade: z.enum(BALUSTRADES).optional(), style: z.enum(PORCH_STYLES).optional() }))
    .max(16)
    .optional(),
  /** Patios, driveways, pools and everything else in the garden, by the side of the house they're on. */
  garden: z
    .array(z.object({ kind: z.enum(GROUND_KINDS), where: z.enum(HOUSE_SIDES), surface: z.enum(GROUND_SURFACES).optional(), roof: z.enum(GARAGE_ROOFS).optional(), style: z.enum(GROUND_STYLE_IDS).optional() }))
    .max(24)
    .optional(),
  /** Extensions, and wings with a roof of their own, by the side they reach out on. */
  sections: z
    .array(z.object({ kind: z.enum(["extension", "wing"]), where: z.enum(HOUSE_SIDES), roof: z.enum(SECTION_ROOF_FORMS), covering: z.enum(ROOF_FINISHES), storeys: z.number().int().min(2).max(3).optional() }))
    .max(8)
    .optional(),
});

export const renderRequestSchema = z.object({
  view: z.discriminatedUnion("kind", [roomViewSchema, exteriorViewSchema, aerialViewSchema]),
  style: z.enum(INTERIOR_STYLES),
  /** The 3D render, base64 JPEG without a data: prefix. */
  image: z.string().min(100).max(MAX_BASE64).regex(/^[A-Za-z0-9+/]+=*$/),
});

export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type RenderView = RenderRequest["view"];
/** A camera put down on the plan: where it stands and the point it looks at, in plan metres. */
export interface CameraSpot {
  eye: { x: number; y: number };
  look: { x: number; y: number };
}

/** A view to picture: the house (with no angle or light, the original front/day photo), the house from above, or a room (from its own best spot, or one picked on the plan). */
export type StillTarget = { kind: "exterior"; angle?: ExteriorAngle; light?: ExteriorLight } | { kind: "aerial" } | { kind: "room"; roomId: Id; spot?: CameraSpot };

/** A plan's floors, or the one floor given. Photos of a house of one floor work exactly as they did for a Level. */
const floorsOf = (source: Level | PlanDocument): Level[] => ("levels" in source ? source.levels : [source]);
/** The basement as well, which has rooms to picture but no part in how the house looks. */
const insideOf = (source: Level | PlanDocument): Level[] => ("levels" in source ? floorsListed(source) : [source]);
const floorOfRoom = (source: Level | PlanDocument, roomId: Id): Level | undefined => insideOf(source).find((l) => roomId in l.rooms);

const SKIP: ReadonlySet<string> = new Set(["hall", "storage", "pantry", "garage", "unspecified", "other"]);
const ORDER: Record<string, number> = { living: 0, kitchen_dining: 1, kitchen: 2, dining: 3, pool: 3.2, cinema: 3.4, gym: 3.6, primary_bedroom: 4, games: 4.2, library: 4.4, spa: 4.6, wine_cellar: 5.5, playroom: 5.6, office: 5, bedroom: 6, bathroom: 7, ensuite: 8, utility: 9, wc: 10 };

/**
 * The views worth a photo, in the order they're rendered: the house from the
 * street, then living spaces, bedrooms and bathrooms. Halls, storage and
 * tiny rooms are left out.
 */
export function photoTargets(source: Level | PlanDocument, limit = 10): StillTarget[] {
  const rooms = insideOf(source)
    .flatMap((level) => Object.values(level.rooms).map((room) => ({ room, area: roomRegion(level, room.id)?.clearArea ?? 0 })))
    .filter(({ room, area }) => !SKIP.has(room.type) && area >= 3)
    .sort((a, b) => (ORDER[a.room.type] ?? 20) - (ORDER[b.room.type] ?? 20) || b.area - a.area || a.room.name.localeCompare(b.room.name, undefined, { numeric: true }));
  return [{ kind: "exterior" as const }, ...rooms.map(({ room }) => ({ kind: "room" as const, roomId: room.id }))].slice(0, limit);
}

const spotKey = (spot: CameraSpot) => [spot.eye.x, spot.eye.y, spot.look.x, spot.look.y].map((v) => Math.round(v * 100) / 100).join(",");

/** The exterior photo of one angle and light; front/day is the bare target. */
export function exteriorTarget(angle: ExteriorAngle = "front", light: ExteriorLight = "day"): Extract<StillTarget, { kind: "exterior" }> {
  return angle === "front" && light === "day" ? { kind: "exterior" } : { kind: "exterior", angle, light };
}

/** Every angle in both lights, front/day first. */
export const galleryTargets = (): Array<Extract<StillTarget, { kind: "exterior" }>> => EXTERIOR_ANGLES.flatMap((angle) => EXTERIOR_LIGHTS.map((light) => exteriorTarget(angle, light)));

const viewSuffix = (target: Extract<StillTarget, { kind: "exterior" }>) => (target.angle ?? "front") === "front" && (target.light ?? "day") === "day" ? "" : `:${target.angle ?? "front"}:${target.light ?? "day"}`;

export const targetKey = (target: StillTarget) =>
  target.kind === "room" ? (target.spot ? `${target.roomId}@${spotKey(target.spot)}` : target.roomId) : target.kind === "exterior" ? `exterior${viewSuffix(target)}` : target.kind;

/** The facts about a view that the prompt is written from. Null if the room has gone. */
export function renderViewFor(source: Level | PlanDocument, target: StillTarget, appearance: Appearance): RenderView | null {
  const floors = floorsOf(source);
  if (target.kind === "exterior") {
    const env = analyzeEnvelope(floors[0]);
    // A rectangle with a bay is still a rectangle in a photo.
    // Extensions are told apart from the house, so its shape is the shape without them.
    const family = floors[0].extensions ? classifyOutline(houseOutline(floors[0])?.ring ?? []) : null;
    const shape = family ? (family === "rectangle" ? undefined : family) : env.ok ? (describeOutline(env.info).shape ?? undefined) : undefined;
    // Walls with finishes of their own: the main facing is whatever covers most of the house, and the rest are named by side.
    const facts = exteriorFacts({ levels: floors }, appearance);
    const main = facts?.main;
    const own = main && (main.finish !== appearance.exterior || (main.colour ?? null) !== (appearance.wallColour && takesWallColour(appearance.exterior) ? appearance.wallColour : null));
    const detail = facts
      ? {
          ...(own ? { exterior: main.finish } : {}),
          ...(facts.accents.length ? { facings: facts.accents } : {}),
          ...(facts.windowStyle ? { windowStyle: facts.windowStyle } : {}),
          ...(facts.shutters ? { shutters: true } : {}),
          ...(facts.features.length ? { features: facts.features } : {}),
          ...(facts.elements.length ? { elements: facts.elements } : {}),
          ...(facts.garden.length ? { garden: facts.garden.slice(0, 24) } : {}),
          ...(facts.sections.length ? { sections: facts.sections } : {}),
        }
      : {};
    const colour = own ? main.colour : appearance.wallColour && takesWallColour(appearance.exterior) ? appearance.wallColour : undefined;
    return { kind: "exterior", exterior: appearance.exterior, frames: appearance.frames, roof: appearance.roof, ...(appearance.roofForm === "hipped" || appearance.roofForm === "gabled" ? { roofForm: appearance.roofForm } : {}), storeys: floors.length, ...(shape ? { shape } : {}), ...(appearance.exteriorStyle ? { style: appearance.exteriorStyle } : {}), ...(colour ? { wallColour: colour } : {}), ...(appearance.doorColour ? { doorColour: appearance.doorColour } : {}), ...(effectiveRoofPitch(appearance) !== undefined && appearance.roofPitch !== undefined ? { roofPitch: effectiveRoofPitch(appearance) } : {}), ...(appearance.roofForm === "gabled" && appearance.gableFacing ? { gableFacing: appearance.gableFacing } : {}), ...(appearance.roofProfile && appearance.roofForm === "hipped" ? { roofProfile: appearance.roofProfile } : {}), ...(appearance.eaves ? { eaves: appearance.eaves } : {}), ...(appearance.trim ? { trim: appearance.trim } : {}), ...(target.angle && target.angle !== "front" ? { angle: target.angle } : {}), ...(target.light && target.light !== "day" ? { light: target.light } : {}), ...detail };
  }
  if (target.kind === "aerial") {
    const rooms = floors.flatMap((level) => Object.values(level.rooms).map((r) => r.type));
    const area = floors.reduce((total, level) => total + Object.keys(level.rooms).reduce((sum, id) => sum + (roomRegion(level, id)?.clearArea ?? 0), 0), 0);
    return { kind: "aerial", rooms: rooms.slice(0, 40), area: Math.round(area), ...(floors.length > 1 ? { storeys: floors.length } : {}) };
  }
  const level = floorOfRoom(source, target.roomId);
  const room = level?.rooms[target.roomId];
  const region = level && roomRegion(level, target.roomId);
  if (!level || !room || !region) return null;
  const connections = roomConnections(level, target.roomId);
  return {
    kind: "room",
    roomType: room.type,
    area: Math.round(region.clearArea * 10) / 10,
    furniture: furnitureInRoom(level, target.roomId).map((f) => f.kind),
    windows: connections.filter((c) => c.kind === "window").length,
    gardenDoors: connections.some((c) => c.kind === "door" && c.target.kind === "garden"),
    floor: room.floorMaterial ?? null,
    ...(room.wallColour ? { wall: room.wallColour } : {}),
    ...(room.interiorStyle ? { style: room.interiorStyle } : {}),
  };
}

export const STYLE_WORDS: Record<InteriorStyle, string> = {
  modern: "clean modern interior, crisp white walls, matte black accents, contemporary furniture",
  scandinavian: "Scandinavian interior, pale oak, white walls, soft wool textiles, simple lines",
  warm_minimal: "warm minimalist interior, limewash walls, natural oak, linen, soft daylight",
  industrial: "industrial loft interior, exposed concrete, black steel, leather and dark timber",
  farmhouse: "modern farmhouse interior, painted panelling, rustic oak, warm brass, cosy textiles",
  coastal: "relaxed coastal interior, whitewashed timber, sand and sea-glass tones, rattan",
  cosy: "cosy interior, warm lamplight, boucle and chunky wool, soft rounded furniture, oak and terracotta tones",
  mid_century: "mid-century modern interior, walnut furniture on tapered legs, mustard, teal and tan leather, globe lights",
  traditional: "classic traditional interior, dark polished wood, carved and buttoned upholstery, patterned rugs, brass lamps",
};

const FLOOR_WORDS: Record<NonNullable<Extract<RenderView, { kind: "room" }>["floor"]>, string> = {
  timber: "herringbone oak floor",
  boards: "wide oak floorboards",
  tile: "large porcelain floor tiles",
  stone: "natural stone floor",
  carpet: "soft carpet",
  concrete: "polished concrete floor",
  vinyl: "vinyl plank floor",
};

const EXTERIOR_WORDS: Record<Extract<RenderView, { kind: "exterior" }>["exterior"], string> = {
  white_render: "smooth white render walls",
  brick: "red-brown brick walls",
  timber: "vertical timber cladding",
  dark_render: "charcoal render walls",
  painted_brick: "painted brick walls",
  stone: "natural coursed stone walls",
  weatherboard: "white painted horizontal weatherboard siding",
  limestone: "smooth pale limestone ashlar walls",
  charred_timber: "black charred vertical timber cladding",
  metal: "dark standing-seam metal walls",
  concrete: "fair-faced concrete walls",
  half_timbered: "walls of dark exposed oak framing with smooth rendered panels between",
  plaster_posts: "smooth lime-plaster walls between slim dark timber posts",
  logs: "walls of whole round logs",
};

const ANGLE_WORDS: Record<ExteriorAngle, string> = {
  front: "seen from the street, showing its front",
  rear: "seen from the back garden",
  aerial: "seen from above at an angle, as a drone would",
};

const LIGHT_WORDS: Record<ExteriorLight, string> = {
  day: "soft daylight",
  dusk: "warm dusk light, a deep blue sky and softly glowing lit windows",
};

const EXTERIOR_STYLE_WORDS: Record<(typeof EXTERIOR_STYLES)[number], string> = {
  contemporary: "a contemporary style with clean lines and large glazing",
  farmhouse: "a modern farmhouse style with simple forms, board details and a welcoming porch feel",
  cottage: "a cottage style with a cosy, traditional character",
  craftsman: "a craftsman style with exposed rafter tails, tapered porch posts and timber details",
  scandinavian: "a Scandinavian style with simple forms, natural timber and minimal detailing",
  mediterranean: "a Mediterranean style with warm tones, textured surfaces and shaded openings",
  traditional: "a traditional brick house with a classic proportioned facade and a sheltered front door",
  coastal: "a coastal style with pale painted walls, white trim and a light, breezy character",
  georgian: "a grand Georgian style, symmetrical, with tall sash windows and classical stone details",
  barn: "a modern barn style with one simple long form and large openings",
  neoclassical: "a neoclassical style, symmetrical, with columns, crisp mouldings, a cornice and a stone balustrade",
  chateau: "a French château style with a steep slate mansard, dormers and pale dressed stone",
  southern: "a Southern plantation style with full-height white columns and dark shutters",
  victorian: "a Victorian style with steep gables, bay windows, patterned brick and decorated bargeboards",
  tudor: "an English Tudor style with dark exposed oak framing, leaded windows and tall brick chimneys",
  alpine: "an Alpine ski chalet style with weathered timber, stone, carved balcony boards and deep snow-country eaves",
  log_cabin: "a mountain log lodge style with whole round logs and rugged stonework",
  japanese: "a traditional Japanese style with dark timber posts, white plaster, paper-screen windows and sweeping grey-tiled eaves",
  tropical: "a Balinese tropical villa style with deep thatch, warm timber and shaded open-air living",
  moroccan: "a Moroccan riad style with earthen plaster, arches, carved timber and patterned tiles",
  prairie: "a Prairie style with long horizontal lines, very deep eaves and bands of art-glass windows",
  mid_century: "a mid-century modern style with a thin floating roof, natural timber and generous glass",
};

const WALL_COLOUR_WORDS: Record<(typeof WALL_COLOURS)[number], string> = {
  white: "white",
  cream: "warm cream",
  butter: "soft butter yellow",
  sage: "soft sage green",
  sky: "pale sky blue",
  slate_blue: "muted slate blue",
  stone_grey: "stone grey",
  sand: "warm sand",
  terracotta: "terracotta",
  red: "deep barn red",
  charcoal: "charcoal",
  black: "black",
};

const ROOF_WORDS: Record<(typeof ROOF_FINISHES)[number], string> = { membrane: "dark", zinc: "standing-seam zinc", slate: "natural slate", tile: "terracotta clay tile", shingle: "dark asphalt shingle", copper: "weathered green copper", thatch: "thick golden-brown thatch", living: "planted sedum" };

/** A facing as a noun phrase, for one side: "red-brown brick", "painted brick in soft sage green". */
const FACING_WORDS: Record<(typeof EXTERIOR_FINISHES)[number], string> = {
  white_render: "smooth white render",
  brick: "red-brown brick",
  timber: "vertical timber cladding",
  dark_render: "charcoal render",
  painted_brick: "painted brick",
  stone: "natural coursed stone",
  weatherboard: "painted horizontal weatherboard siding",
  limestone: "smooth pale limestone ashlar",
  charred_timber: "black charred timber cladding",
  metal: "dark standing-seam metal",
  concrete: "fair-faced concrete",
  half_timbered: "dark exposed oak framing with smooth rendered panels",
  plaster_posts: "smooth lime plaster between slim dark timber posts",
  logs: "whole round logs",
};

const facingWords = (finish: (typeof EXTERIOR_FINISHES)[number], colour?: (typeof WALL_COLOURS)[number]) =>
  colour ? `${finish === "white_render" ? "smooth render" : finish === "weatherboard" ? "horizontal weatherboard siding" : FACING_WORDS[finish]} painted ${WALL_COLOUR_WORDS[colour]}` : FACING_WORDS[finish];

const BALUSTRADE_WORDS: Record<(typeof BALUSTRADES)[number], string> = { metal: "slim metal railings", glass: "a clear glass balustrade", timber: "timber railings" };
const SURFACE_WORDS: Record<(typeof GROUND_SURFACES)[number], string> = { paving: "stone-paved", brick: "brick-paved", gravel: "gravel", tarmac: "tarmac", concrete: "concrete", decking: "timber-decked" };

const WINDOW_WORDS: Record<(typeof WINDOW_STYLES)[number], string> = {
  panes: "tall floor-to-ceiling glass panes",
  casement: "casement windows",
  sash: "traditional sliding sash windows",
  picture: "large single-pane picture windows",
  grid: "slim steel-framed windows with a grid of small panes",
};

const PORCH_WORDS: Record<(typeof PORCH_STYLES)[number], string> = { posts: "with slim posts", columns: "on round classical columns", portico: "of tall classical columns under a pediment", canopy: "with no posts", veranda: "of slim timber posts under a lean-to roof over a timber deck" };
/** What a thing in the garden is, by its sort or else its kind. */
const GARDEN_WORDS: Partial<Record<string, string>> = {
  rectangle: "a rectangular swimming pool", rounded: "a round-ended swimming pool", oval: "an oval swimming pool", freeform: "a freeform swimming pool", l_shaped: "an L-shaped swimming pool",
  round: "a round hot tub", square: "a square hot tub",
  studio: "a glass-fronted garden studio", pool_house: "a pool house", summer_house: "a summer house", greenhouse: "a greenhouse",
  pergola: "a pergola", carport: "an open carport", grill: "an outdoor kitchen with a grill", pizza_oven: "an outdoor kitchen with a pizza oven", bar: "an outdoor kitchen with a bar",
  bowl: "a fire bowl", benches: "a fire pit ringed with benches", tiered: "a tiered stone fountain", reflecting: "a still reflecting pool",
  tennis: "a tennis court", basketball: "a basketball court", putting: "a putting green",
  broadleaf: "a broadleaf tree", blossom: "a blossom tree", cypress: "a tall slim cypress", olive: "an olive tree", palm: "a palm tree",
  mixed: "a mixed flower bed", lavender: "a bed of lavender", roses: "a rose bed", clipped: "a bed of clipped box",
  brick: "a brick garden wall", stone: "a stone garden wall", render: "a rendered garden wall", fence: "a timber fence", railings: "metal railings", hedge: "a clipped hedge", gates: "entrance gates between piers",
};

type ExteriorView = Extract<RenderView, { kind: "exterior" }>;

/** Which sides a camera at this angle sees, and what it calls them: from the back, the house's left is on the right. */
function sideWords(angle: ExteriorAngle): Partial<Record<HouseSide, string>> {
  if (angle === "rear") return { rear: "the back", left: "the right-hand side", right: "the left-hand side" };
  return { front: "the front", left: "the left-hand side", right: "the right-hand side", ...(angle === "aerial" ? { rear: "the back" } : {}) };
}

const COUNT = ["", "a", "two", "three", "four", "five", "six"];

/** The walls of their own, window styles and elements, in words, only for what this angle can see. Empty for a house with none. */
function exteriorDetailWords(view: ExteriorView): string[] {
  const seen = sideWords(view.angle ?? "front");
  const parts: string[] = [];
  for (const f of view.facings ?? []) {
    const side = seen[f.where];
    if (!side) continue;
    const floor = f.floor === "ground" ? "the ground floor of " : f.floor === "upper" ? "the upper floor of " : "";
    parts.push(`${f.part ? "part of " : ""}${floor}${side} faced in ${facingWords(f.finish, f.colour)}`);
  }
  if (view.windowStyle) parts.push(WINDOW_WORDS[view.windowStyle]);
  if (view.shutters) parts.push(view.doorColour ? `${view.doorColour} shutters beside some windows` : "shutters beside some windows");
  for (const where of HOUSE_SIDES) {
    const side = seen[where];
    const of = (kind: "bay" | "garage", floor: "ground" | "upper") => (view.features ?? []).filter((f) => f.where === where && f.kind === kind && f.floor === floor).length;
    if (!side) continue;
    const [low, high, garages] = [of("bay", "ground"), of("bay", "upper"), of("garage", "ground")];
    const count = Math.max(low, high);
    if (count) parts.push(`${COUNT[count] ?? count} ${low && high ? "two-storey " : high ? "upper-floor " : ""}bay window${count > 1 ? "s" : ""} with angled sides standing out from ${side}`);
    if (garages) parts.push(`${COUNT[garages] ?? garages} panelled garage door${garages > 1 ? "s" : ""} on ${side}`);
  }
  // Like elements on a side are counted together: "two gabled dormers in the roof at the front".
  const groups = new Map<string, { element: NonNullable<ExteriorView["elements"]>[number]; side: string; count: number }>();
  for (const e of view.elements ?? []) {
    const side = seen[e.where];
    if (!side) continue;
    const k = JSON.stringify([e.kind, e.where, e.roof ?? null, e.finish ?? null, e.balustrade ?? null, e.style ?? null]);
    const g = groups.get(k);
    if (g) g.count++;
    else groups.set(k, { element: e, side, count: 1 });
  }
  for (const { element: e, side, count } of groups.values()) {
    const n = COUNT[count] ?? String(count);
    const plural = count > 1;
    if (e.kind === "porch") parts.push(`${n} ${e.style === "canopy" ? "flat canopy" : e.style === "portico" ? "grand full-height portico" : e.style === "veranda" ? "long veranda" : `${e.roof === "gabled" ? "gabled" : "flat-roofed"} porch`}${plural ? (e.style === "canopy" ? "" : e.style === "portico" || e.style === "veranda" ? "s" : "es") : ""} ${PORCH_WORDS[e.style ?? "posts"]} on ${side}`);
    else if (e.kind === "chimney") parts.push(`${n} ${FACING_WORDS[e.finish ?? "brick"]} chimney stack${plural ? "s" : ""} with chimney pots on ${side}`);
    else if (e.kind === "solar") parts.push(`an array of dark solar panels lying on the roof at ${side}`);
    else if (e.kind === "rooflight") parts.push(`${n} rooflight${plural ? "s" : ""} set in the roof at ${side}`);
    else if (e.kind === "balcony") parts.push(`${n} upper-floor ${plural ? "balconies" : "balcony"} with ${BALUSTRADE_WORDS[e.balustrade ?? "metal"]} on ${side}`);
    else parts.push(`${n} dormer window${plural ? "s" : ""} with ${e.roof === "gabled" ? "small gabled roofs" : "flat roofs"} in the roof at ${side}`);
  }
  const garden = new Map<string, { words: string; side: string; count: number }>();
  for (const g of view.garden ?? []) {
    const side = seen[g.where];
    if (!side) continue;
    const words = g.kind === "garage" ? `a detached garage with a ${g.roof ?? "gabled"} roof, standing` : `${g.surface ? `a ${SURFACE_WORDS[g.surface]} ` : ""}${GARDEN_WORDS[g.style ?? ""] ?? GARDEN_WORDS[g.kind] ?? `${g.surface ? "" : "a "}${g.kind.replaceAll("_", " ")}`}`;
    const k = `${words}|${side}`;
    const same = garden.get(k);
    if (same) same.count++;
    else garden.set(k, { words, side, count: 1 });
  }
  for (const { words, side, count } of garden.values()) parts.push(`${words}${count > 1 ? ` (${count} of them)` : ""} on ${side}`);
  for (const x of view.sections ?? []) {
    const side = seen[x.where];
    if (side) parts.push(`a ${x.kind === "extension" ? `${{ 2: "two", 3: "three" }[x.storeys ?? 0] ?? "single"}-storey extension` : "wing"} on ${side} with its own ${x.roof === "lean_to" ? "lean-to" : x.roof} ${ROOF_WORDS[x.covering]} roof${x.roof === "lean_to" ? " sloping down from the house" : ""}`);
  }
  return parts;
}

const pitchWord = (degrees: number | undefined) => (degrees === undefined ? "" : degrees <= 26 ? "shallow " : degrees >= 40 ? "steep " : "");

const TRIM_WORDS: Record<(typeof TRIMS)[number], string> = { classical: "stone quoins, string courses and a cornice", rafters: "exposed timber rafter ends under the eaves" };

/** The roof in words: "a hipped natural slate roof", "a dark flat roof". */
const roofWords = (view: { roof: (typeof ROOF_FINISHES)[number]; roofForm?: (typeof ROOF_FORMS)[number]; roofPitch?: number; gableFacing?: (typeof GABLE_FACINGS)[number]; roofProfile?: (typeof ROOF_PROFILES)[number]; eaves?: (typeof EAVES)[number] }) =>
  view.roofProfile === "mansard" ? `a steep ${ROOF_WORDS[view.roof]} mansard roof with a shallow top`
  : view.roofProfile === "gablet" ? `a ${ROOF_WORDS[view.roof]} hip-and-gable (irimoya) roof with ${view.eaves === "deep" ? "very deep, sweeping" : "deep"} eaves`
  : view.roofForm === "hipped" ? `a ${pitchWord(view.roofPitch)}hipped ${ROOF_WORDS[view.roof]} roof with ${view.eaves === "deep" ? "very deep" : view.eaves === "slim" ? "neat slim" : "deep"} eaves`
  : view.roofForm === "gabled" ? `a ${pitchWord(view.roofPitch)}pitched ${ROOF_WORDS[view.roof]} roof with ${view.eaves === "deep" ? "deep eaves running on well past the gable ends" : "gable ends flush with the walls"}${view.gableFacing === "front" ? ", the main gable facing the street" : view.gableFacing === "sides" ? ", its ridge running along the street and the gables at the sides" : ""}`
  : view.eaves === "deep" ? `a thin flat ${view.roof === "living" ? "planted " : ""}roof floating far out past the walls`
  : view.roof === "zinc" ? "a zinc roof"
  : view.roof === "copper" ? "a flat green copper roof"
  : view.roof === "living" ? "a flat roof planted with sedum"
  : "a dark flat roof";

/** The prompt sent with the render. Written on the server from structured fields only. */
export function renderPrompt(view: RenderView, style: InteriorStyle): string {
  const keep =
    "Keep the camera position, perspective and framing exactly as in the image. Keep every wall, window, door and opening where it is, and keep every piece of furniture in the same place, size and orientation. Only replace the flat placeholder materials with realistic finishes, lighting, textures and a few tasteful decorations. No people, no text, no watermarks, no extra rooms, windows or doors.";
  if (view.kind === "aerial") {
    const counts = new Map<string, number>();
    for (const type of view.rooms) if (type !== "hall" && type !== "unspecified") counts.set(ROOM_TYPE_LABEL[type].toLowerCase(), (counts.get(ROOM_TYPE_LABEL[type].toLowerCase()) ?? 0) + 1);
    const list = [...counts].map(([name, c]) => (c > 1 ? `${c} ${name}s` : `a ${name}`)).join(", ");
    return `Turn this 3D render into a photorealistic aerial photograph of a furnished ${storeysWord(view.storeys ?? 1)} home of about ${view.area} square metres, seen from above at an angle with the roof removed, like an architectural dollhouse cutaway. It has ${list}. Interiors in a ${STYLE_WORDS[style]} style, dark wall tops, a garden, paving and planting around the house, soft daylight. Keep the camera position, perspective and framing exactly as in the image. Keep every wall, room, door, window and piece of furniture where it is; only replace the flat placeholder materials with realistic finishes, textures and lighting. No people, no text, no labels, no watermarks.`;
  }
  if (view.kind === "exterior") {
    const shape = view.shape ? `${view.shape === "L" ? "an" : "a"} ${FAMILY_WORD[view.shape]} ` : "a ";
    const style = view.style ? ` in ${EXTERIOR_STYLE_WORDS[view.style]}` : "";
    const walls = view.wallColour ? `${EXTERIOR_WORDS[view.exterior]} in ${WALL_COLOUR_WORDS[view.wallColour]}` : EXTERIOR_WORDS[view.exterior];
    const door = view.doorColour ? `, a ${view.doorColour} front door` : "";
    const detail = [...(view.trim ? [TRIM_WORDS[view.trim]] : []), ...exteriorDetailWords(view)];
    const more = detail.length ? ` It has ${detail.join(", ").replace(/, ([^,]*)$/, " and $1")}; keep each of them exactly where the render shows it.` : "";
    return `Turn this 3D massing render into a photorealistic architectural photograph of ${shape}${storeysWord(view.storeys)} house${style} ${ANGLE_WORDS[view.angle ?? "front"]}: ${walls}, ${view.frames} window frames${door}, ${roofWords(view)}, a neat lawn, planting and ${LIGHT_WORDS[view.light ?? "day"]}.${more} ${keep}`;
  }
  const items = [...new Set(view.furniture.map((k) => FURNITURE_CATALOG[k].label.toLowerCase()))];
  const room = ROOM_TYPE_LABEL[view.roomType].toLowerCase();
  const parts = [
    `Turn this 3D render into a photorealistic interior photograph of a ${room} of about ${Math.round(view.area)} square metres in a ${STYLE_WORDS[view.style ?? style]} style`,
      view.wall ? `with the walls painted ${PAINT_SWATCH[view.wall].words}` : "",
    items.length ? `with ${items.join(", ")}` : "",
    view.floor ? `on a ${FLOOR_WORDS[view.floor]}` : "",
    view.windows || view.gardenDoors ? `with natural light from ${view.windows ? `${view.windows} window${view.windows === 1 ? "" : "s"}` : ""}${view.windows && view.gardenDoors ? " and " : ""}${view.gardenDoors ? "garden doors" : ""}` : "with no windows, lit by warm lamps and ceiling lights",
  ].filter(Boolean);
  return `${parts.join(" ")}. ${keep}`;
}

/** FNV-1a, enough to tell whether what a view shows has changed. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * A key for what an image of the view shows: the room's outline, its
 * openings, the furniture in it, its finish, and the style. Editing one room
 * doesn't change another room's key; the house from outside and above
 * changes with every floor.
 */
export function renderKey(source: Level | PlanDocument, target: StillTarget, appearance: Appearance, style: InteriorStyle): string {
  const key = baseKey(source, target, appearance, style);
  // Every angle and light is its own picture. "street" marks the front as the street side: photos from when it was the garden side go out of date.
  return target.kind === "exterior" ? hash(JSON.stringify([key, "street", viewSuffix(target)])) : key;
}

function baseKey(source: Level | PlanDocument, target: StillTarget, appearance: Appearance, style: InteriorStyle): string {
  const floors = floorsOf(source);
  if (target.kind === "room") {
    const level = floorOfRoom(source, target.roomId);
    if (!level) return "gone";
    // A picked spot is its own picture of the room.
    return target.spot ? hash(JSON.stringify([floorKey(level, target, appearance, style), spotKey(target.spot)])) : floorKey(level, target, appearance, style);
  }
  if (floors.length === 1) return floorKey(floors[0], target, appearance, style);
  return hash(JSON.stringify([target.kind, floors.length, ...floors.map((l) => floorKey(l, target, appearance, style))]));
}

function floorKey(level: Level, target: StillTarget, appearance: Appearance, style: InteriorStyle): string {
  if (target.kind === "aerial") {
    const walls = Object.values(level.walls).map((w) => [w.id, level.vertices[w.startVertexId], level.vertices[w.endVertexId]]);
    const openings = Object.values(level.openings).map((o) => [o.wallId, o.kind, r2(o.offset), r2(o.width)]);
    const furniture = Object.values(level.furniture).map((f) => [f.kind, r2(f.position.x), r2(f.position.y), f.rotation, ...(f.design ? [f.design] : [])]);
    const rooms = Object.values(level.rooms).map((r) => [r.type, r.floorMaterial ?? null, ...(r.wallColour || r.interiorStyle ? [r.wallColour ?? null, r.interiorStyle ?? null] : [])]);
    return hash(JSON.stringify(["aerial", walls, openings, furniture, rooms, style]));
  }
  if (target.kind === "exterior") {
    const env = analyzeEnvelope(level);
    // Rectangles keep their old key, so photos taken before outlines existed stay current.
    const outline = !env.ok ? [] : env.info.isRectangle ? [env.info.width, env.info.depth].map(r2) : env.info.outsideRing.map((p) => [r2(p.x), r2(p.y)]);
    const openings = Object.values(level.openings)
      .filter((o) => level.envelope.wallIds.includes(o.wallId))
      .map((o) => [o.wallId, o.kind, r2(o.offset), r2(o.width), r2(o.height)])
      .sort();
    // A flat roof keeps the key it had before pitched roofs, so its photos stay current.
    const form = appearance.roofForm === "hipped" || appearance.roofForm === "gabled" ? [appearance.roofForm] : [];
    // Likewise a house with no style asked for.
    const style = appearance.exteriorStyle ? [appearance.exteriorStyle] : [];
    // Colours and pitch only enter the key once chosen, so looks saved before them keep theirs.
    const pitch = appearance.roofPitch !== undefined ? effectiveRoofPitch(appearance) : undefined;
    const chosen = [appearance.wallColour && takesWallColour(appearance.exterior) ? appearance.wallColour : null, appearance.doorColour ?? null, pitch ?? null];
    const extra = chosen.some((c) => c !== null) ? [chosen] : [];
    // The gables' facing too, only once set on a gabled roof.
    const gables = appearance.roofForm === "gabled" && appearance.gableFacing ? [`gables:${appearance.gableFacing}`] : [];
    // And what was added to looks later still.
    const shaped = [appearance.roofForm === "hipped" ? appearance.roofProfile : undefined, appearance.eaves, appearance.trim].some(Boolean) ? [{ shaped: [appearance.roofProfile ?? null, appearance.eaves ?? null, appearance.trim ?? null] }] : [];
    // The exterior model (own facings, window styles, shutters, elements) enters only once used, so older photos stay current.
    const facings = Object.values(level.walls)
      .filter((w) => w.role === "external" && w.finish)
      .map((w) => [w.id, w.finish, w.finishColour ?? null])
      .sort();
    const windows = Object.values(level.openings)
      .filter((o) => o.kind === "window" && level.envelope.wallIds.includes(o.wallId) && ((o.style && o.style !== "casement") || o.shutters || o.shape))
      .map((o) => [o.id, o.kind === "window" ? (o.style ?? null) : null, o.kind === "window" ? !!o.shutters : false, ...(o.kind === "window" && o.shape ? [o.shape] : [])])
      .sort();
    const elements = Object.values(level.elements ?? {})
      .map((e) => [e.kind, e.wallId, r2(e.offset), r2(e.width), "depth" in e ? r2(e.depth) : null, "roof" in e ? e.roof : null, e.kind === "chimney" ? (e.finish ?? null) : e.kind === "balcony" ? (e.balustrade ?? null) : null, ...(e.kind === "porch" && e.style ? [e.style] : [])])
      .sort();
    const sections = [
      ...extensionParts(level).map((x) => [r2(x.height), x.extension.roof.form, x.extension.roof.pitch ?? null, x.extension.roof.finish ?? null]),
      ...Object.entries(level.wingRoofs ?? {}).map(([id, r]) => [id, r.form, r.pitch ?? null, r.finish ?? null]),
    ];
    const roofs = sections.length ? [{ sections }] : [];
    const garden = groundsOf(level).map((g) => [g.kind, r2(g.position.x), r2(g.position.y), g.facing, r2(g.width), r2(g.depth), groundSurface(g), g.kind === "garage" ? [g.roof, g.finish ?? null] : g.kind === "garden_room" ? [g.style ?? null, g.roof, g.finish ?? null] : groundStyle(g) ? [groundStyle(g), g.kind === "pool" ? g.surround ?? null : null] : null]);
    const outdoors = garden.length || level.bareGarden?.length ? [{ garden, bare: level.bareGarden ?? [] }] : [];
    const features = Object.values(level.openings)
      .filter((o) => level.envelope.wallIds.includes(o.wallId) && (o.kind === "window" ? o.bay : o.garage))
      .map((o) => o.id)
      .sort();
    const standing = features.length ? [{ features }] : [];
    const model = facings.length || windows.length || elements.length ? [[facings, windows, elements]] : [];
    return hash(JSON.stringify(["exterior", outline, openings, level.rearWallId, appearance.exterior, appearance.frames, appearance.roof, ...form, ...style, ...extra, ...gables, ...shaped, ...model, ...roofs, ...standing, ...outdoors]));
  }
  const room = level.rooms[target.roomId];
  const region = roomRegion(level, target.roomId);
  if (!room || !region) return "gone";
  const outline = region.clear.map((p) => p.outer.map((pt) => [r2(pt.x), r2(pt.y)]));
  const geometry = deriveLevelGeometry(level);
  const openings = roomConnections(level, target.roomId)
    .map((c) => {
      const o = level.openings[c.openingId];
      const axis = geometry.axes.get(o.wallId);
      return [o.kind, r2(o.width), r2(o.height), axis ? r2(axis.line) : 0, r2(o.offset)];
    })
    .sort();
  const furniture = furnitureInRoom(level, target.roomId)
    .map((f) => [f.kind, r2(f.position.x), r2(f.position.y), f.rotation, r2(f.width), r2(f.depth)])
  .sort();
  // Paint is added only when set, so photos of unpainted rooms stay current.
  const paint = room.wallColour ? [room.wallColour] : [];
    return hash(JSON.stringify(["room", room.type, room.floorMaterial ?? null, outline, openings, furniture, room.interiorStyle ?? style, ...paint]));
}
