/**
 * The exterior's vocabularies, with no imports, so both the plan schema
 * (per-wall finishes, window styles, building elements) and the project
 * schema (the house-wide look) can use them without a cycle.
 */

/** What an outside wall is faced with. */
export const EXTERIOR_FINISHES = ["white_render", "brick", "timber", "dark_render", "painted_brick", "stone", "weatherboard", "limestone", "charred_timber", "metal", "concrete", "half_timbered", "plaster_posts", "logs"] as const;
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
  limestone: "Pale limestone blocks",
  charred_timber: "Black timber",
  metal: "Dark metal",
  concrete: "Concrete",
  half_timbered: "Half-timbered",
  plaster_posts: "Plaster and posts",
  logs: "Logs",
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

/** How a window is divided: side-hung casement, sliding sash, one fixed pane, a slim steel grid, or tall panes side by side as in a glass wall. */
export const WINDOW_STYLES = ["casement", "sash", "picture", "grid", "panes"] as const;
export const WINDOW_STYLE_LABEL: Record<(typeof WINDOW_STYLES)[number], string> = {
  casement: "Casement",
  sash: "Sash",
  picture: "Picture",
  grid: "Steel grid",
  panes: "Tall panes",
};
/** A window's outline where it isn't square: round-headed, or round altogether. */
export const WINDOW_SHAPES = ["arched", "round"] as const;
export const WINDOW_SHAPE_LABEL: Record<"square" | (typeof WINDOW_SHAPES)[number], string> = { square: "Square", arched: "Arched", round: "Round" };

/** The things that can be added to the outside of a house. Each is hosted on an outside wall. */
export const ELEMENT_KINDS = ["porch", "chimney", "dormer", "balcony", "solar", "rooflight"] as const;
export const ELEMENT_LABEL: Record<(typeof ELEMENT_KINDS)[number], string> = { porch: "Porch", chimney: "Chimney", dormer: "Dormer", balcony: "Balcony", solar: "Solar panels", rooflight: "Rooflight" };

/** How a porch is held up: slim posts, round columns, columns rising the full height of the house, or nothing but the wall. A veranda is a timber deck under a roof sloping down from the wall. Absent means posts. */
export const PORCH_STYLES = ["posts", "columns", "portico", "canopy", "veranda"] as const;
export const PORCH_STYLE_LABEL: Record<(typeof PORCH_STYLES)[number], string> = { posts: "Posts", columns: "Columns", portico: "Grand portico", canopy: "Canopy", veranda: "Veranda" };
/** The size a porch is made when it's given each style, m. */
export const PORCH_STYLE_SIZE: Partial<Record<(typeof PORCH_STYLES)[number], { width: number; depth: number }>> = { columns: { width: 3, depth: 1.8 }, portico: { width: 6.4, depth: 2.6 }, canopy: { width: 2.4, depth: 1.2 }, veranda: { width: 6, depth: 1.8 } };

/** What runs round a balcony: slim metal uprights, glass, or timber rails. */
export const BALUSTRADES = ["metal", "glass", "timber"] as const;
export const BALUSTRADE_LABEL: Record<(typeof BALUSTRADES)[number], string> = { metal: "Metal", glass: "Glass", timber: "Timber" };

/** A porch's roof: a flat canopy, or a small gable facing out. A dormer's roof the same. */
export const ELEMENT_ROOFS = ["flat", "gabled"] as const;

/** Size limits for each element, m. */
export const ELEMENT_LIMITS = {
  porch: { width: { min: 1.2, max: 30, default: 2.4 }, depth: { min: 0.9, max: 6, default: 1.5 } },
  chimney: { width: { min: 0.5, max: 2, default: 0.9 }, depth: { min: 0.4, max: 1.2, default: 0.6 } },
  dormer: { width: { min: 0.9, max: 6, default: 1.6 } },
  /** Depth is up the slope. */
  solar: { width: { min: 1.1, max: 20, default: 4.3 }, depth: { min: 1.8, max: 7.2, default: 3.6 } },
  rooflight: { width: { min: 0.5, max: 8, default: 0.9 }, depth: { min: 0.5, max: 4, default: 1.3 } },
  balcony: { width: { min: 1.2, max: 16, default: 2.8 }, depth: { min: 0.6, max: 4, default: 1.4 } },
} as const;

