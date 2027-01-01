import { takesWallColour, type BALUSTRADES, type ELEMENT_ROOFS, type EXTERIOR_FINISHES, type PORCH_STYLES, type WINDOW_SHAPES, type WINDOW_STYLES } from "../exterior/catalog";
import {
  DEFAULT_APPEARANCE,
  ROOF_FINISHES_FOR,
  ROOF_PITCH_RANGE,
  type Appearance,
  type DoorColour,
  type ExteriorStyle,
  type WallColour,
} from "./schema";

/**
 * The exterior as one pure, UI-free API: presets and validated edits of an
 * `Appearance`. The 3D panel and any later AI tool call these, so a change
 * is always a complete, consistent look (a slate roof never lands on a flat
 * roof, a pitch is always in range) and one `setAppearance` call.
 */

export const EXTERIOR_PRESET_IDS = ["modern", "farmhouse", "scandinavian", "traditional_brick", "coastal", "mediterranean", "georgian", "white_villa", "black_barn", "thatched_cottage", "stone_manor", "concrete_modern", "neoclassical", "french_chateau", "southern_mansion", "victorian", "tudor", "craftsman", "ski_chalet", "log_lodge", "japanese", "tropical_villa", "moroccan", "prairie", "mid_century"] as const;
export type ExteriorPresetId = (typeof EXTERIOR_PRESET_IDS)[number];

/** How wide a style's porch or balcony is: m, most of the front, or all of it. */
export type PartWidth = number | "wide" | "front";

/**
 * What a style builds on the house besides its colours and roof: what makes a
 * chalet a chalet. Put on by `restyleHouse`, and taken off again by it when
 * another style is picked.
 */
export interface StyleParts {
  /** The ground floor's facing under an upper floor in the style's own. */
  ground?: { finish: (typeof EXTERIOR_FINISHES)[number]; colour?: WallColour };
  windows?: { style: (typeof WINDOW_STYLES)[number]; shape?: (typeof WINDOW_SHAPES)[number]; shutters?: true };
  /** A bay window on the front, up through both floors where there are two. */
  bay?: true;
  /** Over the front door; posts when it has no style. */
  porch?: { style?: (typeof PORCH_STYLES)[number]; roof: (typeof ELEMENT_ROOFS)[number]; width: PartWidth; depth: number };
  /** Across the front of the floor above the ground. */
  balcony?: { balustrade: (typeof BALUSTRADES)[number]; width: PartWidth; depth: number };
  /** By side, as seen from the street. */
  chimneys?: { sides: readonly ("left" | "right")[]; finish: (typeof EXTERIOR_FINISHES)[number] };
  /** How many across the front of the roof. */
  dormers?: number;
}

export interface ExteriorPreset {
  id: ExteriorPresetId;
  label: string;
  blurb: string;
  /** The architectural style the AI photo render is asked for. */
  style: ExteriorStyle;
  look: Required<Pick<Appearance, "exterior" | "frames" | "roof" | "roofForm" | "roofPitch" | "doorColour">> & Pick<Appearance, "wallColour" | "gableFacing" | "roofProfile" | "eaves" | "trim">;
  parts?: StyleParts;
}

