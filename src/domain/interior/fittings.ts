import { z } from "zod";
import type { FurnitureKind, Room, RoomFittings, RoomInteriorStyle, RoomType } from "../plan/types";

/**
 * A kitchen's and a bathroom's fitted parts: cupboard doors, handles, what's
 * over the worktop, the sink, the taps and the tiles. They belong to the room,
 * as a kitchen has one sort of door however many runs of units it's made of.
 * The plan stores only what was chosen; the rest goes with the room's style.
 */

type Whole = { [K in keyof RoomFittings]-?: NonNullable<RoomFittings[K]> };
export type FittingKey = keyof Whole;

const STYLE_FITTINGS: Record<RoomInteriorStyle, Whole> = {
  modern: { doors: "slab", handles: "none", metal: "black", wallUnits: "doors", splashback: "worktop", sink: "black", tap: "square", tiles: "grey_stone", tileHeight: "full" },
  scandinavian: { doors: "slab", handles: "knob", metal: "steel", wallUnits: "shelves", splashback: "white_square", sink: "steel", tap: "arc", tiles: "white_square", tileHeight: "half" },
  warm_minimal: { doors: "slatted", handles: "none", metal: "brass", wallUnits: "doors", splashback: "travertine", sink: "steel", tap: "arc", tiles: "travertine", tileHeight: "full" },
  industrial: { doors: "slab", handles: "rail", metal: "black", wallUnits: "shelves", splashback: "black_metro", sink: "double", tap: "spring", tiles: "white_metro", tileHeight: "half" },
  farmhouse: { doors: "shaker", handles: "cup", metal: "brass", wallUnits: "glass", splashback: "white_metro", sink: "belfast", tap: "bridge", tiles: "white_metro", tileHeight: "half" },
  coastal: { doors: "shaker", handles: "knob", metal: "chrome", wallUnits: "doors", splashback: "blue_zellige", sink: "belfast", tap: "arc", tiles: "blue_zellige", tileHeight: "half" },
  cosy: { doors: "reeded", handles: "knob", metal: "brass", wallUnits: "doors", splashback: "cream_zellige", sink: "steel", tap: "arc", tiles: "green_zellige", tileHeight: "half" },
  mid_century: { doors: "slab", handles: "bar", metal: "brass", wallUnits: "doors", splashback: "herringbone", sink: "steel", tap: "arc", tiles: "terrazzo", tileHeight: "half" },
  traditional: { doors: "panelled", handles: "cup", metal: "brass", wallUnits: "glass", splashback: "marble", sink: "belfast", tap: "bridge", tiles: "marble", tileHeight: "half" },
};

/** What a room has: its own choices over its style's. */
export const fittingsIn = (room: Pick<Room, "fittings">, style: RoomInteriorStyle): Whole => ({ ...STYLE_FITTINGS[style], ...room.fittings });

/** The metal of a room's taps and the like. */
export const metalIn = (room: Pick<Room, "fittings"> | undefined, style: RoomInteriorStyle) => room?.fittings?.metal ?? STYLE_FITTINGS[style].metal;

const KEYS = Object.keys(STYLE_FITTINGS.modern) as FittingKey[];
/** Every part named, those not chosen as null, for putting a room's fittings in place of whatever it has. */
export const wholeFittings = (own: RoomFittings | null | undefined): { [K in FittingKey]: Whole[K] | null } | null =>
  own ? (Object.fromEntries(KEYS.map((k) => [k, own[k] ?? null])) as { [K in FittingKey]: Whole[K] | null }) : null;

const KITCHENS: ReadonlySet<RoomType> = new Set(["kitchen", "kitchen_dining", "utility", "pantry"]);
const BATHROOMS: ReadonlySet<RoomType> = new Set(["bathroom", "ensuite", "wc", "spa", "pool"]);
const UNITS: ReadonlySet<FurnitureKind> = new Set(["kitchen_run", "kitchen_island", "worktop"]);
const SANITARY: ReadonlySet<FurnitureKind> = new Set(["bath", "freestanding_bath", "shower", "basin", "double_basin", "toilet", "towel_rail"]);

/** Whether a kind is fitted in the room's own doors and handles. */
export const isUnit = (kind: FurnitureKind) => UNITS.has(kind);
/** Whether a kind's metal is the room's. */
export const isSanitary = (kind: FurnitureKind) => SANITARY.has(kind);

