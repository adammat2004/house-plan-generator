/**
 * The exterior's vocabularies, with no imports, so both the plan schema
 * (per-wall finishes, window styles, building elements) and the project
 * schema (the house-wide look) can use them without a cycle.
 */

/** What an outside wall is faced with. */
export const EXTERIOR_FINISHES = ["white_render", "brick", "timber", "dark_render", "painted_brick", "stone", "weatherboard"] as const;
/** Curated wall colours for the painted finishes (render, painted brick, weatherboard). No free colour picker, so every house stays tasteful. */
export const WALL_COLOURS = ["white", "cream", "butter", "sage", "sky", "slate_blue", "stone_grey", "sand", "terracotta", "charcoal", "black"] as const;

export const EXTERIOR_FINISH_LABEL: Record<(typeof EXTERIOR_FINISHES)[number], string> = {
  white_render: "Render",
  dark_render: "Dark render",
  brick: "Brick",
  painted_brick: "Painted brick",
  timber: "Timber cladding",
  stone: "Stone",
  weatherboard: "Painted weatherboard",
};

export const WALL_COLOUR_LABEL: Record<(typeof WALL_COLOURS)[number], string> = {
  white: "White",
  cream: "Cream",
  butter: "Butter yellow",
  sage: "Sage",
  sky: "Sky",
  slate_blue: "Slate blue",
  stone_grey: "Stone grey",
  sand: "Sand",
  terracotta: "Terracotta",
  charcoal: "Charcoal",
  black: "Black",
};

/** How a window is divided: side-hung casement, sliding sash, one fixed pane, or a slim steel grid. */
export const WINDOW_STYLES = ["casement", "sash", "picture", "grid"] as const;
export const WINDOW_STYLE_LABEL: Record<(typeof WINDOW_STYLES)[number], string> = {
  casement: "Casement",
  sash: "Sash",
  picture: "Picture",
  grid: "Steel grid",
};

/** The things that can be added to the outside of a house. Each is hosted on an outside wall. */
export const ELEMENT_KINDS = ["porch", "chimney", "dormer"] as const;
export const ELEMENT_LABEL: Record<(typeof ELEMENT_KINDS)[number], string> = { porch: "Porch", chimney: "Chimney", dormer: "Dormer" };

/** A porch's roof: a flat canopy, or a small gable facing out. A dormer's roof the same. */
export const ELEMENT_ROOFS = ["flat", "gabled"] as const;

/** Size limits for each element, m. */
export const ELEMENT_LIMITS = {
  porch: { width: { min: 1.2, max: 8, default: 2.4 }, depth: { min: 0.9, max: 3, default: 1.5 } },
  chimney: { width: { min: 0.5, max: 2, default: 0.9 }, depth: { min: 0.4, max: 1.2, default: 0.6 } },
  dormer: { width: { min: 0.9, max: 4, default: 1.6 } },
} as const;

/** The finishes whose colour can be chosen. */
export const takesWallColour = (finish: (typeof EXTERIOR_FINISHES)[number]) => finish === "white_render" || finish === "dark_render" || finish === "painted_brick" || finish === "weatherboard";

/** Which way a gabled roof's ends face: the street ("front", the ridge running front to back) or the sides (the ridge along the street). Absent: the longer way, as before. */
export const GABLE_FACINGS = ["front", "sides"] as const;