export const EXTERIOR_PRESETS: Record<ExteriorPresetId, ExteriorPreset> = {
  modern: {
    id: "modern",
    label: "Modern",
    blurb: "Flat roof, dark render, black frames",
    style: "contemporary",
    look: { exterior: "dark_render", wallColour: "charcoal", frames: "black", roof: "membrane", roofForm: "flat", roofPitch: 35, doorColour: "black" },
  },
  farmhouse: {
    id: "farmhouse",
    label: "Modern farmhouse",
    blurb: "White walls, steep gable, black frames",
    style: "farmhouse",
    look: { exterior: "white_render", wallColour: "white", frames: "black", roof: "zinc", roofForm: "gabled", roofPitch: 42, doorColour: "navy" },
  },
  scandinavian: {
    id: "scandinavian",
    label: "Scandinavian",
    blurb: "Timber cladding, low gable",
    style: "scandinavian",
    look: { exterior: "timber", frames: "white", roof: "slate", roofForm: "gabled", roofPitch: 28, doorColour: "oak" },
  },
  traditional_brick: {
    id: "traditional_brick",
    label: "Traditional brick",
    blurb: "Red brick, hipped slate roof",
    style: "traditional",
    look: { exterior: "brick", frames: "white", roof: "slate", roofForm: "hipped", roofPitch: 35, doorColour: "green" },
  },
  coastal: {
    id: "coastal",
    label: "Coastal",
    blurb: "Pale painted walls, grey frames",
    style: "coastal",
    look: { exterior: "painted_brick", wallColour: "sky", frames: "grey", roof: "slate", roofForm: "gabled", roofPitch: 38, doorColour: "yellow" },
  },
  mediterranean: {
    id: "mediterranean",
    label: "Mediterranean",
    blurb: "Warm render, shallow clay-tile roof",
    style: "mediterranean",
    look: { exterior: "white_render", wallColour: "sand", frames: "bronze", roof: "tile", roofForm: "hipped", roofPitch: 22, doorColour: "red" },
  },
  georgian: {
    id: "georgian",
    label: "Georgian mansion",
    blurb: "Pale stone, low slate hips, white sashes",
    style: "georgian",
    look: { exterior: "limestone", frames: "white", roof: "slate", roofForm: "hipped", roofPitch: 26, doorColour: "black" },
    parts: { windows: { style: "sash" } },
  },
  stone_manor: {
    id: "stone_manor",
    label: "Stone manor",
    blurb: "Old stone, steep gables, oak door",
    style: "traditional",
    look: { exterior: "stone", frames: "bronze", roof: "tile", roofForm: "gabled", roofPitch: 45, doorColour: "oak" },
  },
  white_villa: {
    id: "white_villa",
    label: "White villa",
    blurb: "Crisp white walls under a living roof",
    style: "contemporary",
    look: { exterior: "white_render", wallColour: "white", frames: "black", roof: "living", roofForm: "flat", roofPitch: 35, doorColour: "oak" },
  },
  concrete_modern: {
    id: "concrete_modern",
    label: "Concrete modern",
    blurb: "Bare concrete, bronze frames, flat roof",
    style: "contemporary",
    look: { exterior: "concrete", frames: "bronze", roof: "membrane", roofForm: "flat", roofPitch: 35, doorColour: "oak" },
  },
  black_barn: {
    id: "black_barn",
    label: "Black barn",
    blurb: "Black timber, metal roof, simple gable",
    style: "barn",
    look: { exterior: "charred_timber", frames: "black", roof: "zinc", roofForm: "gabled", roofPitch: 45, doorColour: "oak" },
  },
  thatched_cottage: {
    id: "thatched_cottage",
    label: "Thatched cottage",
    blurb: "Cream walls under a deep thatch",
    style: "cottage",
    look: { exterior: "white_render", wallColour: "cream", frames: "white", roof: "thatch", roofForm: "hipped", roofPitch: 45, doorColour: "green" },
  },
  neoclassical: {
    id: "neoclassical",
    label: "Neoclassical villa",
    blurb: "White walls, a columned portico, a balustrade on the roof",
    style: "neoclassical",
    look: { exterior: "white_render", wallColour: "white", frames: "white", roof: "membrane", roofForm: "flat", roofPitch: 35, doorColour: "black", trim: "classical" },
    parts: { windows: { style: "sash" }, porch: { style: "portico", roof: "gabled", width: 6.4, depth: 2.6 } },
  },
  french_chateau: {
    id: "french_chateau",
    label: "French château",
    blurb: "Pale stone under a steep mansard with dormers",
    style: "chateau",
    look: { exterior: "limestone", frames: "white", roof: "slate", roofForm: "hipped", roofProfile: "mansard", roofPitch: 30, doorColour: "navy", trim: "classical" },
    parts: { windows: { style: "casement" }, porch: { style: "columns", roof: "flat", width: 2.6, depth: 1.8 }, chimneys: { sides: ["left", "right"], finish: "limestone" }, dormers: 3 },
  },
  southern_mansion: {
    id: "southern_mansion",
    label: "Southern mansion",
    blurb: "Tall columns right across the front, black shutters",
    style: "southern",
    look: { exterior: "weatherboard", wallColour: "white", frames: "white", roof: "slate", roofForm: "hipped", roofPitch: 28, doorColour: "black" },
    parts: { windows: { style: "sash", shutters: true }, porch: { style: "portico", roof: "flat", width: "front", depth: 2.8 }, chimneys: { sides: ["left", "right"], finish: "brick" } },
  },
  victorian: {
    id: "victorian",
    label: "Victorian villa",
    blurb: "Steep gables, bay windows, tall chimneys",
    style: "victorian",
    look: { exterior: "brick", frames: "white", roof: "slate", roofForm: "gabled", gableFacing: "front", roofPitch: 48, doorColour: "red" },
    parts: { windows: { style: "sash" }, bay: true, porch: { roof: "gabled", width: 2.4, depth: 1.5 }, chimneys: { sides: ["left", "right"], finish: "brick" } },
  },
  tudor: {
    id: "tudor",
    label: "Tudor manor",
    blurb: "Dark oak frame over brick, steep tiled gables",
    style: "tudor",
    look: { exterior: "half_timbered", wallColour: "cream", frames: "bronze", roof: "tile", roofForm: "gabled", roofPitch: 48, doorColour: "oak" },
    parts: { ground: { finish: "brick" }, windows: { style: "grid" }, porch: { roof: "gabled", width: 2.6, depth: 1.6 }, chimneys: { sides: ["left"], finish: "brick" } },
  },
  craftsman: {
    id: "craftsman",
    label: "Craftsman",
    blurb: "Sage boards, a wide porch, rafters on show",
    style: "craftsman",
    look: { exterior: "weatherboard", wallColour: "sage", frames: "white", roof: "shingle", roofForm: "gabled", roofPitch: 27, doorColour: "oak", eaves: "deep", trim: "rafters" },
    parts: { windows: { style: "sash" }, porch: { style: "veranda", roof: "flat", width: "wide", depth: 2.2 }, chimneys: { sides: ["right"], finish: "stone" } },
  },
  ski_chalet: {
    id: "ski_chalet",
    label: "Ski chalet",
    blurb: "Timber over stone, a broad low gable, a long balcony",
    style: "alpine",
    look: { exterior: "timber", frames: "oak", roof: "shingle", roofForm: "gabled", gableFacing: "front", roofPitch: 24, doorColour: "green", eaves: "deep", trim: "rafters" },
    parts: { ground: { finish: "stone" }, windows: { style: "casement", shutters: true }, balcony: { balustrade: "timber", width: "wide", depth: 1.3 }, chimneys: { sides: ["left"], finish: "stone" } },
  },
  log_lodge: {
    id: "log_lodge",
    label: "Log lodge",
    blurb: "Whole logs, a stone chimney, a deep veranda",
    style: "log_cabin",
    look: { exterior: "logs", frames: "bronze", roof: "shingle", roofForm: "gabled", roofPitch: 38, doorColour: "green", eaves: "deep", trim: "rafters" },
    parts: { windows: { style: "grid" }, porch: { style: "veranda", roof: "flat", width: "front", depth: 2.2 }, chimneys: { sides: ["left"], finish: "stone" } },
  },
  japanese: {
    id: "japanese",
    label: "Japanese house",
    blurb: "White plaster, dark posts, sweeping eaves, a veranda",
    style: "japanese",
    look: { exterior: "plaster_posts", wallColour: "white", frames: "bronze", roof: "slate", roofForm: "hipped", roofProfile: "gablet", roofPitch: 30, doorColour: "oak", eaves: "deep", trim: "rafters" },
    parts: { windows: { style: "grid" }, porch: { style: "veranda", roof: "flat", width: "front", depth: 1.6 } },
  },
  tropical_villa: {
    id: "tropical_villa",
    label: "Tropical villa",
    blurb: "Deep thatch, warm timber, a shady veranda",
    style: "tropical",
    look: { exterior: "timber", frames: "bronze", roof: "thatch", roofForm: "hipped", roofProfile: "gablet", roofPitch: 38, doorColour: "oak", eaves: "deep" },
    parts: { windows: { style: "panes" }, porch: { style: "veranda", roof: "flat", width: "front", depth: 2.4 } },
  },
  moroccan: {
    id: "moroccan",
    label: "Moroccan villa",
    blurb: "Earth-coloured walls, arches, a flat roof",
    style: "moroccan",
    look: { exterior: "white_render", wallColour: "terracotta", frames: "bronze", roof: "membrane", roofForm: "flat", roofPitch: 35, doorColour: "navy", eaves: "slim" },
    parts: { windows: { style: "grid", shape: "arched" }, porch: { style: "columns", roof: "flat", width: 2.6, depth: 1.8 } },
  },
  prairie: {
    id: "prairie",
    label: "Prairie house",
    blurb: "Long low roofs with very deep eaves over brick",
    style: "prairie",
    look: { exterior: "white_render", wallColour: "sand", frames: "bronze", roof: "shingle", roofForm: "hipped", roofPitch: 20, doorColour: "oak", eaves: "deep" },
    parts: { ground: { finish: "brick" }, windows: { style: "grid" }, porch: { style: "canopy", roof: "flat", width: 4, depth: 1.8 }, chimneys: { sides: ["right"], finish: "brick" } },
  },
  mid_century: {
    id: "mid_century",
    label: "Mid-century",
    blurb: "A floating flat roof over timber, brick and glass",
    style: "mid_century",
    look: { exterior: "timber", frames: "black", roof: "membrane", roofForm: "flat", roofPitch: 35, doorColour: "yellow", eaves: "deep" },
    parts: { ground: { finish: "brick" }, windows: { style: "picture" }, porch: { style: "canopy", roof: "flat", width: 3.2, depth: 1.5 } },
  },
};

