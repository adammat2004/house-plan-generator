import { z } from "zod";
import { BALUSTRADES, DRIVEWAY_SURFACES, ELEMENT_LIMITS, ELEMENT_ROOFS, PORCH_STYLES, EXTERIOR_FINISHES, GARAGE_ROOFS, GROUND_LIMITS, GROUND_STYLES, PATIO_SURFACES, POOL_SURROUNDS, ROOF_FINISHES, SECTION_ROOF_FORMS, WALL_COLOURS, WINDOW_SHAPES, WINDOW_STYLES } from "../exterior/catalog";

/**
 * Runtime schema for the native PlanDocument format.
 *
 * All lengths and coordinates are metres; the plan uses a right-handed
 * coordinate system (X right, Y up). The schema checks structure only;
 * geometric validity is checked by the command layer.
 */

export const CURRENT_SCHEMA_VERSION = 17 as const;

const idSchema = z.string().min(1).max(200);
const lengthSchema = z.number().positive();

export const point2Schema = z.object({
  x: z.number(),
  y: z.number(),
});

export const wallSchema = z.object({
  id: idSchema,
  startVertexId: idSchema,
  endVertexId: idSchema,
  role: z.enum(["external", "internal"]),
  thickness: lengthSchema,
  height: lengthSchema,
  /** Outside walls only: this wall's own facing; absent means the house's (the project appearance). Copied to the pieces when a wall splits. */
  finish: z.enum(EXTERIOR_FINISHES).optional(),
  /** Outside walls only: the colour of a painted facing; absent means the finish's own (or the house's). */
  finishColour: z.enum(WALL_COLOURS).optional(),
});

const openingBaseShape = {
  id: idSchema,
  wallId: idSchema,
  /** Distance from the wall start vertex to the opening start, along the wall axis. */
  offset: z.number().nonnegative(),
  width: lengthSchema,
  height: lengthSchema,
};

export const doorSchema = z.object({
  ...openingBaseShape,
  kind: z.literal("door"),
  hinge: z.enum(["start", "end"]),
  /** Relative to the directed wall axis (start → end). */
  swingSide: z.enum(["left", "right"]),
  /** A garage door: it lifts instead of swinging, and is never the front door. Outside walls only. */
  garage: z.boolean().optional(),
  /** An opening with no door in it: the wall is cut and nothing swings. Inside walls only. */
  open: z.boolean().optional(),
});

export const windowSchema = z.object({
  ...openingBaseShape,
  kind: z.literal("window"),
  sillHeight: z.number().nonnegative(),
  /** How the window is divided; absent means casement. */
  style: z.enum(WINDOW_STYLES).optional(),
  /** A pair of shutters either side, outside walls only. */
  shutters: z.boolean().optional(),
  /** A bay: the window stands out from its wall. Outside walls only. */
  bay: z.boolean().optional(),
  /** Its outline; absent means square. Outside walls only, and not a bay. */
  shape: z.enum(WINDOW_SHAPES).optional(),
});

export const openingSchema = z.discriminatedUnion("kind", [doorSchema, windowSchema]);

/** What a room is for. Drives naming, design-mode tints and layout planning. */
export const ROOM_TYPES = [
  "unspecified",
  "living",
  "kitchen",
  "kitchen_dining",
  "dining",
  "bedroom",
  "primary_bedroom",
  "bathroom",
  "ensuite",
  "wc",
  "utility",
  "hall",
  "office",
  "storage",
  "garage",
  "pool",
  "gym",
  "cinema",
  "games",
  "library",
  "wine_cellar",
  "spa",
  "dressing",
  "playroom",
  "pantry",
  "other",
] as const;

export const FLOOR_MATERIALS = ["timber", "boards", "tile", "stone", "carpet", "concrete", "vinyl"] as const;

/** Whether a room should touch an external wall (daylight, garden access). */
export const EXTERNAL_WALL_PREFERENCES = ["required", "preferred", "avoid"] as const;

