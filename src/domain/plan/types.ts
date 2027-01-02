import type { z } from "zod";
import type { GROUND_SURFACES, StyledGround } from "../exterior/catalog";
import type {
  rooflightSchema,
  solarSchema,
  doorSchema,
  elementSchema,
  porchSchema,
  balconySchema,
  chimneySchema,
  dormerSchema,
  extensionSchema,
  sectionRoofSchema,
  furnitureSchema,
  groundSchema,
  levelSchema,
  openingSchema,
  planDocumentSchema,
  point2Schema,
  roomFittingsSchema,
  roomSchema,
  staircaseSchema,
  wallSchema,
  windowSchema,
  CIRCULATION_KINDS,
  EXTERNAL_WALL_PREFERENCES,
  FLOOR_TONES,
  FURNITURE_COLOURS,
  WORKTOP_MATERIALS,
  FURNITURE_KINDS,
  FURNITURE_ROTATIONS,
  FLOOR_MATERIALS,
  INTERIOR_STYLES,
  ROOM_TYPES,
  STAIR_SHAPES,
  PAINT_COLOURS,
} from "./schema";

export type Id = string;
export type Point2 = z.infer<typeof point2Schema>;
export type Wall = z.infer<typeof wallSchema>;
export type WallRole = Wall["role"];
export type Door = z.infer<typeof doorSchema>;
export type Window = z.infer<typeof windowSchema>;
export type Opening = z.infer<typeof openingSchema>;
export type OpeningKind = Opening["kind"];
export type Room = z.infer<typeof roomSchema>;
export type RoomFittings = z.infer<typeof roomFittingsSchema>;
export type RoomType = (typeof ROOM_TYPES)[number];
export type FloorMaterial = (typeof FLOOR_MATERIALS)[number];
export type RoomPaint = (typeof PAINT_COLOURS)[number];
export type RoomInteriorStyle = (typeof INTERIOR_STYLES)[number];
export type ExternalWallPreference = (typeof EXTERNAL_WALL_PREFERENCES)[number];
export type Circulation = (typeof CIRCULATION_KINDS)[number];
export type Level = z.infer<typeof levelSchema>;
export type PlanDocument = z.infer<typeof planDocumentSchema>;
export type Furniture = z.infer<typeof furnitureSchema>;
export type FurnitureKind = (typeof FURNITURE_KINDS)[number];
export type FurnitureColour = (typeof FURNITURE_COLOURS)[number];
export type WorktopMaterial = (typeof WORKTOP_MATERIALS)[number];
export type FloorTone = (typeof FLOOR_TONES)[number];
export type FurnitureRotation = (typeof FURNITURE_ROTATIONS)[number];
export type Staircase = z.infer<typeof staircaseSchema>;
export type StairShape = (typeof STAIR_SHAPES)[number];
export type ExteriorElement = z.infer<typeof elementSchema>;
export type ElementKind = ExteriorElement["kind"];
export type Solar = z.infer<typeof solarSchema>;
export type Rooflight = z.infer<typeof rooflightSchema>;
export type PorchStyle = NonNullable<z.infer<typeof porchSchema>["style"]>;
export type Porch = z.infer<typeof porchSchema>;
export type Chimney = z.infer<typeof chimneySchema>;
export type Dormer = z.infer<typeof dormerSchema>;
export type Balcony = z.infer<typeof balconySchema>;
export type Ground = z.infer<typeof groundSchema>;
export type GroundKind = Ground["kind"];
export type DetachedGarage = Extract<Ground, { kind: "garage" }>;
/** A detached garage or a garden room: walls, a roof and a facing of its own. */
export type Outbuilding = Extract<Ground, { finish?: unknown }>;
/** Something in the garden that comes in several sorts. */
export type GardenThing = Extract<Ground, { kind: StyledGround }>;
export type GroundSurface = (typeof GROUND_SURFACES)[number];
export type Extension = z.infer<typeof extensionSchema>;
export type SectionRoof = z.infer<typeof sectionRoofSchema>;
export type SectionRoofForm = SectionRoof["form"];
export type WallFinish = NonNullable<Wall["finish"]>;
export type WindowShape = NonNullable<Window["shape"]>;
export type WindowStyle = NonNullable<Window["style"]>;
export type WallColour = NonNullable<Wall["finishColour"]>;
/** An element as given to `addElement`: the id is made when absent. */
export type NewElement = ExteriorElement extends infer E ? (E extends ExteriorElement ? Omit<E, "id"> & { id?: Id } : never) : never;
/** A patio, driveway, garage or other thing in the garden as given to `addGround`: the id is made when absent. */
export type NewGround = Ground extends infer G ? (G extends Ground ? Omit<G, "id"> & { id?: Id } : never) : never;