/** The styles in the order and groups they're offered in. */
export const EXTERIOR_PRESET_GROUPS: ReadonlyArray<{ label: string; ids: readonly ExteriorPresetId[] }> = [
  { label: "Modern", ids: ["modern", "white_villa", "concrete_modern", "mid_century", "prairie", "black_barn"] },
  { label: "Grand", ids: ["neoclassical", "georgian", "french_chateau", "southern_mansion", "stone_manor", "victorian"] },
  { label: "Country", ids: ["farmhouse", "traditional_brick", "tudor", "craftsman", "thatched_cottage", "log_lodge"] },
  { label: "Around the world", ids: ["ski_chalet", "japanese", "scandinavian", "mediterranean", "moroccan", "tropical_villa", "coastal"] },
];

/** The pitch in range for a roof shape, in whole degrees; undefined for a flat roof. */
export function clampRoofPitch(form: Appearance["roofForm"], degrees: number): number | undefined {
  if (form !== "hipped" && form !== "gabled") return undefined;
  const { min, max } = ROOF_PITCH_RANGE[form];
  return Math.round(Math.min(max, Math.max(min, degrees)));
}

/** The pitch the 3D view and the elevations use: the set one, clamped, else the form's default. Undefined for a flat roof. */
export function effectiveRoofPitch(appearance: Pick<Appearance, "roofForm" | "roofPitch">): number | undefined {
  const form = appearance.roofForm;
  if (form !== "hipped" && form !== "gabled") return undefined;
  return clampRoofPitch(form, appearance.roofPitch ?? ROOF_PITCH_RANGE[form].default);
}