const areaSchema = z.number().positive().max(10_000);

/**
 * A room's identity, purpose and design program. Its polygon, area and
 * actual connections are derived from walls and doors, never stored.
 * Program fields are optional and absent when unset.
 */
/** What a hall is for: the way in, a passage, the top of the stairs, or a space many rooms open off. */
export const CIRCULATION_KINDS = ["entry", "corridor", "landing", "hub"] as const;

/** The interior styles (furniture, floors and photo renders); the project picks one and a room may choose its own. */
export const INTERIOR_STYLES = ["modern", "scandinavian", "warm_minimal", "industrial", "farmhouse", "coastal", "cosy", "mid_century", "traditional"] as const;

/** The curated paint colours a room's walls can take (their shades live in src/domain/interior/paint.ts). */
export const PAINT_COLOURS = ["chalk", "linen", "stone", "sage", "sky", "blush", "clay", "ochre", "navy", "charcoal", "forest"] as const;

/** How light a wood floor is; absent means the finish's usual oak. */
export const FLOOR_TONES = ["pale", "grey", "dark"] as const;

/** How the cupboard doors of a kitchen are made. */
export const DOOR_STYLES = ["slab", "shaker", "panelled", "reeded", "slatted"] as const;
export const HANDLE_STYLES = ["bar", "rail", "knob", "cup", "none"] as const;
/** What handles, taps and shower fittings are made of. */
export const FITTING_METALS = ["steel", "chrome", "brass", "copper", "black"] as const;
/** What's on the wall over the units. */
export const WALL_UNIT_STYLES = ["doors", "glass", "shelves", "none"] as const;
export const SINK_STYLES = ["steel", "double", "belfast", "black"] as const;
export const TAP_STYLES = ["arc", "square", "bridge", "spring"] as const;
/** Tiles for a bathroom's walls or behind a worktop (drawn in src/editor/rendering/three/tileTextures.ts). */
export const WALL_TILES = ["white_square", "white_metro", "black_metro", "green_zellige", "blue_zellige", "cream_zellige", "pink_zellige", "hexagon", "herringbone", "mosaic", "marble", "travertine", "grey_stone", "terrazzo"] as const;
/** Behind a worktop: tiles, a sheet of something, or only the painted wall. */
export const SPLASHBACKS = [...WALL_TILES, "worktop", "glass", "steel", "none"] as const;
/** How far up a bathroom's walls the tiles go; round a shower they always reach the ceiling. With `shower_only` the rest of the room is painted but for the wall by a bath. */
export const TILE_HEIGHTS = ["shower_only", "half", "full"] as const;

/** A room's fitted parts; anything absent is what the room's style has (src/domain/interior/fittings.ts). */
export const roomFittingsSchema = z.object({
  doors: z.enum(DOOR_STYLES).optional(),
  handles: z.enum(HANDLE_STYLES).optional(),
  metal: z.enum(FITTING_METALS).optional(),
  wallUnits: z.enum(WALL_UNIT_STYLES).optional(),
  splashback: z.enum(SPLASHBACKS).optional(),
  sink: z.enum(SINK_STYLES).optional(),
  tap: z.enum(TAP_STYLES).optional(),
  tiles: z.enum(WALL_TILES).optional(),
  tileHeight: z.enum(TILE_HEIGHTS).optional(),
});