/** What lies in the roof over the top floor rather than on the wall. */
export const inRoof = (kind: (typeof ELEMENT_KINDS)[number]) => kind === "dormer" || kind === "solar" || kind === "rooflight";
/** What elements share space with along a wall: porches and chimneys the ground, dormers, solar panels and rooflights the roof, balconies the air. Two in one group can't overlap. */
export const elementGroup = (kind: (typeof ELEMENT_KINDS)[number]) => (inRoof(kind) ? "roof" : kind === "balcony" ? "air" : "ground");

/** The things that stand or lie in the garden, apart from the house. */
export const GROUND_KINDS = ["patio", "driveway", "garage", "pool", "hot_tub", "garden_room", "pergola", "carport", "outdoor_kitchen", "fire_pit", "fountain", "court", "tree", "flower_bed", "garden_wall", "gates"] as const;
export const GROUND_LABEL: Record<(typeof GROUND_KINDS)[number], string> = {
  patio: "Patio",
  driveway: "Driveway",
  garage: "Garage",
  pool: "Pool",
  hot_tub: "Hot tub",
  garden_room: "Garden room",
  pergola: "Pergola",
  carport: "Carport",
  outdoor_kitchen: "Outdoor kitchen",
  fire_pit: "Fire pit",
  fountain: "Fountain",
  court: "Sports court",
  tree: "Tree",
  flower_bed: "Flower bed",
  garden_wall: "Garden wall",
  gates: "Gates",
};

/** The kinds that come in several sorts, the usual one first. */
export const GROUND_STYLES = {
  pool: ["rectangle", "rounded", "oval", "freeform", "l_shaped"],
  hot_tub: ["round", "square"],
  garden_room: ["studio", "pool_house", "summer_house", "greenhouse"],
  pergola: ["timber", "white", "black"],
  carport: ["timber", "metal"],
  outdoor_kitchen: ["grill", "pizza_oven", "bar"],
  fire_pit: ["bowl", "benches"],
  fountain: ["tiered", "reflecting"],
  court: ["tennis", "basketball", "putting"],
  tree: ["broadleaf", "blossom", "cypress", "olive", "palm"],
  flower_bed: ["mixed", "lavender", "roses", "clipped"],
  garden_wall: ["brick", "stone", "render", "fence", "railings", "hedge"],
  gates: ["metal", "timber"],
} as const;
export type StyledGround = keyof typeof GROUND_STYLES;
export const isStyledGround = (kind: string): kind is StyledGround => kind in GROUND_STYLES;
export type GroundStyle = (typeof GROUND_STYLES)[StyledGround][number];
/** Every sort of anything, once. */
export const GROUND_STYLE_IDS = [...new Set(Object.values(GROUND_STYLES).flat())] as [GroundStyle, ...GroundStyle[]];
export const GROUND_STYLE_LABEL: { [K in StyledGround]: Record<(typeof GROUND_STYLES)[K][number], string> } = {
  pool: { rectangle: "Rectangle", rounded: "Round ends", oval: "Oval", freeform: "Freeform", l_shaped: "L-shaped" },
  hot_tub: { round: "Round", square: "Square" },
  garden_room: { studio: "Glass-fronted studio", pool_house: "Pool house", summer_house: "Summer house", greenhouse: "Greenhouse" },
  pergola: { timber: "Timber", white: "White", black: "Black metal" },
  carport: { timber: "Timber", metal: "Metal" },
  outdoor_kitchen: { grill: "Grill", pizza_oven: "Pizza oven", bar: "Bar" },
  fire_pit: { bowl: "Fire bowl", benches: "With benches" },
  fountain: { tiered: "Tiered", reflecting: "Still pool" },
  court: { tennis: "Tennis", basketball: "Basketball", putting: "Putting green" },
  tree: { broadleaf: "Broadleaf", blossom: "Blossom", cypress: "Cypress", olive: "Olive", palm: "Palm" },
  flower_bed: { mixed: "Mixed", lavender: "Lavender", roses: "Roses", clipped: "Clipped box" },
  garden_wall: { brick: "Brick wall", stone: "Stone wall", render: "Rendered wall", fence: "Timber fence", railings: "Railings", hedge: "Hedge" },
  gates: { metal: "Metal", timber: "Timber" },
};
/** The size a sort is made, where that isn't its kind's usual one, m. */
export const GROUND_STYLE_SIZE: Partial<Record<GroundStyle, { width: number; depth: number }>> = {
  greenhouse: { width: 3.6, depth: 2.4 },
  pool_house: { width: 7, depth: 4.5 },
  basketball: { width: 15, depth: 11 },
  putting: { width: 6, depth: 4.5 },
  cypress: { width: 1.4, depth: 1.4 },
  olive: { width: 2.2, depth: 2.2 },
  benches: { width: 4, depth: 4 },
  bowl: { width: 1.4, depth: 1.4 },
  tiered: { width: 2.4, depth: 2.4 },
  reflecting: { width: 5, depth: 2 },
};