/** What the 3D model and the drawings need to know of a look to build its roof. */
export function roofOptions(a: Appearance): Pick<Appearance, "roofForm" | "roofPitch" | "gableFacing" | "roofProfile" | "eaves"> {
  return { roofForm: a.roofForm, roofPitch: effectiveRoofPitch(a), ...(a.gableFacing ? { gableFacing: a.gableFacing } : {}), ...(a.roofProfile ? { roofProfile: a.roofProfile } : {}), ...(a.eaves ? { eaves: a.eaves } : {}) };
}

export { takesWallColour };

/**
 * Makes a look consistent: the roof finish suits the roof shape, the pitch is
 * in range (and dropped on a flat roof), and a wall colour is kept only where
 * the finish takes one.
 */
export function normaliseExterior(appearance: Appearance): Appearance {
  const next: Appearance = { ...appearance };
  const form = next.roofForm ?? "flat";
  if (!ROOF_FINISHES_FOR[form].includes(next.roof)) next.roof = ROOF_FINISHES_FOR[form][0];
  const pitch = next.roofPitch === undefined ? undefined : clampRoofPitch(next.roofForm, next.roofPitch);
  if (pitch === undefined) delete next.roofPitch;
  else next.roofPitch = pitch;
  if (!takesWallColour(next.exterior)) delete next.wallColour;
  if (form !== "hipped") delete next.roofProfile;
  return next;
}

