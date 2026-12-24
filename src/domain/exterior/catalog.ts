/**
 * The exterior's vocabularies, with no imports, so both the plan schema
 * (per-wall finishes, window styles, building elements) and the project
 * schema (the house-wide look) can use them without a cycle.
 */

/** What an outside wall is faced with. */
export const EXTERIOR_FINISHES = ["white_render", "brick", "timber", "dark_render", "painted_brick", "stone", "weatherboard"] as const;
/** Curated wall colours for the painted finishes (render, painted brick, weatherboard). No free colour picker, so every house stays tasteful. */
export const WALL_COLOURS = ["white", "cream", "butter", "sage", "sky", "slate_blue", "stone_grey", "sand", "terracotta", "red", "charcoal", "black"] as const;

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
  red: "Barn red",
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
export const ELEMENT_KINDS = ["porch", "chimney", "dormer", "balcony"] as const;
export const ELEMENT_LABEL: Record<(typeof ELEMENT_KINDS)[number], string> = { porch: "Porch", chimney: "Chimney", dormer: "Dormer", balcony: "Balcony" };

/** What runs round a balcony: slim metal uprights, glass, or timber rails. */
export const BALUSTRADES = ["metal", "glass", "timber"] as const;
export const BALUSTRADE_LABEL: Record<(typeof BALUSTRADES)[number], string> = { metal: "Metal", glass: "Glass", timber: "Timber" };

/** A porch's roof: a flat canopy, or a small gable facing out. A dormer's roof the same. */
export const ELEMENT_ROOFS = ["flat", "gabled"] as const;

/** Size limits for each element, m. */
export const ELEMENT_LIMITS = {
  porch: { width: { min: 1.2, max: 8, default: 2.4 }, depth: { min: 0.9, max: 3, default: 1.5 } },
  chimney: { width: { min: 0.5, max: 2, default: 0.9 }, depth: { min: 0.4, max: 1.2, default: 0.6 } },
  dormer: { width: { min: 0.9, max: 4, default: 1.6 } },
  balcony: { width: { min: 1.2, max: 10, default: 2.8 }, depth: { min: 0.6, max: 3, default: 1.4 } },
} as const;

/** What elements share space with along a wall: porches and chimneys the ground, dormers the roof, balconies the air. Two in one group can't overlap. */
export const elementGroup = (kind: (typeof ELEMENT_KINDS)[number]) => (kind === "dormer" ? "roof" : kind === "balcony" ? "air" : "ground");

/** The things that stand or lie in the garden, apart from the house. */
export const GROUND_KINDS = ["patio", "driveway", "garage"] as const;
export const GROUND_LABEL: Record<(typeof GROUND_KINDS)[number], string> = { patio: "Patio", driveway: "Driveway", garage: "Garage" };

/** What a patio or driveway is laid in. */
export const GROUND_SURFACES = ["paving", "brick", "gravel", "tarmac", "concrete", "decking"] as const;
export const GROUND_SURFACE_LABEL: Record<(typeof GROUND_SURFACES)[number], string> = { paving: "Paving slabs", brick: "Brick", gravel: "Gravel", tarmac: "Tarmac", concrete: "Concrete", decking: "Timber decking" };
/** The surfaces each can take, the usual one first. */
export const PATIO_SURFACES = ["paving", "brick", "gravel", "concrete", "decking"] as const;
export const DRIVEWAY_SURFACES = ["gravel", "tarmac", "brick", "paving", "concrete"] as const;

/** A detached garage's roof. */
export const GARAGE_ROOFS = ["gabled", "hipped", "flat"] as const;

/** Size limits in the garden, m: across the front, and from front to back. */
export const GROUND_LIMITS = {
  patio: { width: { min: 1.5, max: 20, default: 5 }, depth: { min: 1.5, max: 15, default: 3.5 } },
  driveway: { width: { min: 2.4, max: 15, default: 3 }, depth: { min: 2, max: 40, default: 5 } },
  garage: { width: { min: 3, max: 9, default: 3.4 }, depth: { min: 4.8, max: 12, default: 6 } },
} as const;
/** A detached garage for two cars, and how tall any garage's walls are, m. */
export const GARAGE_DOUBLE = 6;
export const GARAGE_WALLS = 2.4;

/** A bay window: how far it stands out, and how much its angled sides take off each end of its front, m; `width` is what a bay is usually made. */
export const BAY = { depth: 0.6, angled: 0.45, width: { min: 1.2, max: 2.4 }, sill: 0.5 } as const;

/** A garage door for one car, and for two, m. */
export const GARAGE_DOOR = { single: 2.4, double: 4.8, height: 2.1 } as const;

/** An outside door wider than this is a pair of glass doors, and lights the room behind it, m. */
export const GLAZED_DOOR = 1.3;

/** The finishes whose colour can be chosen. */
export const takesWallColour = (finish: (typeof EXTERIOR_FINISHES)[number]) => finish === "white_render" || finish === "dark_render" || finish === "painted_brick" || finish === "weatherboard";

/** What dormers and the gables of porches are faced with: light painted boards on a brick or stone house, as they're built, else the house's own facing. */
export const lightFacing = (house: (typeof EXTERIOR_FINISHES)[number]): (typeof EXTERIOR_FINISHES)[number] => (house === "brick" || house === "stone" ? "white_render" : house);

/** Which way a gabled roof's ends face: the street ("front", the ridge running front to back) or the sides (the ridge along the street). Absent: the longer way, as before. */
export const GABLE_FACINGS = ["front", "sides"] as const;

/** What a roof is covered in. */
export const ROOF_FINISHES = ["membrane", "zinc", "slate", "tile", "shingle"] as const;

/** The roof one section of the house can have: flat, a single slope down from the house, a gable, or a hip. */
export const SECTION_ROOF_FORMS = ["flat", "lean_to", "gabled", "hipped"] as const;
export const SECTION_ROOF_LABEL: Record<(typeof SECTION_ROOF_FORMS)[number], string> = { flat: "Flat", lean_to: "Lean-to", gabled: "Gabled", hipped: "Hipped" };
/** The coverings each section roof can take: a membrane only lies flat, slates and tiles only on a slope. */
export const SECTION_ROOF_FINISHES: Record<(typeof SECTION_ROOF_FORMS)[number], readonly (typeof ROOF_FINISHES)[number][]> = {
  flat: ["membrane", "zinc"],
  lean_to: ["slate", "tile", "shingle", "zinc"],
  gabled: ["slate", "tile", "shingle", "zinc"],
  hipped: ["slate", "tile", "shingle", "zinc"],
};
/** What covers a section's roof: its own choice, else the house's where that suits the form, else what usually does. */
export function sectionRoofFinish(form: (typeof SECTION_ROOF_FORMS)[number], own: (typeof ROOF_FINISHES)[number] | undefined, house: (typeof ROOF_FINISHES)[number]): (typeof ROOF_FINISHES)[number] {
  const suits = SECTION_ROOF_FINISHES[form];
  return own ?? (suits.includes(house) ? house : suits[0]);
}
/** Pitch of a section's roof, degrees. */
export const SECTION_PITCH = {
  lean_to: { min: 5, max: 35, default: 15 },
  gabled: { min: 15, max: 50, default: 35 },
  hipped: { min: 15, max: 45, default: 30 },
} as const;

/** An extension's size limits, m, measured on its outside faces: along the house, out from it, and up to the top of its walls. */
export const EXTENSION_LIMITS = {
  width: { min: 1.8, max: 14, default: 4.8 },
  depth: { min: 1.2, max: 12, default: 3.6 },
  height: { min: 2.3, max: 6 },
} as const;