export const roomSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(80),
  type: z.enum(ROOM_TYPES),
  /** Interior point associating this metadata with an enclosed region. */
  seed: point2Schema,
  /** Desired clear floor area, m². */
  targetArea: areaSchema.optional(),
  minArea: areaSchema.optional(),
  maxArea: areaSchema.optional(),
  floorMaterial: z.enum(FLOOR_MATERIALS).optional(),
  /** The floor's shade; only wood and vinyl floors show it. */
  floorTone: z.enum(FLOOR_TONES).optional(),
  /** Paint on the room's inside walls; absent means the house's usual off-white. */
  wallColour: z.enum(PAINT_COLOURS).optional(),
  /** This room's own interior style; absent means the project's. */
  interiorStyle: z.enum(INTERIOR_STYLES).optional(),
  /** Kitchens and bathrooms: cupboard doors, handles, sink, taps and tiles. */
  fittings: roomFittingsSchema.optional(),
  externalWall: z.enum(EXTERNAL_WALL_PREFERENCES).optional(),
  /** Pinned: edits and proposals that would change its shape, doors or windows are refused. */
  locked: z.boolean().optional(),
  /** Optional: for a hall, what it's for (generated plans say; absent elsewhere). */
  circulation: z.enum(CIRCULATION_KINDS).optional(),
});

/** Furniture and fittings in the catalog (src/domain/furniture/catalog.ts). */
export const FURNITURE_KINDS = [
  "sofa_3",
  "sofa_2",
  "armchair",
  "coffee_table",
  "tv_unit",
  "bookcase",
  "dining_set_4",
  "dining_set_6",
  "sideboard",
  "kitchen_run",
  "kitchen_island",
  "fridge",
  "bed_single",
  "bed_double",
  "bed_king",
  "bedside_table",
  "wardrobe",
  "chest_of_drawers",
  "desk",
  "bath",
  "shower",
  "toilet",
  "basin",
  "washing_machine",
  "worktop",
  "shelving",
  "car",
  "plant",
  "corner_sofa",
  "fireplace",
  "grand_piano",
  "dining_set_10",
  "freestanding_bath",
  "double_basin",
  "swimming_pool",
  "hot_tub",
  "sauna",
  "lounger",
  "treadmill",
  "exercise_bike",
  "weight_bench",
  "dumbbell_rack",
  "exercise_mat",
  "cinema_screen",
  "cinema_seats",
  "pool_table",
  "table_tennis",
  "bar_counter",
  "wine_rack",
  "daybed",
  "ottoman",
  "side_table",
  "console_table",
  "cabinet",
  "piano",
  "dining_table",
  "dining_set_8",
  "dining_set_round",
  "dining_chair",
  "bar_stool",
  "bench",
  "cooker",
  "bunk_bed",
  "cot",
  "dressing_table",
  "coat_stand",
  "room_divider",
  "floor_clock",
  "basket",
  "floor_lamp",
  "table_lamp",
  "pendant_light",
  "ceiling_fan",
  "wall_light",
  "rug",
  "mirror",
  "wall_art",
  "wall_shelf",
  "wall_clock",
  "vase",
  "books",
  "ornament",
  "tabletop_plant",
  "kitchenware",
  "towel_rail",
  "bathroom_cabinet",
] as const;

/** Colours a piece can take in place of its style's (shades in src/domain/interior/furnitureColours.ts). */
export const FURNITURE_COLOURS = ["white", "cream", "beige", "light_grey", "grey", "charcoal", "black", "navy", "blue", "sage", "green", "mustard", "terracotta", "blush", "red", "tan", "brown", "oak", "walnut", "steel"] as const;

/** What the top of kitchen units, an island or a worktop is made of. */
export const WORKTOP_MATERIALS = ["white_stone", "marble", "grey_stone", "black_stone", "oak", "steel"] as const;

/** Quarter turns counterclockwise, in degrees. At 0 the item's back faces north (+y). */
export const FURNITURE_ROTATIONS = [0, 90, 180, 270] as const;

/**
 * A piece of furniture or a fitting. It stands on the floor in plan space and
 * belongs to whichever room contains its position (derived, never stored), so
 * wall edits never have to update it. Width runs across its front, depth from
 * front to back, before rotation.
 */