/** A user-facing edit of the exterior; `undefined` leaves a field as it is. */
export type ExteriorChange = Partial<Pick<Appearance, "exterior" | "frames" | "roof" | "roofForm" | "roofPitch" | "exteriorStyle" | "wallColour" | "doorColour" | "gableFacing" | "roofProfile" | "eaves" | "trim">>;

/**
 * The appearance after one edit, kept consistent: changing the roof shape
 * picks a roof finish that fits it, a new finish drops a colour it can't take.
 * Pure: returns a new object.
 */
export function setExteriorAppearance(appearance: Appearance | undefined, change: ExteriorChange): Appearance {
  const merged: Appearance = { ...DEFAULT_APPEARANCE, ...appearance };
  for (const [key, value] of Object.entries(change)) if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  // These can be put back to the usual, which is no setting at all.
  for (const key of ["gableFacing", "roofProfile", "eaves", "trim"] as const) if (key in change && change[key] === undefined) delete merged[key];
  // Switching to a finish with its own colour starts from that finish's natural colour.
  if (change.exterior && change.wallColour === undefined && !takesWallColour(change.exterior)) delete merged.wallColour;
  return normaliseExterior(merged);
}

/** The appearance after choosing a preset: its whole bundle replaces the exterior look; the interior style is kept. */
export function applyExteriorPreset(appearance: Appearance | undefined, id: ExteriorPresetId): Appearance {
  const { look, style } = EXTERIOR_PRESETS[id];
  const base: Appearance = { ...DEFAULT_APPEARANCE, ...appearance };
  delete base.wallColour;
  delete base.gableFacing;
  delete base.roofProfile;
  delete base.eaves;
  delete base.trim;
  return normaliseExterior({ ...base, ...look, exteriorStyle: style });
}

/** The preset a look matches exactly, if any, so the panel can mark it as chosen. */
export function matchingPreset(appearance: Appearance | undefined): ExteriorPresetId | null {
  if (!appearance) return null;
  const current = normaliseExterior({ ...DEFAULT_APPEARANCE, ...appearance });
  for (const id of EXTERIOR_PRESET_IDS) {
    const applied = applyExteriorPreset(current, id);
    const keys = ["exterior", "wallColour", "frames", "roof", "roofForm", "roofPitch", "doorColour", "exteriorStyle", "roofProfile", "eaves", "trim"] as const;
    if (keys.every((k) => (applied[k] ?? null) === (current[k] ?? null))) return id;
  }
  return null;
}

export type { DoorColour, WallColour };