/**
 * What each takes up. Paving lies under anything; what stands on the ground
 * keeps clear of the same, a shelter of other shelters, and a building of
 * them all. Nothing but paving goes under the house.
 */
export const GROUND_LAYER: Record<(typeof GROUND_KINDS)[number], "paving" | "standing" | "shelter" | "building" | "edge"> = {
  patio: "paving",
  driveway: "paving",
  garage: "building",
  garden_room: "building",
  carport: "shelter",
  pergola: "shelter",
  pool: "standing",
  hot_tub: "standing",
  outdoor_kitchen: "standing",
  fire_pit: "standing",
  fountain: "standing",
  court: "standing",
  tree: "standing",
  flower_bed: "standing",
  // Walls join at their corners and run up to gates, so they only keep clear of the house.
  garden_wall: "edge",
  gates: "edge",
};

/** What goes round a pool: paving out from its edge, m, or grass right up to it. */
export const POOL_SURROUNDS = ["paving", "decking", "concrete", "brick", "none"] as const;
export const POOL_SURROUND = 1.6;
/** How tall each stands, m, for what isn't flat. Trees grow with their width. */
export const GARDEN_ROOM_WALLS = 2.5;
export const SHELTER_HEIGHT = 2.5;
export const GARDEN_WALL_HEIGHT: Record<(typeof GROUND_STYLES)["garden_wall"][number], number> = { brick: 1.6, stone: 1.4, render: 1.8, fence: 1.8, railings: 1.3, hedge: 1.6 };
export const GATE_HEIGHT = 1.8;

/** What a patio or driveway is laid in. */
export const GROUND_SURFACES = ["paving", "brick", "gravel", "tarmac", "concrete", "decking"] as const;
export const GROUND_SURFACE_LABEL: Record<(typeof GROUND_SURFACES)[number], string> = { paving: "Paving slabs", brick: "Brick", gravel: "Gravel", tarmac: "Tarmac", concrete: "Concrete", decking: "Timber decking" };
/** The surfaces each can take, the usual one first. */
export const PATIO_SURFACES = ["paving", "brick", "gravel", "concrete", "decking"] as const;
export const DRIVEWAY_SURFACES = ["gravel", "tarmac", "brick", "paving", "concrete"] as const;

/** A detached garage's roof. */
export const GARAGE_ROOFS = ["gabled", "hipped", "flat"] as const;

interface SizeLimit {
  min: number;
  max: number;
  default: number;
}
/** Size limits in the garden, m: across the front, and from front to back. */
export const GROUND_LIMITS = {
  patio: { width: { min: 1.5, max: 20, default: 5 }, depth: { min: 1.5, max: 15, default: 3.5 } },
  driveway: { width: { min: 2.4, max: 15, default: 3 }, depth: { min: 2, max: 40, default: 5 } },
  garage: { width: { min: 3, max: 15, default: 3.4 }, depth: { min: 4.8, max: 12, default: 6 } },
  pool: { width: { min: 3, max: 30, default: 9 }, depth: { min: 2, max: 15, default: 4.2 } },
  hot_tub: { width: { min: 1.4, max: 3.5, default: 2 }, depth: { min: 1.4, max: 3.5, default: 2 } },
  garden_room: { width: { min: 2, max: 15, default: 5 }, depth: { min: 1.8, max: 10, default: 3.6 } },
  pergola: { width: { min: 1.8, max: 12, default: 4 }, depth: { min: 1.8, max: 8, default: 3.2 } },
  carport: { width: { min: 2.6, max: 12, default: 5.6 }, depth: { min: 4, max: 10, default: 5.6 } },
  outdoor_kitchen: { width: { min: 1.8, max: 8, default: 3.4 }, depth: { min: 0.7, max: 3, default: 0.8 } },
  fire_pit: { width: { min: 0.8, max: 7, default: 1.4 }, depth: { min: 0.8, max: 7, default: 1.4 } },
  fountain: { width: { min: 1, max: 12, default: 2.4 }, depth: { min: 1, max: 12, default: 2.4 } },
  court: { width: { min: 3, max: 36, default: 11.5 }, depth: { min: 3, max: 36, default: 24.5 } },
  tree: { width: { min: 0.8, max: 9, default: 3.6 }, depth: { min: 0.8, max: 9, default: 3.6 } },
  flower_bed: { width: { min: 0.6, max: 20, default: 3 }, depth: { min: 0.5, max: 8, default: 1.2 } },
  garden_wall: { width: { min: 1, max: 60, default: 6 }, depth: { min: 0.12, max: 1.2, default: 0.3 } },
  gates: { width: { min: 1, max: 9, default: 3.8 }, depth: { min: 0.2, max: 0.8, default: 0.45 } },
} as const satisfies Record<(typeof GROUND_KINDS)[number], { width: SizeLimit; depth: SizeLimit }>;
/** A detached garage for two cars, and how tall any garage's walls are, m. */
export const GARAGE_DOUBLE = 6;
export const GARAGE_WALLS = 2.4;