export const furnitureSchema = z.object({
  id: idSchema,
  kind: z.enum(FURNITURE_KINDS),
  /** Centre of the footprint. */
  position: point2Schema,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  width: lengthSchema,
  depth: lengthSchema,
  height: lengthSchema,
  /** Its own colour: the fabric, the cabinet fronts or the wood, by kind; absent means the room's style. */
  colour: z.enum(FURNITURE_COLOURS).optional(),
  /** Kitchen units, islands and worktops only: the top; absent means the usual grey. */
  top: z.enum(WORKTOP_MATERIALS).optional(),
  /** Which design of its kind it is (src/domain/furniture/designs.ts); absent means the one that goes with the room's style. */
  design: idSchema.optional(),
  /** Pieces hung on a wall only: how far their foot is off the floor; absent means the kind's usual height. */
  elevation: z.number().min(0).max(10).optional(),
});

const hostedShape = {
  id: idSchema,
  /** The outside wall it stands against; it follows that wall like a door or window does. */
  wallId: idSchema,
  /** Distance from the wall start vertex to the element's start, along the wall axis. */
  offset: z.number().nonnegative(),
  /** Along the wall. */
  width: lengthSchema,
};

/** A porch: a floor, posts and a roof in front of an outside wall, usually over the front door. Ground floor only. */
export const porchSchema = z.object({
  ...hostedShape,
  kind: z.literal("porch"),
  /** How far it stands out from the wall's outside face. */
  depth: z.number().min(ELEMENT_LIMITS.porch.depth.min).max(ELEMENT_LIMITS.porch.depth.max),
  roof: z.enum(ELEMENT_ROOFS),
  /** How it's held up; absent means posts. */
  style: z.enum(PORCH_STYLES).optional(),
});

/** A chimney stack built against an outside wall, rising clear of the roof. Ground floor only. */
export const chimneySchema = z.object({
  ...hostedShape,
  kind: z.literal("chimney"),
  /** How far the stack stands out from the wall's outside face. */
  depth: z.number().min(ELEMENT_LIMITS.chimney.depth.min).max(ELEMENT_LIMITS.chimney.depth.max),
  /** Its own facing; absent means brick. */
  finish: z.enum(EXTERIOR_FINISHES).optional(),
});

/** A dormer: a window standing up out of a pitched roof, above an eave of the top floor. */
export const dormerSchema = z.object({
  ...hostedShape,
  kind: z.literal("dormer"),
  roof: z.enum(ELEMENT_ROOFS),
});

const inRoofShape = <K extends "solar" | "rooflight">(kind: K) =>
  z.object({
    ...hostedShape,
    kind: z.literal(kind),
    /** Up the slope of the roof, above the wall it's hosted on; on a flat roof, in from the edge. */
    depth: z.number().min(ELEMENT_LIMITS[kind].depth.min).max(ELEMENT_LIMITS[kind].depth.max),
  });
/** Solar panels on the roof, and a window lying in it. Top floor only. */
export const solarSchema = inRoofShape("solar");
export const rooflightSchema = inRoofShape("rooflight");

/** A balcony: a floor and a balustrade standing out from an outside wall of an upper floor. */
export const balconySchema = z.object({
  ...hostedShape,
  kind: z.literal("balcony"),
  /** How far it stands out from the wall's outside face. */
  depth: z.number().min(ELEMENT_LIMITS.balcony.depth.min).max(ELEMENT_LIMITS.balcony.depth.max),
  /** Absent means metal. */
  balustrade: z.enum(BALUSTRADES).optional(),
  /** The door made with it, and the window that door took the place of, its offset from the door's start: they go and come back with the balcony. */
  door: z.object({ id: idSchema, instead: windowSchema.omit({ wallId: true }).extend({ offset: z.number() }).optional() }).optional(),
});

/**
 * A building element on the outside of the house. Each is a typed record
 * with a stable id, hosted on a wall by offset like an opening, so its
 * position is never stored twice and it follows the wall through edits.
 * Further kinds (later services such as
 * wiring and pipe runs) join this union.
 */
export const elementSchema = z.discriminatedUnion("kind", [porchSchema, chimneySchema, dormerSchema, balconySchema, solarSchema, rooflightSchema]);

