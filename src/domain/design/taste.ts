import { setPicks } from "../agent/houseRooms";
import type { RoomPicks } from "../brief/rooms";
import { withPicks, type HouseBrief } from "../brief/schema";
import type { ExteriorPresetId } from "../project/exterior";
import type { Appearance, InteriorStyle } from "../project/schema";
import type { FloorMaterial, FloorTone, FurnitureColour, RoomPaint, WorktopMaterial } from "../plan/types";

/**
 * What a person says they like: how rooms should feel, and whether living
 * spaces run together. Nothing is stored twice. The feel is the house's
 * interior style, which its furniture and photos already follow, and the
 * space is one of the brief's preferences, which its layouts already follow.
 */

export const SPACES = ["open", "separate"] as const;
export type Space = (typeof SPACES)[number];
export const SPACE_LABEL: Record<Space, string> = { open: "Open plan", separate: "Separate rooms" };

export interface Taste {
  style?: InteriorStyle;
  space?: Space;
}

export function tasteOf(brief: HouseBrief, appearance: Pick<Appearance, "interiorStyle"> | undefined): Taste {
  const open = brief.preferences.includes("open_plan");
  const separate = brief.preferences.includes("separate_living_room");
  return {
    ...(appearance?.interiorStyle ? { style: appearance.interiorStyle } : {}),
    ...(open !== separate ? { space: open ? ("open" as const) : ("separate" as const) } : {}),
  };
}

/** The brief with the living spaces a person likes, for the next layouts. */
export function withSpace(brief: HouseBrief, space: Space): HouseBrief {
  const rest = brief.preferences.filter((p) => p !== "open_plan" && p !== "separate_living_room");
  return { ...brief, preferences: [...rest, space === "open" ? "open_plan" : "separate_living_room"] };
}

/** The rooms that make living spaces open or separate. */
export function picksWithSpace(picks: RoomPicks, space: Space): RoomPicks {
  return !!picks.open_plan === (space === "open") ? picks : setPicks(picks, { open_plan: space === "open" ? 1 : 0 });
}

/** Before there's a plan, liking a space changes the list of rooms to match as well. */
export const roomsWithSpace = (brief: HouseBrief, picks: RoomPicks, space: Space): HouseBrief => withPicks(withSpace(brief, space), picksWithSpace(picks, space));

/** What suits each interior style, for ideas: colours as the tools take them, then as people say them. */
export interface StyleLook {
  wall: [RoomPaint, string];
  bedroom: [RoomPaint, string];
  cabinets: [FurnitureColour, string];
  worktop: [WorktopMaterial, string];
  floor: { material: FloorMaterial; tone?: FloorTone; words: string };
  seats: [FurnitureColour, string];
  outside: ExteriorPresetId;
}

/** Keyed by name, so a style with no entry yet falls back to ideas that suit any house. */
export const STYLE_LOOKS: Readonly<Record<string, StyleLook | undefined>> = {
  modern: { wall: ["stone", "light grey"], bedroom: ["charcoal", "charcoal"], cabinets: ["charcoal", "Charcoal"], worktop: ["white_stone", "white stone"], floor: { material: "concrete", words: "polished concrete" }, seats: ["grey", "grey"], outside: "modern" },
  scandinavian: { wall: ["chalk", "white"], bedroom: ["sky", "pale blue"], cabinets: ["white", "White"], worktop: ["oak", "oak"], floor: { material: "boards", tone: "pale", words: "pale wood boards" }, seats: ["light_grey", "light grey"], outside: "scandinavian" },
  warm_minimal: { wall: ["linen", "warm beige"], bedroom: ["blush", "soft pink"], cabinets: ["beige", "Beige"], worktop: ["white_stone", "white stone"], floor: { material: "boards", tone: "pale", words: "pale wood boards" }, seats: ["cream", "cream"], outside: "mediterranean" },
  industrial: { wall: ["charcoal", "charcoal"], bedroom: ["stone", "light grey"], cabinets: ["black", "Black"], worktop: ["steel", "steel"], floor: { material: "concrete", words: "polished concrete" }, seats: ["tan", "tan"], outside: "modern" },
  farmhouse: { wall: ["sage", "sage green"], bedroom: ["linen", "warm beige"], cabinets: ["sage", "Sage"], worktop: ["oak", "oak"], floor: { material: "stone", words: "stone" }, seats: ["cream", "cream"], outside: "farmhouse" },
  coastal: { wall: ["sky", "pale blue"], bedroom: ["chalk", "white"], cabinets: ["blue", "Blue"], worktop: ["marble", "marble"], floor: { material: "boards", tone: "pale", words: "pale wood boards" }, seats: ["navy", "navy"], outside: "coastal" },
  cosy: { wall: ["clay", "terracotta"], bedroom: ["ochre", "ochre"], cabinets: ["green", "Green"], worktop: ["oak", "oak"], floor: { material: "boards", tone: "dark", words: "dark wood boards" }, seats: ["mustard", "mustard"], outside: "traditional_brick" },
  mid_century: { wall: ["ochre", "ochre"], bedroom: ["forest", "dark green"], cabinets: ["walnut", "Walnut"], worktop: ["white_stone", "white stone"], floor: { material: "boards", tone: "dark", words: "dark wood boards" }, seats: ["mustard", "mustard"], outside: "mid_century" },
  traditional: { wall: ["forest", "dark green"], bedroom: ["navy", "navy"], cabinets: ["navy", "Navy"], worktop: ["marble", "marble"], floor: { material: "timber", tone: "dark", words: "dark herringbone wood" }, seats: ["green", "green"], outside: "traditional_brick" },
};