/** A bay window: how far it stands out, and how much its angled sides take off each end of its front, m; `width` is what a bay is usually made. */
export const BAY = { depth: 0.6, angled: 0.45, width: { min: 1.2, max: 2.4 }, sill: 0.5 } as const;

/** A garage door for one car, and for two, m. */
export const GARAGE_DOOR = { single: 2.4, double: 4.8, height: 2.1 } as const;

/** An outside door wider than this is a pair of glass doors, m. */
export const GLAZED_DOOR = 1.3;

/** The finishes whose colour can be chosen. */
export const takesWallColour = (finish: (typeof EXTERIOR_FINISHES)[number]) => finish === "white_render" || finish === "dark_render" || finish === "painted_brick" || finish === "weatherboard" || finish === "half_timbered" || finish === "plaster_posts";

/** What dormers and the gables of porches are faced with: light painted boards on a brick or stone house, as they're built, else the house's own facing. */
export const lightFacing = (house: (typeof EXTERIOR_FINISHES)[number]): (typeof EXTERIOR_FINISHES)[number] => (house === "brick" || house === "stone" || house === "limestone" ? "white_render" : house);

/** Which way a gabled roof's ends face: the street ("front", the ridge running front to back) or the sides (the ridge along the street). Absent: the longer way, as before. */
export const GABLE_FACINGS = ["front", "sides"] as const;

/**
 * What a hipped roof can have instead of plain slopes up to a ridge: a
 * mansard's steep sides with a shallow roof on top, or a small gable over the
 * hips at each end, as on a Japanese roof.
 */
export const ROOF_PROFILES = ["mansard", "gablet"] as const;
export const ROOF_PROFILE_LABEL: Record<(typeof ROOF_PROFILES)[number], string> = { mansard: "Mansard", gablet: "Hip and gable" };

/** How far the roof stands out past the walls, when it isn't the usual. */
export const EAVES = ["slim", "deep"] as const;
/** What the outside is finished off with: stone corners, bands and a cornice, or the roof's own timbers showing under its eaves. */
export const TRIMS = ["classical", "rafters"] as const;
export const TRIM_LABEL: Record<(typeof TRIMS)[number], string> = { classical: "Classical stonework", rafters: "Exposed rafters" };

/** What a roof is covered in. */
export const ROOF_FINISHES = ["membrane", "zinc", "slate", "tile", "shingle", "copper", "thatch", "living"] as const;

/** The roof one section of the house can have: flat, a single slope down from the house, a gable, or a hip. */
export const SECTION_ROOF_FORMS = ["flat", "lean_to", "gabled", "hipped"] as const;
export const SECTION_ROOF_LABEL: Record<(typeof SECTION_ROOF_FORMS)[number], string> = { flat: "Flat", lean_to: "Lean-to", gabled: "Gabled", hipped: "Hipped" };
/** The coverings each section roof can take: a membrane only lies flat, slates and tiles only on a slope. */
export const SECTION_ROOF_FINISHES: Record<(typeof SECTION_ROOF_FORMS)[number], readonly (typeof ROOF_FINISHES)[number][]> = {
  flat: ["membrane", "zinc", "copper", "living"],
  lean_to: ["slate", "tile", "shingle", "zinc", "copper", "thatch"],
  gabled: ["slate", "tile", "shingle", "zinc", "copper", "thatch"],
  hipped: ["slate", "tile", "shingle", "zinc", "copper", "thatch"],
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