const groundShape = <K extends keyof typeof GROUND_LIMITS>(kind: K) => ({
  id: idSchema,
  kind: z.literal(kind),
  /** Its middle, in plan coordinates: it stands on its own, so the house can change without it moving. */
  position: point2Schema,
  /** The way its front faces: a garage's door, or the end of a driveway or patio away from the house. */
  facing: z.enum(["north", "east", "south", "west"]),
  /** Across its front. */
  width: z.number().min(GROUND_LIMITS[kind].width.min).max(GROUND_LIMITS[kind].width.max),
  /** From front to back. */
  depth: z.number().min(GROUND_LIMITS[kind].depth.min).max(GROUND_LIMITS[kind].depth.max),
});

/** One that comes in several sorts; absent means the usual one (the first). */
const styledGround = <K extends keyof typeof GROUND_STYLES>(kind: K) => z.object({ ...groundShape(kind), style: z.enum(GROUND_STYLES[kind] as (typeof GROUND_STYLES)[K]).optional() });

/** Something in the garden, apart from the house: a patio, a driveway, a detached garage, a pool and so on. */
export const groundSchema = z.discriminatedUnion("kind", [
  /** Absent surfaces mean the kind's usual one (the first it can take). */
  z.object({ ...groundShape("patio"), surface: z.enum(PATIO_SURFACES).optional() }),
  z.object({ ...groundShape("driveway"), surface: z.enum(DRIVEWAY_SURFACES).optional() }),
  z.object({
    ...groundShape("garage"),
    roof: z.enum(GARAGE_ROOFS),
    /** Its own facing; absent means the house's. */
    finish: z.enum(EXTERIOR_FINISHES).optional(),
  }),
  /** What's laid round it; absent means paving slabs. */
  styledGround("pool").extend({ surround: z.enum(POOL_SURROUNDS).optional() }),
  /** Roof and facing as a garage's. A greenhouse has neither. */
  styledGround("garden_room").extend({ roof: z.enum(GARAGE_ROOFS), finish: z.enum(EXTERIOR_FINISHES).optional() }),
  styledGround("carport").extend({ roof: z.enum(GARAGE_ROOFS) }),
  styledGround("hot_tub"),
  styledGround("pergola"),
  styledGround("outdoor_kitchen"),
  styledGround("fire_pit"),
  styledGround("fountain"),
  styledGround("court"),
  styledGround("tree"),
  styledGround("flower_bed"),
  styledGround("garden_wall"),
  styledGround("gates"),
]);

/** The roof over one section of the house: an extension, or a wing given a roof apart from the rest. */
export const sectionRoofSchema = z.object({
  form: z.enum(SECTION_ROOF_FORMS),
  /** Degrees; absent means the form's usual pitch. A flat roof has none. */
  pitch: z.number().min(5).max(50).optional(),
  /** Absent means the house's covering where it suits this form. */
  finish: z.enum(ROOF_FINISHES).optional(),
});

/**
 * An extension: a rectangular room built out from an outside wall of the
 * ground floor, with a height and a roof of its own. One of several storeys
 * has a record on each floor it reaches, the upper ones naming the one on
 * the ground (`base`), all with the same plan; the top one's roof shows. Its three outside walls
 * are ordinary outline walls and its room an ordinary room, so doors,
 * windows, facings and drawings need nothing special; its place and size are
 * read off those walls (exterior/extensions.ts), never stored twice.
 */
export const extensionSchema = z.object({
  id: idSchema,
  /** On an upper floor: the extension on the ground floor this is a storey of. */
  base: idSchema.optional(),
  /** The wall farthest from the house. The walls either side of it in the outline are its sides. */
  frontWallId: idSchema,
  /** The house wall it covers: an internal wall while the extension stands. */
  innerWallId: idSchema,
  roomId: idSchema,
  roof: sectionRoofSchema,
  /** What it covers on the house wall, put back when it moves or goes. Offsets run along the whole wall from its start. */
  covered: z.object({ openings: z.array(openingSchema), elements: z.array(elementSchema) }).optional(),
});