/** The parts there are to choose in a room, by what it's for and what stands in it. */
export function fittingKeys(type: RoomType, kinds: ReadonlySet<FurnitureKind>): FittingKey[] {
  const bath = BATHROOMS.has(type);
  const units = [...UNITS].some((k) => kinds.has(k));
  const run = kinds.has("kitchen_run");
  return KEYS.filter((k) => {
    if (k === "tiles" || k === "tileHeight") return bath;
    if (k === "metal") return units || bath;
    if (k === "doors" || k === "handles") return units || (KITCHENS.has(type) && type !== "utility" && type !== "pantry");
    return run;
  });
}

export const FITTING_TITLE: Record<FittingKey, string> = { doors: "Cupboard doors", handles: "Handles", metal: "Taps and metalwork", wallUnits: "On the wall", splashback: "Splashback", sink: "Sink", tap: "Tap", tiles: "Wall tiles", tileHeight: "Tiled up to" };

export const FITTING_LABEL: { [K in FittingKey]: Record<Whole[K], string> } = {
  doors: { slab: "Flat", shaker: "Shaker", panelled: "Panelled", reeded: "Reeded", slatted: "Slatted" },
  handles: { bar: "Bars", rail: "Long rails", knob: "Knobs", cup: "Cups", none: "No handles" },
  metal: { steel: "Steel", chrome: "Chrome", brass: "Brass", copper: "Copper", black: "Black" },
  wallUnits: { doors: "Cupboards", glass: "Glass cupboards", shelves: "Open shelves", none: "Nothing" },
  splashback: { white_square: "White square tiles", white_metro: "White metro tiles", black_metro: "Black metro tiles", green_zellige: "Green glazed tiles", blue_zellige: "Blue glazed tiles", cream_zellige: "Cream glazed tiles", pink_zellige: "Pink glazed tiles", hexagon: "White hexagons", herringbone: "Herringbone tiles", mosaic: "Blue mosaic", marble: "Marble", travertine: "Travertine", grey_stone: "Large grey tiles", terrazzo: "Terrazzo", worktop: "Same as the worktop", glass: "Glass", steel: "Steel", none: "Painted wall" },
  sink: { steel: "Steel", double: "Double steel", belfast: "Belfast", black: "Black" },
  tap: { arc: "Swan neck", square: "Square", bridge: "Bridge", spring: "Pull-out spring" },
  tiles: { white_square: "White squares", white_metro: "White metro", black_metro: "Black metro", green_zellige: "Green glazed", blue_zellige: "Blue glazed", cream_zellige: "Cream glazed", pink_zellige: "Pink glazed", hexagon: "White hexagons", herringbone: "Herringbone", mosaic: "Blue mosaic", marble: "Marble", travertine: "Travertine", grey_stone: "Large grey", terrazzo: "Terrazzo" },
  tileHeight: { shower_only: "Round bath and shower", half: "Half the wall", full: "The ceiling" },
};

/** The colours tiles and metals are shown in on buttons, and metals in 3D. */
export const TILE_SHADE: Record<Whole["tiles"], string> = { white_square: "#eceae4", white_metro: "#f3f1ec", black_metro: "#2c2d2f", green_zellige: "#4f7561", blue_zellige: "#5f8aa3", cream_zellige: "#e6d9bf", pink_zellige: "#d9a99a", hexagon: "#efede8", herringbone: "#e2dcd0", mosaic: "#7ea6b4", marble: "#e6e4e1", travertine: "#d9cdb8", grey_stone: "#a5a39e", terrazzo: "#ddd6ca" };
export const METAL_LOOK: Record<Whole["metal"], { shade: string; roughness: number; metalness: number }> = {
  steel: { shade: "#a9a59d", roughness: 0.32, metalness: 0.85 },
  chrome: { shade: "#d4d6d8", roughness: 0.16, metalness: 0.9 },
  brass: { shade: "#b9985f", roughness: 0.3, metalness: 0.85 },
  copper: { shade: "#b87350", roughness: 0.3, metalness: 0.85 },
  black: { shade: "#222324", roughness: 0.5, metalness: 0.3 },
};

/** The choices of every part as the AI is told them, and a check on what it answers. */
export const FITTING_CHOICES = KEYS.map((k) => `${k}: ${Object.keys(FITTING_LABEL[k]).join(", ")}`).join("; ");
export const fittingPickSchema = z.object({ part: z.enum(KEYS as [FittingKey, ...FittingKey[]]), choice: z.string().describe("One listed for that part.") });
/** A room's fittings out of an AI's picks, leaving out any it made up. */
export function fittingsFrom(picks: ReadonlyArray<z.infer<typeof fittingPickSchema>> | undefined): RoomFittings {
  return Object.fromEntries((picks ?? []).filter((p) => p.choice in FITTING_LABEL[p.part]).map((p) => [p.part, p.choice])) as RoomFittings;
}