/**
 * One floor of the house. Floors are listed from the ground up; each stands
 * on the one below, and its outline stays inside that floor's outline.
 */
export const levelSchema = z.object({
  id: idSchema,
  name: z.string().max(200),
  /**
   * Height of this floor's finished floor above the ground floor's, m. Kept
   * equal to the floor below's elevation plus its ceiling height plus this
   * floor's thickness (`restack` in plan/levels.ts); validation refuses
   * anything else.
   */
  elevation: z.number(),
  /** The ceiling height: new walls take it, and the floor above stands on it. */
  defaultWallHeight: lengthSchema,
  /** Depth of the floor structure this floor stands on, m. Upper floors only; absent on the ground floor. */
  floorThickness: lengthSchema.optional(),
  vertices: z.record(idSchema, point2Schema),
  walls: z.record(idSchema, wallSchema),
  openings: z.record(idSchema, openingSchema),
  rooms: z.record(idSchema, roomSchema),
  furniture: z.record(idSchema, furnitureSchema),
  /** Porches, chimneys, dormers and balconies on this floor's outside walls; absent when there are none. */
  elements: z.record(idSchema, elementSchema).optional(),
  /** Extensions, and on upper floors the storeys of them that reach this high; absent when there are none. */
  extensions: z.record(idSchema, extensionSchema).optional(),
  /** Patios, driveways and detached garages, ground floor only; absent when there are none. */
  grounds: z.record(idSchema, groundSchema).optional(),
  /** The terrace or drive the garden is otherwise drawn with, where the user has taken it away. */
  bareGarden: z.array(z.enum(["patio", "driveway"])).max(2).optional(),
  /** Wings with a roof apart from the rest of the house, by the id of the wall at the wing's end. */
  wingRoofs: z.record(idSchema, sectionRoofSchema).optional(),
  /**
   * The house outline: external walls in counterclockwise order, each
   * horizontal or vertical. Whether it is a rectangle, an L or anything else
   * is derived, never stored.
   */
  envelope: z.object({
    kind: z.literal("polygon"),
    wallIds: z.array(idSchema).min(3).max(64),
  }),
  rearWallId: idSchema.nullable(),
});

/** Straight; L, turning a quarter on a landing; U, turning back on a half landing. */
export const STAIR_SHAPES = ["straight", "l", "u"] as const;

/**
 * A staircase from one floor up to another, through any floors between.
 * Every storey's flight has the same plan, stacked directly over the one
 * below, so a staircase is one footprint on every floor it serves; the
 * opening it needs in the floors above is derived (geometry/stairs.ts).
 */
export const staircaseSchema = z.object({
  id: idSchema,
  fromLevelId: idSchema,
  toLevelId: idSchema,
  shape: z.enum(STAIR_SHAPES),
  /** Which way an L or U turns on the way up. */
  turn: z.enum(["left", "right"]).optional(),
  /** Middle of the bottom step's front edge. */
  foot: point2Schema,
  /** Quarter turns counterclockwise; at 0 the first flight climbs north (+y). */
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  width: lengthSchema,
  /** Depth of each tread, front to back. */
  going: lengthSchema,
});

export const planDocumentSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().max(200),
  units: z.literal("m"),
  levels: z.array(levelSchema).min(1),
  /**
   * The floor below ground, kept apart from `levels` so that those still run
   * from the ground up and the outside of the house never sees it. It has an
   * outline of its own, which may reach out under the garden. Its elevation
   * is negative: its ceiling height and the ground floor's structure
   * (`floorThickness`) below the ground floor.
   */
  basement: levelSchema.optional(),
  /** Absent when the house has no stairs. */
  staircases: z.record(idSchema, staircaseSchema).optional(),
});
